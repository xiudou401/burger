import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import {
  chromium,
  type Browser,
  type Page,
  type BrowserContext,
} from 'playwright';
import { startTestApi } from './http-harness';
import { UserModel } from '../src/models/user.model';
import { MenuItemModel } from '../src/models/menu-item.model';
import { MenuModel } from '../src/models/menu.model';
import { OrderModel } from '../src/models/order.model';
import { hashPassword } from '../src/utils/password';

let api: Awaited<ReturnType<typeof startTestApi>>;
let vite: ChildProcess;
let browser: Browser;
let origin: string;
let orderId: string;
const password = `E2E-${randomUUID()}`;
const email = 'customer@e2e.invalid';
const staffEmail = 'staff@e2e.invalid';
const contexts: BrowserContext[] = [];
const artifacts = path.resolve('test-results/e2e');

async function context() {
  const result = await browser.newContext();
  result.setDefaultTimeout(15000);
  // Local application traffic is real; block unrelated third-party assets/telemetry.
  await result.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost'].includes(url.hostname)
      ? route.continue()
      : route.abort();
  });
  contexts.push(result);
  return result;
}
async function login(page: Page, staff = false) {
  await page.goto(`${origin}/${staff ? 'admin/login' : 'login'}`);
  await page
    .getByLabel('Email', { exact: true })
    .fill(staff ? staffEmail : email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL(staff ? '**/admin/dashboard' : '**/');
}

before(async () => {
  await mkdir(artifacts, { recursive: true });
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  if (!address || typeof address === 'string')
    throw new Error('Frontend port missing');
  origin = `http://127.0.0.1:${address.port}`;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  api = await startTestApi(origin);
  await Promise.all([
    UserModel.init(),
    OrderModel.init(),
    MenuItemModel.init(),
  ]);
  const passwordHash = await hashPassword(password);
  const customer = await UserModel.create({
    name: 'E2E Customer',
    email,
    passwordHash,
    role: 'customer',
    status: 'active',
    emailVerified: true,
  });
  await UserModel.create({
    name: 'E2E Staff',
    email: staffEmail,
    passwordHash,
    role: 'staff',
    status: 'active',
    emailVerified: true,
  });
  const items = await MenuItemModel.insertMany(
    Array.from({ length: 12 }, (_, i) => ({
      name: `E2E Burger ${String(i + 1).padStart(2, '0')}`,
      description: 'Isolated browser fixture',
      priceCents: 1200,
      category: 'burger',
      isAvailable: true,
    })),
  );
  await MenuModel.create({ _id: 'main', version: 1 });
  const order = await OrderModel.create({
    userId: customer._id,
    items: [
      {
        menuItemId: items[0]._id,
        nameAtPurchase: items[0].name,
        priceCentsAtPurchase: 1200,
        quantity: 2,
        subtotalCents: 2400,
      },
    ],
    totalCents: 2400,
    menuVersion: 1,
    status: 'confirmed',
    pickupNumber: 101,
    pickupDay: new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Australia/Sydney',
    }).format(new Date()),
    payment: {
      provider: 'stripe',
      status: 'paid',
      currency: 'aud',
      paidAt: new Date(),
    },
  });
  orderId = String(order._id);
  vite = spawn(
    process.execPath,
    [
      'node_modules/vite/bin/vite.js',
      '--host',
      '127.0.0.1',
      '--port',
      String(address.port),
      '--strictPort',
    ],
    {
      cwd: path.resolve(process.cwd(), '../frontend'),
      env: {
        ...process.env,
        NODE_ENV: 'development',
        VITE_API_URL: api.origin,
      },
      stdio: 'ignore',
    },
  );
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(origin)).ok) break;
    } catch {
      /* Vite is starting. */
    }
    if (i >= 100 || vite.exitCode !== null)
      throw new Error('Vite did not start');
    await delay(100);
  }
  browser = await chromium.launch({
    headless: true,
    channel: process.env.PLAYWRIGHT_CHANNEL,
  });
  console.log(`E2E browser: ${browser.version()}`);
});
after(async () => {
  for (const [contextIndex, context] of contexts.entries()) {
    for (const [pageIndex, page] of context.pages().entries()) {
      try {
        await page.screenshot({
          path: path.join(artifacts, `final-${contextIndex}-${pageIndex}.png`),
          timeout: 3000,
        });
      } catch (error) {
        console.warn('Could not capture final E2E page state:', error);
      }
    }
  }
  await Promise.all(contexts.map((c) => c.close()));
  await browser?.close();
  if (vite && vite.exitCode === null && vite.signalCode === null) {
    const exit = once(vite, 'exit');
    vite.kill('SIGTERM');
    await exit;
  }
  await api?.close();
});

