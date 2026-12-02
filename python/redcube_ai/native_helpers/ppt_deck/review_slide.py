from typing import Any, Dict, List

from redcube_ai.native_helpers.ppt_deck.review_geometry import (
    collect_edge_failures,
    issue_list,
    occupied_ratio,
    overflow_is_free,
    overlap_failures,
    review_blocks,
)


def review_slide(info: Dict[str, Any]) -> Dict[str, Any]:
    blocks = review_blocks(info)
    block_content_failures = info.get('blockContentAudit', {}).get('failures', []) or []
    actual_surface_overlaps = [
        failure for failure in block_content_failures
        if failure.get('overflow_reason') == 'surface_text_targets_overlap'
    ]
    overlaps = overlap_failures(blocks)
    edge_failures = collect_edge_failures(info.get('auditBlocks', []) or [])
    image_failures = info.get('imageFailures', [])
    checks = {
        'overflow_free': overflow_is_free(info),
        'occlusion_free': not overlaps and not actual_surface_overlaps,
        'edge_clearance_ok': not edge_failures,
        'block_content_fit_ok': not block_content_failures,
        'assets_available': not image_failures,
        'fonts_available': not info.get('fontFailures'),
    }
    return {
        'slide_id': info.get('slideId'),
        'title': info.get('title'),
        'layout_family': info.get('layoutFamily'),
        'status': 'pass' if all(checks.values()) else 'block',
        'checks': checks,
        'metrics': {
            'overlaps': overlaps,
            'edge_clearance_failures': edge_failures,
            'block_content_failures': block_content_failures,
            'occupied_ratio': round(occupied_ratio(blocks), 4),
            'primary_points': info.get('primaryPoints'),
            'speaker_seconds': info.get('speakerSeconds'),
            'missing_media': image_failures,
            'missing_fonts': info.get('fontFailures', []),
        },
        'issues': issue_list(checks),
    }


def summarize_checks(slide_reviews: List[Dict[str, Any]]) -> Dict[str, bool]:
    keys = ('overflow_free', 'occlusion_free', 'edge_clearance_ok', 'block_content_fit_ok', 'assets_available', 'fonts_available')
    return {
        key: all(bool(review.get('checks', {}).get(key)) for review in slide_reviews)
        for key in keys
    }
