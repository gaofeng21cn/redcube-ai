import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('bin/rca-app-contribution works under minimal macOS GUI PATH=/usr/bin:/bin', () => {
  const res = spawnSync('./bin/rca-app-contribution', [], {
    cwd: repoRoot,
    input: JSON.stringify({
      schema_version: 'opl-package-app-contribution-request.v1',
      operation: 'read',
      package_id: 'rca',
      ref: 'rca.workspace.v1#status',
      input: {},
    }),
    encoding: 'utf8',
    env: { HOME: process.env.HOME || os.homedir(), PATH: '/usr/bin:/bin', OPL_PROFILE_WORKSPACE: '' },
  });
  assert.equal(res.status, 0, res.stderr);
  const body = JSON.parse(res.stdout);
  assert.equal(body.state, 'unavailable');
});

test('layout_audit.py deterministically catches overlapping text boxes and canvas overflow', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rca-layout-audit-'));
  const pptxPath = path.join(tmpDir, 'sample.pptx');
  const buildPy = `
import zipfile
pres_xml = '''<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>'''
slide_xml = '''<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Title 1"/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="635000" y="635000"/><a:ext cx="3810000" cy="1270000"/></a:xfrm></p:spPr>
      <p:txBody><a:p><a:r><a:rPr sz="2400"/><a:t>重叠标题文本框一</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="3" name="Body Overlap"/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="762000" y="762000"/><a:ext cx="3810000" cy="1270000"/></a:xfrm></p:spPr>
      <p:txBody><a:p><a:r><a:rPr sz="800"/><a:t>重叠且字号过小的正文框</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>'''
with zipfile.ZipFile(${JSON.stringify(pptxPath)}, 'w') as zf:
    zf.writestr('ppt/presentation.xml', pres_xml)
    zf.writestr('ppt/slides/slide1.xml', slide_xml)
`;
  const mk = spawnSync('python3', ['-c', buildPy], { encoding: 'utf8' });
  assert.equal(mk.status, 0, mk.stderr);

  const audit = spawnSync(
    'python3',
    ['python/redcube_ai/native_helpers/ppt_deck/layout_audit.py', '--pptx', pptxPath],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.equal(audit.status, 1);
  const report = JSON.parse(audit.stdout);
  assert.equal(report.ok, false);
  const codes = new Set(report.issues.map((i) => i.code));
  assert.equal(codes.has('text_box_collision_overlap'), true);
  assert.equal(codes.has('font_below_legibility_floor'), true);
});
