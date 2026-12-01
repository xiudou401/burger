import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const affectsTarget = (target, paths) =>
  paths.some((path) => {
    if (
      path.endsWith('.md') ||
      path.startsWith('docs/') ||
      /\.test\.[jt]sx?$/.test(path)
    )
      return false;
    if (path.startsWith('shared/') || path.startsWith('infrastructure/'))
      return true;
    if (path.startsWith(`${target}/`)) return true;
    if (path.startsWith(target === 'frontend' ? 'backend/' : 'frontend/'))
      return false;
    if (
      path === '.github/workflows/deploy.yml' ||
      path.startsWith('.github/scripts/deployment-targets')
    )
      return true;
    if (path.startsWith('.github/')) return false;
    if (['.gitignore', '.gitattributes', 'LICENSE'].includes(path))
      return false;
    return true;
  });

export const findDeploymentBaselines = (
  runs,
  artifacts,
  currentRunId,
  repository,
) => {
  const baselines = {};
  const trustedRuns = new Set(
    runs
      .filter(
        (run) =>
          String(run.id) !== String(currentRunId) &&
          run.head_branch === 'main' &&
          run.head_repository?.full_name === repository,
      )
      .map((run) => run.id),
  );
  // Artifact creation time also handles a successful re-run of an older workflow.
  const newestFirst = [...artifacts].sort(
    (a, b) =>
      Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id,
  );
  for (const artifact of newestFirst) {
    if (!trustedRuns.has(artifact.workflow_run?.id) || artifact.expired)
      continue;
    const match = /^aws-(frontend|backend)-([a-f0-9]{40})$/.exec(artifact.name);
    if (match && !baselines[match[1]]) baselines[match[1]] = match[2];
  }
  return baselines;
};

export const planDeployment = ({
  trigger,
  target,
  baselines,
  changesSince,
}) => {
  if (trigger === 'workflow_dispatch') {
    if (!['frontend', 'backend', 'both'].includes(target))
      throw new Error('Invalid deployment target');
    return { frontend: target !== 'backend', backend: target !== 'frontend' };
  }
  return Object.fromEntries(
    ['frontend', 'backend'].map((component) => {
      if (!baselines[component]) return [component, true];
      try {
        return [
          component,
          affectsTarget(component, changesSince(baselines[component])),
        ];
      } catch {
        return [component, true];
      }
    }),
  );
};

const run = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8' });
const api = (path) => JSON.parse(run('gh', ['api', path]));

async function main() {
  const repository = process.env.GITHUB_REPOSITORY;
  const sha = process.env.IMAGE_TAG;
  const trigger = process.env.GITHUB_EVENT_NAME;
  if (!repository || !/^[a-f0-9]{40}$/.test(sha ?? ''))
    throw new Error('Missing release repository or commit');
  let baselines = {};
  if (trigger !== 'workflow_dispatch') {
    try {
      const { workflow_runs: runs } = api(
        `repos/${repository}/actions/workflows/deploy.yml/runs?branch=main&per_page=50`,
      );
      baselines = findDeploymentBaselines(
        runs,
        api(`repos/${repository}/actions/artifacts?per_page=100`).artifacts,
        process.env.GITHUB_RUN_ID,
        repository,
      );
    } catch {
      console.log(
        'Deployment history unavailable; conservatively deploying both targets.',
      );
    }
  }
  const plan = planDeployment({
    trigger,
    target: process.env.REQUESTED_TARGET,
    baselines,
    changesSince(base) {
      try {
        run('git', ['cat-file', '-e', `${base}^{commit}`]);
      } catch {
        run('git', ['fetch', '--no-tags', '--depth=1', 'origin', base]);
      }
      return run('git', [
        'diff',
        '--no-renames',
        '--name-only',
        '-z',
        base,
        sha,
        '--',
      ])
        .split('\0')
        .filter(Boolean);
    },
  });
  console.log(JSON.stringify({ release: sha, baselines, targets: plan }));
  for (const [target, enabled] of Object.entries(plan))
    appendFileSync(process.env.GITHUB_OUTPUT, `${target}=${enabled}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
