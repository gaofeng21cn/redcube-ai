import math

from redcube_ai.native_helpers.ppt_deck.native_layouts import safe_text
from redcube_ai.native_helpers.ppt_deck.native_layouts.text_metrics import weighted_text_width_pt


def text_layout_metrics(shape: dict) -> dict | None:
    if shape.get('kind') not in {'text', 'text_box'}:
        return None
    text = safe_text(shape.get('text'))
    if not text:
        return None
    bounds = shape.get('bounds') or {}
    width = float(bounds.get('width') or 0.0)
    height = float(bounds.get('height') or 0.0)
    font_size = float(shape.get('font_size') or 0.0)
    if width <= 0 or height <= 0 or font_size <= 0:
        return None
    margin = max(0.0, float(shape.get('margin_in') or 0.0)) * 72.0
    available_width = max(width - margin * 2.0, 1.0)
    available_height = max(height - margin * 2.0, 1.0)
    line_widths = [weighted_text_width_pt(line, font_size) for line in (text.splitlines() or [''])]
    estimated_lines = sum(max(1, math.ceil(line_width / available_width)) for line_width in line_widths)
    estimated_height = estimated_lines * font_size * 1.18
    content_height = min(estimated_height, available_height)
    valign = safe_text(shape.get('valign')).lower()
    top = float(bounds.get('top') or 0.0) + margin
    if valign == 'center':
        top += max(0.0, available_height - content_height) / 2.0
    elif valign == 'bottom':
        top += max(0.0, available_height - content_height)
    content_width = min(max(line_widths, default=0.0), available_width)
    align = safe_text(shape.get('align')).lower()
    left = float(bounds.get('left') or 0.0) + margin
    if align in {'center', 'centre'}:
        left += max(0.0, available_width - content_width) / 2.0
    elif align in {'right', 'end'}:
        left += max(0.0, available_width - content_width)
    return {
        'estimated_lines': estimated_lines,
        'estimated_height': estimated_height,
        'available_height': available_height,
        'content_bounds': {
            'left': left,
            'top': top,
            'right': left + content_width,
            'bottom': top + content_height,
        },
    }


def text_content_bounds(shape: dict) -> dict | None:
    metrics = text_layout_metrics(shape)
    return metrics['content_bounds'] if metrics else None


def text_capacity_failure(shape: dict) -> dict | None:
    """Estimate text clipping from rendered box capacity, font size, and margins."""
    metrics = text_layout_metrics(shape)
    if not metrics:
        return None
    estimated_height = metrics['estimated_height']
    available_height = metrics['available_height']
    if estimated_height <= available_height:
        return None
    return {
        'shape_id': shape.get('shape_id'),
        'overflow_reason': 'native_text_capacity_exceeded',
        'estimated_lines': metrics['estimated_lines'],
        'estimated_height': round(estimated_height, 2),
        'available_height': round(available_height, 2),
    }
