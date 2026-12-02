import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';

import { readRepoFile, readRepoJson, repoRoot } from './shared.js';

test('source CI stays on per-change and manual triggers while qualification is weekly or manual', () => {
  const workflow = readRepoFile('.github/workflows/ci.yml');
  const qualification = readRepoFile('.github/workflows/qualification.yml');

  assert.match(workflow, /push:\n\s+branches: \[main\]/);
  assert.match(workflow, /^  pull_request:/m);
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /schedule:/);
  assert.match(qualification, /workflow_dispatch:/);
  assert.match(qualification, /schedule:\n\s+- cron:\s*['"]17 19 \* \* 0['"]/);
  assert.doesNotMatch(qualification, /pull_request:/);
  assert.match(
    workflow,
    /concurrency:\n\s+group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}\n\s+cancel-in-progress: true/,
  );

  for (const contractPath of [
    'tools/native-ppt-proof/ci-contract.json',
    'tools/image-ppt-proof/ci-contract.json',
  ]) {
    const contract = readRepoJson(contractPath);
    assert.deepEqual(
      contract.default_quality_lane.required_workflow_events,
      ['pull_request', 'workflow_dispatch'],
    );
  }
});

test('verify wrapper routes cleanly through verify-lane without retired structural or line-budget gates', () => {
  const verify = readRepoFile('scripts/verify.sh');
  const verifyLane = readRepoFile('scripts/verify-lane.ts');

  assert.match(verify, /run-with-repo-temp-env\.sh/);
  assert.match(verify, /scripts\/verify-lane\.ts "\$lane" --verify-wrapper "\$@"/);
  assert.doesNotMatch(verify, /case "\$lane" in/);
  assert.equal(existsSync(path.join(repoRoot, 'scripts/line-budget.ts')), false);
  assert.doesNotMatch(verifyLane, /line-budget|runStructure|run-structural-quality-gate/);
  assert.doesNotMatch(verify, /quality details|opl-quality-details|structural-quality-gate/);
});
