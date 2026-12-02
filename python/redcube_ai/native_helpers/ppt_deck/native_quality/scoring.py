def quality_checks(context: dict) -> dict:
    return {
        'bounds_in_frame': len(context['bounds_failures']) == 0,
        'text_fit_ok': len(context['text_failures']) == 0,
        'overlap_free': not context['text_overlaps'] and not context['structural_text_collisions'],
    }


def quality_issues(checks: dict) -> list[str]:
    issues = []
    if not checks['bounds_in_frame']:
        issues.append('native_shape_out_of_bounds')
    if not checks['text_fit_ok']:
        issues.append('native_text_capacity_exceeded')
    if not checks['overlap_free']:
        issues.append('native_shape_overlap_detected')
    return issues
