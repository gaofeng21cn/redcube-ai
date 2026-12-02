import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const repoRoot = path.resolve('.');
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));

function refPath(ref) {
  return String(ref).split('#', 1)[0].replace(/\/$/, '');
}

test('RCA functional audit is canonical and contains only authority-function inventory', () => {
  const audit = readJson('contracts/functional_privatization_audit.json');

  assert.equal(audit.surface_kind, 'functional_privatization_audit');
  assert.equal(audit.schema_version, 1);
  assert.equal(audit.defaults_profile, 'opl.standard-functional-privatization-audit.v1');
  assert.equal(audit.domain_id, 'redcube_ai');
  assert.equal(audit.target_domain_id, 'redcube_ai');
  assert.equal('private_functional_surface_admission_policy_ref' in audit, false);
  assert.equal('forbidden_generic_owner_roles' in audit, false);
  assert.equal(audit.physical_source_morphology_policy.authority_boundary.domain_can_claim_generic_runtime_owner, false);
  assert.equal(audit.physical_source_morphology_policy.authority_boundary.domain_repo_can_own_generated_surface, false);
  assert.deepEqual(
    audit.modules.map((entry) => entry.module_id),
    ['rca.visual_authority_decisions', 'rca.python_native_helpers'],
  );
  for (const entry of audit.modules) {
    assert.equal(entry.classification, 'minimal_authority_function');
    assert.equal('standardization_layer' in entry, false);
    assert.notDeepEqual(entry.active_callers, []);
    assert.equal(entry.semantic_equivalence_status, 'cleared_by_boundary');
    for (const sourceRef of entry.code_paths) {
      assert.equal(fs.existsSync(path.join(repoRoot, refPath(sourceRef))), true, sourceRef);
    }
  }
  assert.equal(audit.modules.some((entry) => /adapter|runtime|wrapper|session/i.test(entry.module_id)), false);
  assert.equal(audit.authority_boundary.domain_can_claim_generic_runtime_owner, false);
  assert.equal(audit.authority_boundary.domain_repo_can_own_generated_surface, false);
});
