import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import {
  listWorkspacePackageDirs,
  readRepoFile,
  readRepoJson,
} from './shared.js';

test('package metadata has no repo-local runtime workspace or dependency graph', () => {
  const rootPackage = readRepoJson('package.json');
  const lockfile = readRepoJson('package-lock.json');
  const lockPackages = lockfile.packages ?? {};

  assert.equal(rootPackage.workspaces, undefined);
  assert.equal(rootPackage.dependencies, undefined);
  assert.deepEqual(listWorkspacePackageDirs(), []);
  for (const relativeDir of listWorkspacePackageDirs()) {
    const manifest = readRepoJson(path.join(relativeDir, 'package.json'));
    assert.equal(
      Object.hasOwn(lockPackages, relativeDir),
      true,
      `package-lock.json 缺少 workspace 条目: ${relativeDir} (${manifest.name})`
    );
    assert.equal(lockPackages[relativeDir].name, manifest.name);
  }
});

test('source CI runs scripts/verify.sh ci without coupling to sibling repo checkouts', () => {
  const sourceWorkflow = readRepoFile('.github/workflows/ci.yml');
  assert.doesNotMatch(sourceWorkflow, /one-person-lab|sync_carrier\.py|agents interfaces|agents conformance/);
  assert.match(sourceWorkflow, /scripts\/verify\.sh ci/);
});
