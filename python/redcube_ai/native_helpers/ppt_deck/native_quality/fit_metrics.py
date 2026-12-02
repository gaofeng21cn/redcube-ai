from redcube_ai.native_helpers.ppt_deck.native_layouts import safe_text
from redcube_ai.native_helpers.ppt_deck.native_quality.geometry import rect_overlap_area, rect_union_area
from redcube_ai.native_helpers.ppt_deck.native_quality_constants import CANVAS_PX
from redcube_ai.native_helpers.ppt_deck.native_quality.text_validation import (
    text_capacity_failure,
    text_content_bounds,
)
from redcube_ai.native_helpers.ppt_deck.native_quality.visual_validation import structural_text_collision_failures


def native_quality_context(native_shapes: list, primary_points: int) -> dict:
    text_shapes = [
        shape for shape in native_shapes
        if safe_text(shape.get('kind')).lower() in {'text', 'text_box'}
        and safe_text(shape.get('text'))
    ]
    text_failures = [
        failure for failure in (text_capacity_failure(shape) for shape in text_shapes)
        if failure
    ]
    text_overlaps = text_overlap_failures(text_shapes)
    structural_text_collisions = structural_text_collision_failures(native_shapes)
    bounds_failures = shape_bounds_failures(native_shapes)
    return {
        'native_shapes': native_shapes,
        'primary_points': primary_points,
        'text_shapes': text_shapes,
        'text_char_count': sum(len(safe_text(shape.get('text'))) for shape in text_shapes),
        'text_failures': text_failures,
        'text_overlaps': text_overlaps,
        'structural_text_collisions': structural_text_collisions,
        'bounds_failures': bounds_failures,
        'occupied_ratio': occupied_ratio(native_shapes),
        'shape_count': len(native_shapes),
    }


def shape_bounds_failures(native_shapes: list[dict]) -> list[dict]:
    failures = []
    canvas_width, canvas_height = CANVAS_PX
    for shape in native_shapes:
        bounds = shape.get('bounds') or {}
        left = float(bounds.get('left') or 0.0)
        top = float(bounds.get('top') or 0.0)
        right = float(bounds.get('right') or left + float(bounds.get('width') or 0.0))
        bottom = float(bounds.get('bottom') or top + float(bounds.get('height') or 0.0))
        if left < 0 or top < 0 or right > canvas_width or bottom > canvas_height:
            failures.append({
                'shape_id': shape.get('shape_id'),
                'bounds': bounds,
                'reason': 'native_shape_out_of_bounds',
            })
    return failures


def text_overlap_failures(text_shapes: list[dict]) -> list[dict]:
    content = [(shape, bounds) for shape in text_shapes if (bounds := text_content_bounds(shape))]
    failures = []
    for index, (shape_a, bounds_a) in enumerate(content):
        for shape_b, bounds_b in content[index + 1:]:
            overlap_area = rect_overlap_area(bounds_a, bounds_b)
            if overlap_area <= 0:
                continue
            failures.append({
                'a': shape_a.get('shape_id'),
                'b': shape_b.get('shape_id'),
                'overlap_area': round(overlap_area, 2),
            })
    return failures


def occupied_ratio(native_shapes: list[dict]) -> float:
    rects = [
        shape['bounds']
        for shape in native_shapes
        if shape.get('bounds') and safe_text(shape.get('quality_role')) == 'content'
    ]
    area = rect_union_area(rects)
    frame_area = CANVAS_PX[0] * CANVAS_PX[1]
    return max(0.0, min(1.0, area / frame_area))
