import test from 'node:test';
import assert from 'node:assert/strict';
import {
  materializerPayload,
  runNativeMaterializer,
  runNativePlanValidation,
} from './helpers/ppt-native-python-layout-fixtures.js';

const label = {
  shape_id: 'label', kind: 'text_box', role: 'route_label',
  editable_text: '验证路径', font_size: 18, margin_in: 0.02,
  bounds: { left_in: 1, top_in: 1, width_in: 0.8, height_in: 1 },
  fill: '#E6F0F8', line: 'none',
};

function labelPlan(shape) {
  return materializerPayload([{
    slide_id: 'S01', title: 'Editable label', native_shapes: [shape],
  }]);
}

test('native PPT accepts wrapped text and preserves the authored margin', () => {
  const { slides, pptx_slides } = runNativeMaterializer(labelPlan(label));
  assert.equal(slides[0].checks.text_fit_ok, true);
  assert.equal(slides[0].native_shapes[0].margin_in, label.margin_in);
  assert.equal(pptx_slides[0][0].text, label.editable_text);
});

test('native PPT preflight rejects text that cannot fit its frame', () => {
  const result = runNativePlanValidation(labelPlan({
    ...label,
    bounds: { ...label.bounds, height_in: 0.2 },
  }));
  assert.equal(result.ok, false);
  assert.match(JSON.stringify(result.failures), /ai_first_text_capacity_exceeded/);
});
