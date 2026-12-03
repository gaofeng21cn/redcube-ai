import { spawnSync } from 'node:child_process';
import type { SpawnSyncOptions } from 'node:child_process';
import process from 'node:process';
import type { VerifyStep } from './test-registry.ts';

import {
  buildVerifyLanePlan,
  listVerifyLanes,
  normalizeVerifyLane,
} from './test-registry.ts';
import { ensureRepoTempEnvironment } from './verification-runtime.ts';

ensureRepoTempEnvironment('scripts/verify-lane.ts', process.argv.slice(2));

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type VerifyCommand =
  | 'node'
  | 'npm'
  | 'python3'
  | 'scripts/repo-hygiene.sh';

function run(command: VerifyCommand, args: readonly string[] = [], options: SpawnSyncOptions = {}): void {
  const spawnOptions: SpawnSyncOptions = {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'inherit',
    ...options,
  };
  const result = command === 'node'
    ? spawnSync('node', args, spawnOptions)
    : command === 'npm'
      ? spawnSync('npm', args, spawnOptions)
      : command === 'python3'
        ? spawnSync('python3', args, spawnOptions)
        : spawnSync('scripts/repo-hygiene.sh', args, spawnOptions);
  if (result.error) throw result.error;
  if ((result.status ?? 1) !== 0) {
    process.exit(result.status ?? 1);
  }
}

function npmRun(script: string, args: readonly string[] = [], options: SpawnSyncOptions = {}): void {
  run('npm', ['run', '--silent', script, ...args], options);
}

async function runStep(step: VerifyStep, forwardedArgs: readonly string[]): Promise<void> {
  if (step.kind === 'build') {
    npmRun('build');
    return;
  }
  if (step.kind === 'typecheck') {
    npmRun('typecheck');
    return;
  }
  if (step.kind === 'test-group') {
    run('node', [
      'scripts/run-test-group.ts',
      step.group,
      ...forwardedArgs,
    ]);
    return;
  }
  const unsupportedStep: never = step;
  throw new Error(`Unsupported verification step: ${JSON.stringify(unsupportedStep)}`);
}

function printUsage(): void {
  process.stderr.write(`Usage: node scripts/verify-lane.ts <${listVerifyLanes().join('|')}> [node --test args]\n`);
}

const [rawLane = 'smoke', ...rawArgs] = process.argv.slice(2);
const forwardedArgs = rawArgs.filter((arg) => arg !== '--verify-wrapper');
const lane = normalizeVerifyLane(rawLane);

try {
  run('scripts/repo-hygiene.sh');

  const plan = buildVerifyLanePlan(lane);
  for (const step of plan.steps) {
    await runStep(step, forwardedArgs);
  }
} catch (error) {
  process.stderr.write(`${errorMessage(error)}\n`);
  printUsage();
  process.exit(1);
}
