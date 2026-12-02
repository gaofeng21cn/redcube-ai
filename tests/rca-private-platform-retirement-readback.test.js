import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { buildPrivatePlatformSourceGuardReadback } from '../scripts/check-private-platform-retirement.ts';

const repoRoot = path.resolve('.');
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));

function assertReadback(payload) {
  assert.equal(payload.surface_kind, 'rca_private_platform_source_guard_summary');
  assert.equal(payload.state, 'passed_repo_source_guard_only');
  assert.deepEqual(payload.failed_checks, []);
  assert.equal(payload.guard_summary.present_retired_source_root_count, 0);
  assert.equal(payload.guard_summary.retired_runtime_token_violation_count, 0);
  assert.equal(payload.guard_summary.hosted_runtime_command_template_count, 0);
}

test('RCA no-resurrection readback proves private source roots and command templates are absent', () => {
  assertReadback(buildPrivatePlatformSourceGuardReadback());
});

test('RCA package and functional audit expose no repo-local runtime or handler', () => {
  const packageJson = readJson('package.json');
  const audit = readJson('contracts/functional_privatization_audit.json');

  assert.equal(packageJson.workspaces, undefined);
  assert.equal(packageJson.dependencies, undefined);
  assert.equal(fs.existsSync(path.join(repoRoot, 'contracts/private_functional_surface_policy.json')), false);
  assert.equal(audit.defaults_profile, 'opl.standard-functional-privatization-audit.v1');
  assert.equal('private_functional_surface_admission_policy_ref' in audit, false);
  assert.equal(audit.physical_source_morphology_policy.authority_boundary.domain_can_claim_generic_runtime_owner, false);
  assert.equal(audit.physical_source_morphology_policy.authority_boundary.domain_repo_can_own_generated_surface, false);
});

test('RCA no-resurrection command emits compact parseable JSON', () => {
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', 'scripts/check-private-platform-retirement.ts', '--format', 'json'],
    { cwd: repoRoot, encoding: 'utf8' },
  );

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(result.stdout.length < 20000);
  assertReadback(JSON.parse(result.stdout));
});
