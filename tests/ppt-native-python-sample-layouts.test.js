import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAiSlide,
  materializerPayload,
  runNativePlanValidation,
} from './helpers/ppt-native-python-layout-fixtures.js';

test('native PPTX one-slide sample accepts a physically sound board layout', () => {
  const slide = createAiSlide({
    slideId: 'S01',
    layoutFamily: 'cover_signal',
    title: '三条路径，一个判断',
    core: '判断交付闭环，要同时看同一输入、三条路径执行，以及三项交付门是否全部通过。',
    slotCount: 3,
  });
  slide.template_layout_binding = {
    ...slide.template_layout_binding,
    selected_archetype: 'executive_status_board',
  };
  const payload = materializerPayload([slide]);
  payload.native_ppt_sample_layout_profile = {
    required: true,
    allowed_sample_archetypes: ['sample_status_proof_board', 'sample_decision_proof_split'],
    forbidden_archetypes: ['executive_status_board', 'decision_dashboard', 'professional_system_map'],
  };
  const result = runNativePlanValidation(payload);
  assert.equal(result.ok, true, JSON.stringify(result.failures));
});
