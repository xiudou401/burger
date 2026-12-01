import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  affectsTarget,
  findDeploymentBaselines,
  planDeployment,
} from './deployment-targets.mjs';

test('frontend-only and backend-only changes stay separate', () => {
  assert.equal(affectsTarget('frontend', ['frontend/src/App.tsx']), true);
  assert.equal(affectsTarget('backend', ['frontend/src/App.tsx']), false);
  assert.equal(affectsTarget('frontend', ['backend/src/server.ts']), false);
  assert.equal(affectsTarget('backend', ['backend/src/server.ts']), true);
});
test('shared, deployment and unknown root changes conservatively affect both', () => {
  for (const path of [
    'shared/src/index.ts',
    '.github/workflows/deploy.yml',
    '.github/scripts/deployment-targets.mjs',
    'infrastructure/aws/config.json',
    '.dockerignore',
  ]) {
    for (const target of ['frontend', 'backend'])
      assert.equal(affectsTarget(target, [path]), true);
  }
});
test('docs and tests alone do not redeploy', () => {
  for (const target of ['frontend', 'backend'])
    assert.equal(
      affectsTarget(target, [
        'README.md',
        'docs/image.png',
        'frontend/src/App.test.tsx',
        'backend/src/services/order.service.test.ts',
        '.github/workflows/ci.yml',
      ]),
      false,
    );
});
test('compares each target with its own deployment baseline', () => {
  const calls = [];
  assert.deepEqual(
    planDeployment({
      trigger: 'workflow_run',
      baselines: { frontend: 'new', backend: 'old' },
      changesSince: (sha) => {
        calls.push(sha);
        return sha === 'old'
          ? ['backend/src/server.ts', 'frontend/src/App.tsx']
          : [];
      },
    }),
    { frontend: false, backend: true },
  );
  assert.deepEqual(calls, ['new', 'old']);
});
test('missing baselines or failed comparisons deploy rather than silently skip', () => {
  assert.deepEqual(
    planDeployment({
      trigger: 'workflow_run',
      baselines: {},
      changesSince: () => [],
    }),
    { frontend: true, backend: true },
  );
  assert.deepEqual(
    planDeployment({
      trigger: 'workflow_run',
      baselines: { frontend: 'a', backend: 'b' },
      changesSince: () => {
        throw new Error('Missing git object');
      },
    }),
    { frontend: true, backend: true },
  );
});
test('manual deployment respects the selected target', () => {
  for (const target of ['frontend', 'backend', 'both']) {
    assert.deepEqual(planDeployment({ trigger: 'workflow_dispatch', target }), {
      frontend: target !== 'backend',
      backend: target !== 'frontend',
    });
  }
  assert.throws(() =>
    planDeployment({ trigger: 'workflow_dispatch', target: 'invalid' }),
  );
});
test('uses per-target success markers even when the other job failed, not workflow head_sha', async () => {
  const repo = 'owner/burger';
  const shaA = 'a'.repeat(40),
    shaB = 'b'.repeat(40);
  const runs = [1, 2, 3, 4].map((id) => ({
    id,
    head_branch: 'main',
    head_repository: { full_name: repo },
    head_sha: 'wrong',
  }));
  const artifacts = [
    {
      name: `aws-frontend-${shaA}`,
      expired: false,
      workflow_run: { id: 2 },
      created_at: '2026-12-02T01:00:00Z',
    },
    {
      name: `aws-backend-${'c'.repeat(40)}`,
      expired: true,
      workflow_run: { id: 3 },
      created_at: '2026-12-02T01:00:00Z',
    },
    {
      name: `aws-backend-${shaB}`,
      expired: false,
      workflow_run: { id: 4 },
      created_at: '2026-12-01T01:00:00Z',
    },
  ];
  assert.deepEqual(findDeploymentBaselines(runs, artifacts, 1, repo), {
    frontend: shaA,
    backend: shaB,
  });
});
test('ignores markers from other branches or repositories', async () => {
  const runs = [
    {
      id: 1,
      head_branch: 'feature',
      head_repository: { full_name: 'owner/burger' },
    },
    {
      id: 2,
      head_branch: 'main',
      head_repository: { full_name: 'fork/burger' },
    },
  ];
  const artifacts = runs.map((run) => ({
    name: `aws-frontend-${'a'.repeat(40)}`,
    workflow_run: { id: run.id },
    expired: false,
    created_at: '2026-12-02T00:00:00Z',
  }));
  assert.deepEqual(
    findDeploymentBaselines(runs, artifacts, 9, 'owner/burger'),
    {},
  );
});

test('takes the latest artifact when an older workflow is re-run successfully', () => {
  const runs = [2, 1].map((id) => ({
    id,
    head_branch: 'main',
    head_repository: { full_name: 'owner/burger' },
  }));
  const artifacts = [
    {
      name: `aws-frontend-${'b'.repeat(40)}`,
      workflow_run: { id: 2 },
      expired: false,
      created_at: '2026-12-01T00:00:00Z',
    },
    {
      name: `aws-frontend-${'a'.repeat(40)}`,
      workflow_run: { id: 1 },
      expired: false,
      created_at: '2026-12-02T00:00:00Z',
    },
  ];
  assert.deepEqual(
    findDeploymentBaselines(runs, artifacts, 3, 'owner/burger'),
    { frontend: 'a'.repeat(40) },
  );
});

test('CLI detects a frontend-only Git diff and writes GitHub job outputs', () => {
  const directory = mkdtempSync(join(tmpdir(), 'burger-deploy-plan-'));
  try {
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: directory,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    git('init', '--initial-branch=main');
    mkdirSync(join(directory, 'frontend'));
    writeFileSync(join(directory, 'frontend/app.js'), 'before');
    git('add', '.');
    git(
      '-c',
      'user.name=Deployment test',
      '-c',
      'user.email=test@example.test',
      'commit',
      '-m',
      'baseline',
    );
    const base = git('rev-parse', 'HEAD');
    writeFileSync(join(directory, 'frontend/app.js'), 'after');
    git('add', '.');
    git(
      '-c',
      'user.name=Deployment test',
      '-c',
      'user.email=test@example.test',
      'commit',
      '-m',
      'frontend change',
    );
    const sha = git('rev-parse', 'HEAD');
    const bin = join(directory, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'gh'),
      `#!/usr/bin/env node
const path = process.argv[3];
if (path.includes('/workflows/')) console.log(JSON.stringify({workflow_runs:[{id:1,head_branch:'main',head_repository:{full_name:'owner/burger'}}]}));
else console.log(JSON.stringify({artifacts:['frontend','backend'].map(target=>({name:'aws-'+target+'-${base}',expired:false,created_at:'2026-12-02T00:00:00Z',workflow_run:{id:1}}))}));
`,
      { mode: 0o755 },
    );
    const output = join(directory, 'outputs');
    execFileSync(
      process.execPath,
      [fileURLToPath(new URL('./deployment-targets.mjs', import.meta.url))],
      {
        cwd: directory,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          GITHUB_REPOSITORY: 'owner/burger',
          GITHUB_EVENT_NAME: 'workflow_run',
          GITHUB_RUN_ID: '2',
          GITHUB_OUTPUT: output,
          IMAGE_TAG: sha,
        },
      },
    );
    assert.equal(
      readFileSync(output, 'utf8'),
      'frontend=true\nbackend=false\n',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
