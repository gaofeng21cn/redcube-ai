def rect_overlap_area(rect_a: dict, rect_b: dict) -> float:
    overlap_w = max(0.0, min(rect_a['right'], rect_b['right']) - max(rect_a['left'], rect_b['left']))
    overlap_h = max(0.0, min(rect_a['bottom'], rect_b['bottom']) - max(rect_a['top'], rect_b['top']))
    return overlap_w * overlap_h


def rect_union_area(rects: list[dict]) -> float:
    if not rects:
        return 0.0
    x_edges = sorted({float(rect[key]) for rect in rects for key in ('left', 'right')})
    y_edges = sorted({float(rect[key]) for rect in rects for key in ('top', 'bottom')})
    area = 0.0
    for left, right in zip(x_edges, x_edges[1:]):
        for top, bottom in zip(y_edges, y_edges[1:]):
            if right <= left or bottom <= top:
                continue
            center_x = (left + right) / 2.0
            center_y = (top + bottom) / 2.0
            if any(
                float(rect['left']) <= center_x <= float(rect['right'])
                and float(rect['top']) <= center_y <= float(rect['bottom'])
                for rect in rects
            ):
                area += (right - left) * (bottom - top)
    return area
