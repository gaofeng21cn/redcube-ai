import json

from redcube_ai.native_helpers.ppt_deck.native_layouts.common import safe_list, safe_text


def manifest_qa_failures(manifest_slides: list[dict]) -> list[dict]:
    failures = []
    for slide in manifest_slides:
        issues = [safe_text(issue) for issue in safe_list(slide.get('issues')) if safe_text(issue)]
        if not issues:
            continue
        failures.append({
            'reason': 'native_pptx_manifest_physical_quality_failed',
            'slide_id': safe_text(slide.get('slide_id')),
            'title': safe_text(slide.get('title')),
            'issues': issues,
            'physical_failures': {
                'bounds': (slide.get('metrics') or {}).get('bounds_failures') or [],
                'text_fit': (slide.get('metrics') or {}).get('text_fit_failures') or [],
                'overlaps': (slide.get('metrics') or {}).get('overlaps') or [],
                'structural_text_collisions': (slide.get('metrics') or {}).get('structural_text_collisions') or [],
            },
        })
    return failures


def fail_closed_on_manifest_qa(manifest_slides: list[dict]) -> None:
    failures = manifest_qa_failures(manifest_slides)
    if failures:
        raise RuntimeError(
            'native PPTX physical QA failed: '
            + json.dumps({'fail_closed': True, 'failures': failures}, ensure_ascii=False, sort_keys=True)
        )
