from typing import Any, Dict, List, Tuple

FRAME_WIDTH = 1152.0
FRAME_HEIGHT = 648.0
DEFAULT_DEVICE_SCALE_FACTOR = 2.0
BLOCK_CONTENT_OVERFLOW_TOLERANCE = 1.5
SURFACE_SCROLL_OVERFLOW_TOLERANCE = 4.0


def set_frame_size(width: float, height: float) -> None:
    global FRAME_WIDTH, FRAME_HEIGHT
    FRAME_WIDTH = float(width)
    FRAME_HEIGHT = float(height)


def clamp(value: float, lower: float, upper: float) -> float:
    return max(lower, min(upper, value))


def overlap_details(block_a: Dict[str, Any], block_b: Dict[str, Any]) -> Tuple[float, float, float]:
    ax1, ay1 = float(block_a.get('left', 0)), float(block_a.get('top', 0))
    ax2, ay2 = ax1 + float(block_a.get('width', 0)), ay1 + float(block_a.get('height', 0))
    bx1, by1 = float(block_b.get('left', 0)), float(block_b.get('top', 0))
    bx2, by2 = bx1 + float(block_b.get('width', 0)), by1 + float(block_b.get('height', 0))
    width = max(0.0, min(ax2, bx2) - max(ax1, bx1))
    height = max(0.0, min(ay2, by2) - max(ay1, by1))
    return width, height, width * height


def is_decorative_surface_container(block: Dict[str, Any]) -> bool:
    return bool(block.get('hasSurfaceFrame')) and int(block.get('textNodeCount', 0) or 0) == 0


def should_ignore_overlap(block_a: Dict[str, Any], block_b: Dict[str, Any], ratio: float) -> bool:
    return ratio >= 0.98 and is_decorative_surface_container(block_a) != is_decorative_surface_container(block_b)


def review_blocks(info: Dict[str, Any]) -> List[Dict[str, Any]]:
    return [block for block in (info.get('blocks', []) or []) if not is_decorative_surface_container(block)]


def overflow_is_free(info: Dict[str, Any]) -> bool:
    wrapper = info.get('wrapper', {}) or {}
    return (
        float(wrapper.get('scrollWidth', 0)) <= float(wrapper.get('clientWidth', 0)) + 1
        and float(wrapper.get('scrollHeight', 0)) <= float(wrapper.get('clientHeight', 0)) + 1
        and not bool(info.get('bodyScroll'))
    )


def overlap_failures(blocks: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    failures = []
    for index, block in enumerate(blocks):
        for other in blocks[index + 1:]:
            width, height, area = overlap_details(block, other)
            if width <= BLOCK_CONTENT_OVERFLOW_TOLERANCE or height <= BLOCK_CONTENT_OVERFLOW_TOLERANCE:
                continue
            smaller_area = max(1.0, min(float(block.get('area', 0)), float(other.get('area', 0))))
            ratio = area / smaller_area
            if should_ignore_overlap(block, other, ratio):
                continue
            failures.append({'a': block.get('id'), 'b': other.get('id'), 'ratio': round(ratio, 4)})
    return failures


def occupied_ratio(blocks: List[Dict[str, Any]]) -> float:
    occupied_area = sum(float(block.get('area', 0)) for block in blocks)
    frame_area = FRAME_WIDTH * FRAME_HEIGHT
    return clamp(occupied_area / frame_area if frame_area else 0.0, 0.0, 1.0)


def clearance_failures(block: Dict[str, Any]) -> List[Dict[str, Any]]:
    rect = block.get('rect') or block
    left = float(rect.get('left', 0) or 0)
    top = float(rect.get('top', 0) or 0)
    right = float(rect.get('right', left + float(rect.get('width', 0) or 0)))
    bottom = float(rect.get('bottom', top + float(rect.get('height', 0) or 0)))
    tolerance = BLOCK_CONTENT_OVERFLOW_TOLERANCE
    if left >= -tolerance and top >= -tolerance and right <= FRAME_WIDTH + tolerance and bottom <= FRAME_HEIGHT + tolerance:
        return []
    return [{'block_id': block.get('id'), 'scope': 'frame', 'reason': 'out_of_bounds', 'rect': rect}]


def collect_edge_failures(audit_blocks: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [failure for block in audit_blocks for failure in clearance_failures(block)]


def issue_list(checks: Dict[str, bool]) -> List[str]:
    mapping = {
        'overflow_free': 'overflow_detected',
        'occlusion_free': 'occlusion_detected',
        'block_content_fit_ok': 'block_content_overflow_detected',
        'edge_clearance_ok': 'out_of_bounds_geometry',
        'assets_available': 'missing_media',
        'fonts_available': 'missing_fonts',
    }
    return [issue for check, issue in mapping.items() if not checks.get(check, True)]