test(
  'real browser searches menu, validates cart and restores cart across reload',
  { timeout: 60000 },
  async () => {
    const page = await (await context()).newPage();
    await page.goto(origin);
    const search = page.getByPlaceholder('Search the Sydney menu');
    await search.fill('E2E Burger 01');
    await page
      .getByRole('heading', { name: 'E2E Burger 01', exact: true })
      .waitFor();
    await page.waitForFunction(
      () => document.querySelectorAll('h2').length === 1,
    );
    await page
      .getByRole('group', { name: 'Quantity controls' })
      .getByRole('button')
      .last()
      .click();
    await page.getByRole('button', { name: 'Checkout', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Review your order' });
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /E2E Burger 01/);
    await page.screenshot({ path: path.join(artifacts, 'cart.png') });
    assert.match(await dialog.innerText(), /12\.00/);
    await page.getByRole('button', { name: 'Close checkout' }).click();
    await page.reload();
    await page.getByRole('button', { name: 'Checkout', exact: true }).click();
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /E2E Burger 01/);
  },
);

test(
  'staff fulfilment reaches customer over real Socket.IO and reconnect repairs missed state',
  { timeout: 60000 },
  async () => {
    const customerContext = await context();
    const customer = await customerContext.newPage();
    const receivedFrames: string[] = [];
    customer.on('websocket', (socket) => {
      socket.on('framereceived', (frame) =>
        receivedFrames.push(String(frame.payload)),
      );
    });
    await login(customer);
    assert.ok(
      (await customerContext.cookies()).some(
        (cookie) => cookie.name === 'refreshToken' && cookie.httpOnly,
      ),
    );
    await customer.goto(`${origin}/orders/${orderId}`);
    await customer
      .getByRole('heading', { name: 'Pickup #101', exact: true })
      .waitFor();
    await customer.getByText('Confirmed', { exact: true }).waitFor();
    // A new page load must restore the real HttpOnly-cookie session.
    await customer.reload();
    await customer
      .getByRole('heading', { name: 'Pickup #101', exact: true })
      .waitFor();
    const staff = await (await context()).newPage();
    await login(staff, true);
    await staff.getByRole('link', { name: 'Orders', exact: true }).click();
    await staff
      .getByRole('button', { name: 'Start preparing', exact: true })
      .click();
    await customer.getByText('Preparing', { exact: true }).waitFor();
    assert.ok(
      receivedFrames.some(
        (frame) => frame.includes('order:updated') && frame.includes(orderId),
      ),
    );
    assert.equal((await OrderModel.findById(orderId))?.status, 'preparing');
    await customerContext.setOffline(true);
    await staff
      .getByRole('button', { name: 'Mark ready', exact: true })
      .click();
    await staff
      .getByRole('button', { name: 'Mark collected', exact: true })
      .waitFor();
    assert.equal((await OrderModel.findById(orderId))?.status, 'ready');
    assert.ok(
      await customer.getByText('Preparing', { exact: true }).isVisible(),
    );
    await customerContext.setOffline(false);
    await customer.getByText('Ready', { exact: true }).waitFor();
    await staff.screenshot({ path: path.join(artifacts, 'kitchen-ready.png') });
    await staff
      .getByRole('button', { name: 'Mark collected', exact: true })
      .click();
    await customer.getByText('Completed', { exact: true }).waitFor();
    assert.equal((await OrderModel.findById(orderId))?.status, 'completed');
    await customer.screenshot({
      path: path.join(artifacts, 'customer-completed.png'),
    });
  },
);
