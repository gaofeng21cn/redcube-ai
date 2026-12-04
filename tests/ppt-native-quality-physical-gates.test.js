import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { resolveRedCubePythonCommand } from '../scripts/run-test-group-lib.ts';

function bounds(left, top, width, height) {
  return { left, top, width, height, right: left + width, bottom: top + height };
}

function evaluate(shapes) {
  const python = resolveRedCubePythonCommand();
  const script = `
import json
import sys
from redcube_ai.native_helpers.ppt_deck.native import evaluate_native_slide_quality
payload = json.loads(sys.stdin.read())
print(json.dumps(evaluate_native_slide_quality(payload, 0), ensure_ascii=False))
`;
  return JSON.parse(execFileSync(python.command, [...(python.args || []), '-c', script], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      PYTHONPATH: [path.resolve('python'), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
      PYTHONDONTWRITEBYTECODE: '1',
    },
    input: JSON.stringify(shapes),
    encoding: 'utf-8',
  }));
}

test('native PPT physical checks allow short labels, sparse layouts, underlines, and RCA terms', () => {
  const result = evaluate([
    {
      shape_id: 'title', kind: 'text_box', quality_role: 'content', role: 'title',
      text: 'RCA and RedCube 客观专业版', font_size: 18,
      underline: true, bounds: bounds(80, 40, 420, 48),
    },
    {
      shape_id: 'tag', kind: 'text_box', quality_role: 'content', role: 'tag',
      text: 'Q3', font_size: 16, bounds: bounds(80, 140, 120, 28),
    },
  ]);

  assert.deepEqual(result.issues, []);
  assert.equal(result.metrics.bounds_failures.length, 0);
  assert.equal(result.metrics.text_fit_failures.length, 0);
  assert.equal(result.metrics.composition_signature, undefined);
  assert.equal(result.metrics.semantic_visual_evidence, undefined);
});

test('native PPT physical checks detect clipped text and overlapping visible text', () => {
  const clipped = evaluate([{
    shape_id: 'clipped', kind: 'text_box', quality_role: 'content', role: 'body',
    text: 'This sentence cannot fit in a very small box.', font_size: 24,
    bounds: bounds(80, 100, 35, 18),
  }]);
  assert.equal(clipped.checks.text_fit_ok, false);
  assert.ok(clipped.issues.includes('native_text_capacity_exceeded'));

  const overlapped = evaluate([
    {
      shape_id: 'first', kind: 'text_box', quality_role: 'content', text: 'Overlapping words',
      font_size: 18, bounds: bounds(100, 100, 300, 40),
    },
    {
      shape_id: 'second', kind: 'text_box', quality_role: 'content', text: 'More overlapping words',
      font_size: 18, bounds: bounds(110, 105, 300, 40),
    },
  ]);
  assert.equal(overlapped.checks.overlap_free, false);
  assert.ok(overlapped.issues.includes('native_shape_overlap_detected'));
});

test('native PPT checks use visible text extent and the actual connector segment', () => {
  const boxOnlyOverlap = evaluate([
    {
      shape_id: 'upper', kind: 'text_box', quality_role: 'content', text: 'A',
      font_size: 18, bounds: bounds(100, 100, 250, 200),
    },
    {
      shape_id: 'lower', kind: 'text_box', quality_role: 'content', text: 'B',
      font_size: 18, bounds: bounds(100, 140, 250, 200),
    },
  ]);
  assert.equal(boxOnlyOverlap.checks.overlap_free, true);

  const crossingLine = evaluate([
    {
      shape_id: 'label', kind: 'text_box', quality_role: 'content', text: 'Readable label',
      font_size: 18, bounds: bounds(100, 100, 220, 60),
    },
    {
      shape_id: 'rail', kind: 'connector', quality_role: 'structural',
      bounds: bounds(80, 110, 260, 0.4),
    },
  ]);
  assert.equal(crossingLine.checks.overlap_free, false);

  const clearDiagonal = evaluate([
    {
      shape_id: 'corner-label', kind: 'text_box', quality_role: 'content', text: 'A',
      font_size: 18, bounds: bounds(80, 0, 20, 24),
    },
    {
      shape_id: 'diagonal', kind: 'connector', quality_role: 'structural',
      bounds: bounds(0, 0, 100, 100),
    },
  ]);
  assert.equal(clearDiagonal.checks.overlap_free, true);
});

test('native PPT physical checks block out-of-bounds geometry', () => {
  const result = evaluate([{
    shape_id: 'outside', kind: 'rect', quality_role: 'decorative',
    bounds: bounds(1140, 630, 40, 30),
  }]);

  assert.equal(result.checks.bounds_in_frame, false);
  assert.ok(result.issues.includes('native_shape_out_of_bounds'));
});
