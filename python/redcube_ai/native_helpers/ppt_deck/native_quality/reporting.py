from redcube_ai.native_helpers.ppt_deck.native_quality.fit_metrics import native_quality_context
from redcube_ai.native_helpers.ppt_deck.native_quality.scoring import quality_checks, quality_issues


def evaluate_native_slide_quality(native_shapes: list, primary_points: int) -> dict:
    context = native_quality_context(native_shapes, primary_points)
    checks = quality_checks(context)
    return {
        'checks': checks,
        'issues': quality_issues(checks),
        'metrics': quality_metrics(context),
    }


def quality_metrics(context: dict) -> dict:
    return {
        'text_char_count': context['text_char_count'],
        'shape_count': context['shape_count'],
        'occupied_ratio': round(context['occupied_ratio'], 4),
        'bounds_failures': context['bounds_failures'],
        'text_fit_failures': context['text_failures'],
        'block_content_failures': context['text_failures'],
        'overlap_pairs': len(context['text_overlaps']),
        'overlaps': context['text_overlaps'],
        'structural_text_collision_count': len(context['structural_text_collisions']),
        'structural_text_collisions': context['structural_text_collisions'],
        'advisories': {
            'aesthetic_review_required': True,
            'semantic_composition_review_required': True,
        },
    }
