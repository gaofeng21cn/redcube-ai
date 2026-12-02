from redcube_ai.native_helpers.ppt_deck.native_quality.text_validation import text_content_bounds


def straight_line_crosses_rect(line: dict, rect: dict) -> bool:
    """Test the actual diagonal segment written by python-pptx."""
    start, end = 0.0, 1.0
    for minimum, maximum in (('left', 'right'), ('top', 'bottom')):
        origin = line[minimum]
        length = line[maximum] - origin
        if length == 0:
            if not rect[minimum] < origin < rect[maximum]:
                return False
            continue
        start = max(start, (rect[minimum] - origin) / length)
        end = min(end, (rect[maximum] - origin) / length)
    return start < end


def structural_text_collision_failures(native_shapes: list[dict]) -> list[dict]:
    lines = [
        shape for shape in native_shapes
        if shape.get('kind') in {'line', 'connector'} and shape.get('bounds')
        and shape.get('connector_shape', 'straight') == 'straight'
    ]
    failures = []
    for text_shape in native_shapes:
        text_bounds = text_content_bounds(text_shape)
        if not text_bounds:
            continue
        for line in lines:
            if straight_line_crosses_rect(line['bounds'], text_bounds):
                failures.append({
                    'text_shape_id': text_shape.get('shape_id'),
                    'structural_shape_id': line.get('shape_id'),
                })
    return failures
