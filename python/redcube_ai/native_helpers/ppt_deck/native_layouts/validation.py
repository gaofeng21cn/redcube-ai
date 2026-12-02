from redcube_ai.native_helpers.ppt_deck.native_layout_constants import OFFICECLI_SHAPE_KINDS
from redcube_ai.native_helpers.ppt_deck.native_layouts.common import (
    ai_shape_text,
    native_ai_design_shapes,
    safe_text,
    shape_kind,
)
from redcube_ai.native_helpers.ppt_deck.native_layouts.geometry import ai_shape_bounds_in
from redcube_ai.native_helpers.ppt_deck.native_layouts.text_metrics import (
    ai_shape_font_size,
    ai_text_capacity_failure,
)

__all__ = ['validate_ai_first_design_plan']


def validate_ai_first_design_plan(slide_data: dict) -> list[dict]:
    failures = []
    shapes = native_ai_design_shapes(slide_data)
    seen_shape_ids = set()
    for shape in shapes:
        shape_id = safe_text(shape.get('shape_id'))
        kind = shape_kind(shape)
        text = ai_shape_text(shape)
        if not shape_id:
            failures.append({'reason': 'ai_first_shape_id_missing'})
        elif shape_id in seen_shape_ids:
            failures.append({'reason': 'ai_first_shape_id_duplicate', 'shape_id': shape_id})
        seen_shape_ids.add(shape_id)
        if kind not in OFFICECLI_SHAPE_KINDS:
            failures.append({'reason': 'ai_first_shape_kind_not_officecli_materializable', 'shape_id': shape_id, 'kind': kind})
            continue
        if ai_shape_bounds_in(shape) is None:
            failures.append({'reason': 'ai_first_shape_bounds_invalid', 'shape_id': shape_id})
        if kind in {'text', 'text_box'} and text:
            if ai_shape_font_size(shape, safe_text(shape.get('role'))) <= 0:
                failures.append({'reason': 'ai_first_font_size_missing', 'shape_id': shape_id})
            capacity_failure = ai_text_capacity_failure(shape)
            if capacity_failure:
                failures.append(capacity_failure)
        if kind == 'picture':
            source = safe_text(
                shape.get('source_file') or shape.get('src') or shape.get('source')
                or shape.get('file') or shape.get('source_data_uri')
            )
            if not source:
                failures.append({'reason': 'ai_first_picture_source_missing', 'shape_id': shape_id})
    return failures
