import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { mongo } = require('mongoose');
const suite = process.argv[2] ?? 'mongo';
const files = {
  mongo: 'integration/payment.integration.ts',
  browser: 'integration/browser.e2e.ts',
  stripe: 'integration/stripe.integration.ts',
};
if (!Object.hasOwn(files, suite)) throw new Error('Unknown integration suite');
const stripeKey = suite === 'stripe' ? process.env.STRIPE_TEST_SECRET_KEY : '';
if (suite === 'stripe' && !stripeKey?.startsWith('sk_test_')) {
  throw new Error(
    'Stripe integration requires explicit STRIPE_TEST_SECRET_KEY=sk_test_...; live keys are refused',
  );
}
const server = createServer();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));
const directory = await mkdtemp(path.join(tmpdir(), 'burger-integration-'));
const log = await open(path.join(directory, 'mongod.log'), 'w');
let daemon;
let child;
let stopping = false;

async function stop() {
  if (stopping) return;
  stopping = true;
  for (const process of [child, daemon]) {
    if (!process || process.exitCode !== null || process.signalCode !== null)
      continue;
    const exited = once(process, 'exit');
    process.kill('SIGTERM');
    const timer = setTimeout(() => process.kill('SIGKILL'), 10000);
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  }
  await log.close();
  await rm(directory, { recursive: true, force: true });
  console.log('Stopped temporary MongoDB and removed its database directory.');
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    void stop().finally(() => process.exit(1));
  });
}

try {
  daemon = spawn(
    process.env.MONGOD_BINARY || 'mongod',
    [
      '--dbpath',
      directory,
      '--port',
      String(port),
      '--bind_ip',
      '127.0.0.1',
      '--replSet',
      'burger-integration',
      '--oplogSize',
      '32',
    ],
    { stdio: ['ignore', log.fd, log.fd] },
  );
  let daemonError;
  daemon.on('error', (error) => {
    daemonError = error;
  });
  const base = `mongodb://127.0.0.1:${port}`;
  async function ready(command) {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (daemonError) throw daemonError;
      if (daemon.exitCode !== null) throw new Error('Temporary mongod exited');
      const client = new mongo.MongoClient(
        `${base}/admin?directConnection=true`,
        { serverSelectionTimeoutMS: 500 },
      );
      try {
        await client.connect();
        if (await command(client.db('admin'))) return;
      } catch {
        /* The temporary server may still be starting or electing a primary. */
      } finally {
        await client.close();
      }
      await delay(100);
    }
    throw new Error(
      'Temporary replica set did not become ready within 30 seconds',
    );
  }
  await ready(async (db) => {
    await db.command({
      replSetInitiate: {
        _id: 'burger-integration',
        members: [{ _id: 0, host: `127.0.0.1:${port}` }],
      },
    });
    return true;
  });
  await ready(async (db) => (await db.command({ hello: 1 })).isWritablePrimary);
  console.log(
    'Running against an isolated temporary local replica set (no external URI accepted).',
  );
  child = spawn(
    process.execPath,
    ['--import', 'tsx', '--test', '--test-concurrency=1', files[suite]],
    {
      cwd: root,
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        OPENAI_API_KEY: '',
        STRIPE_SECRET_KEY: stripeKey,
        STRIPE_TEST_SECRET_KEY: suite === 'stripe' ? stripeKey : '',
        BURGER_INTEGRATION_SUITE: suite,
        RESEND_API_KEY: '',
        MONGO_URI: `${base}/burger_integration?replicaSet=burger-integration`,
        BURGER_INTEGRATION_URI: `${base}/burger_integration?replicaSet=burger-integration`,
      },
    },
  );
  const [code] = await once(child, 'exit');
  process.exitCode = code ?? 1;
} catch (error) {
  console.error('Integration runner failed:', error.message);
  console.error('Install mongod or set MONGOD_BINARY to its executable path.');
  process.exitCode = 1;
} finally {
  await stop();
}
