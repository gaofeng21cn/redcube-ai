#!/usr/bin/env python3
import json
import sys
from pathlib import Path

from redcube_ai.native_helpers.ppt_deck.native_layouts.common import safe_list, safe_text
from redcube_ai.native_helpers.ppt_deck.native_layouts.validation import validate_ai_first_design_plan

ENGINE_CAPABILITIES = {
    'authoring_ir': 'redcube_svg_ir',
    'authoring_ir_version': 1,
    'pptx_writer': 'python_pptx_materializer',
    'editable_pptx': True,
    'strict_svg_preflight': True,
    'true_render_proof_required': True,
    'true_render_proof_renderer': 'libreoffice_headless',
    'cross_platform_render_required': True,
    'screenshot_packaging': False,
    'native_object_families': [
        'text_box',
        'shape',
        'connector',
        'picture',
        'group',
        'path',
        'chart',
        'table',
    ],
    'package_readback': True,
    'template_intake': True,
    'speaker_notes': True,
    'slide_transitions': True,
    'timing_and_animation': True,
}
OFFICECLI_MATERIALIZER_POLICY = {
    'policy_id': 'ppt_native_python_pptx_materializer_quality_gate_v1',
    'adoption_status': 'qa_materializer_discipline_only',
    'rca_main_workflow_owner': 'redcube_stage_review_export',
    'skill_authoring_loop_adopted': False,
    'materializer_role': 'default_editable_pptx_materializer_and_qa_gate',
    'current_pptx_writer': 'python_pptx_materializer',
    'officecli_writer_adapter_default_enabled': False,
    'required_gate_refs': [
        'python_pptx_save_and_reopen',
        'python_pptx_validate',
        'python_pptx_view_issues',
        'python_pptx_view_text',
    ],
    'save_before_close_required': True,
    'validate_required': True,
    'view_issues_required': True,
    'quality_issue_policy': 'record_and_continue_with_ready_claims_closed_when_allow_quality_debt_otherwise_reject',
    'view_text_required': True,
    'true_render_proof_required_after_officecli_gate': True,
    'true_render_proof_substitute_allowed': False,
    'deterministic_cjk_font_family': 'Noto Sans CJK SC',
    'default_visual_route_changed': False,
    'default_executor_changed': False,
}
RENDERER_PIPELINE = 'libreoffice_headless_pdf_png_v1'
RENDERER_KIND = 'libreoffice_headless'
REPO_ROOT = Path(__file__).resolve().parents[4]
DEFAULT_ENGINE_CONTRACT_FILE = (
    REPO_ROOT
    / 'contracts'
    / 'runtime-program'
    / 'ppt-native-python-engine-contract.json'
)
def fail(message: str) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(1)



def load_engine_contract(contract_file: Path) -> dict:
    if not contract_file.exists():
        fail(f'engine contract not found: {contract_file}')
    contract = json.loads(contract_file.read_text(encoding='utf-8'))
    required = {
        'kind': 'redcube_native_ppt_python_engine',
        'language': 'python',
        'contract_version': 1,
        'input_boundary': 'slide_blueprint_plus_visual_direction_json',
        'review_boundary': 'rendered_pptx_screenshots',
    }
    for key, expected in required.items():
        if contract.get(key) != expected:
            fail(f'engine contract field mismatch: {key}')
    routes = contract.get('owned_routes')
    if routes != ['author_pptx_native', 'repair_pptx_native']:
        fail('engine contract owned_routes mismatch')
    capabilities = contract.get('engine_capabilities') or {}
    for key, expected in ENGINE_CAPABILITIES.items():
        if capabilities.get(key) != expected:
            fail(f'engine contract capability mismatch: {key}')
    officecli_policy = contract.get('officecli_materializer_policy') or {}
    for key, expected in OFFICECLI_MATERIALIZER_POLICY.items():
        if officecli_policy.get(key) != expected:
            fail(f'engine contract officecli_materializer_policy mismatch: {key}')
    render_proof = contract.get('true_render_proof') or {}
    if render_proof.get('required') is not True:
        fail('engine contract true_render_proof.required mismatch')
    if render_proof.get('renderer_kind') != RENDERER_KIND:
        fail('engine contract true_render_proof.renderer_kind mismatch')
    if render_proof.get('renderer_pipeline') != RENDERER_PIPELINE:
        fail('engine contract true_render_proof.renderer_pipeline mismatch')
    if render_proof.get('cross_platform_render_required') is not True:
        fail('engine contract true_render_proof.cross_platform_render_required mismatch')
    return contract


def normalize_slide_data(payload: dict) -> list:
    plan = payload.get('editable_shape_plan') or {}
    plan_slides = safe_list(plan.get('slides'))
    blueprint = payload.get('blueprint') or {}
    blueprint_slides = safe_list(blueprint.get('slides'))
    visual_direction = payload.get('visual_direction') if isinstance(payload.get('visual_direction'), dict) else {}
    typography_plan = (
        visual_direction.get('typography_plan')
        if isinstance(visual_direction.get('typography_plan'), dict)
        else {}
    )
    blueprint_by_id = {
        safe_text(slide.get('slide_id'), f'S{index + 1:02d}'): slide
        for index, slide in enumerate(blueprint_slides)
        if isinstance(slide, dict)
    }
    source_slides = plan_slides
    if not source_slides:
        fail('native PPT authoring requires editable_shape_plan.slides; slide_blueprint.slides is context only and cannot substitute for AI-authored native shapes')
    slides = []
    for index, raw_slide in enumerate(source_slides, 1):
        if not isinstance(raw_slide, dict):
            continue
        slide_id = safe_text(raw_slide.get('slide_id'), f'S{index:02d}')
        blueprint_slide = blueprint_by_id.get(slide_id, {})
        merged = {**blueprint_slide, **raw_slide}
        plan_shapes = [
            shape for shape in safe_list(raw_slide.get('native_shapes'))
            if isinstance(shape, dict)
        ]
        template_binding = (
            raw_slide.get('template_layout_binding')
            if isinstance(raw_slide.get('template_layout_binding'), dict)
            else {}
        )
        merged['template_layout_binding'] = template_binding
        merged['_editable_native_shapes'] = plan_shapes
        merged['_typography_plan'] = typography_plan
        slides.append(merged)
    if not slides:
        fail('native PPT authoring requires at least one valid slide object')
    return slides


def validate_ai_first_shape_plan(input_json: Path, engine_contract_file: Path) -> dict:
    payload = json.loads(input_json.read_text(encoding='utf-8'))
    load_engine_contract(engine_contract_file)
    try:
        slides = normalize_slide_data(payload)
    except SystemExit as exc:
        return {
            'ok': False,
            'stage': 'normalize_slide_data',
            'exit_code': int(exc.code or 1) if isinstance(exc.code, int) else 1,
            'failures': [{'reason': 'ai_first_shape_plan_normalization_failed'}],
        }
    failures = []
    for slide in slides:
        slide_id = safe_text(slide.get('slide_id'))
        slide_failures = validate_ai_first_design_plan(slide)
        if slide_failures:
            failures.append({
                'slide_id': slide_id,
                'title': safe_text(slide.get('title')),
                'failures': slide_failures,
            })
    return {
        'ok': len(failures) == 0,
        'stage': 'ai_first_shape_plan_preflight',
        'slide_count': len(slides),
        'failure_count': sum(len(slide.get('failures') or []) for slide in failures),
        'failures': failures,
    }
