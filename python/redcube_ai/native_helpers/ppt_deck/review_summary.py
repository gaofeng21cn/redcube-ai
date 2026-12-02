import json
import statistics
from pathlib import Path
from typing import Any, Dict, List

from redcube_ai.native_helpers.ppt_deck.review_geometry import issue_list


def baseline_check(slide_reviews: List[Dict[str, Any]], baseline_file: Path) -> Dict[str, Any]:
    if not baseline_file.exists():
        raise ValueError(f'Baseline review file not found: {baseline_file}')
    baseline = json.loads(baseline_file.read_text(encoding='utf-8'))
    baseline_reviews = baseline.get('slide_reviews', []) or []
    current_avg = statistics.mean([review['metrics']['occupied_ratio'] for review in slide_reviews]) if slide_reviews else 0.0
    baseline_avg = statistics.mean([review.get('metrics', {}).get('occupied_ratio', 0.0) for review in baseline_reviews]) if baseline_reviews else 0.0
    current_failures = sum(bool(issue_list(review.get('checks', {}))) for review in slide_reviews)
    baseline_failures = sum(bool(issue_list(review.get('checks', {}))) for review in baseline_reviews)
    delta = current_failures - baseline_failures
    verdict = 'improved' if delta < 0 else ('degraded' if delta > 0 else 'acceptable')
    return {
        'baseline_comparison_passed': delta <= 0,
        'baseline_review_file': str(baseline_file),
        'current_average_density': round(current_avg, 4),
        'baseline_average_density': round(baseline_avg, 4),
        'current_failed_slides': current_failures,
        'baseline_failed_slides': baseline_failures,
        'relative_quality': {
            'verdict': verdict,
            'degradations': ['failed_slide_count'] if delta > 0 else [],
            'improvements': ['failed_slide_count'] if delta < 0 else [],
            'acceptable_changes': ['failed_slide_count'] if delta == 0 else [],
            'dimensions': [{
                'dimension_id': 'failed_slide_count',
                'label': '物理缺陷页数',
                'current': current_failures,
                'baseline': baseline_failures,
                'delta': delta,
                'tolerance': 0,
                'preferred_direction': 'lower',
                'status': verdict,
            }],
        },
        'summary': f'物理缺陷页数从 {baseline_failures} 页变为 {current_failures} 页。',
    }


def build_markdown(result: Dict[str, Any]) -> str:
    lines = ['# 视觉质控', '']
    checks = result.get('checks', {})
    lines.append('## 总体检查')
    for key, value in checks.items():
        lines.append(f'- {key}: {"PASS" if value else "BLOCK"}')
    lines.append('')
    lines.append('## 分页记录')
    for review in result.get('slide_reviews', []):
        lines.append(f"### {review.get('slide_id')} / {review.get('title')}")
        lines.append(f"- layout_family: {review.get('layout_family')}")
        lines.append(f"- screenshot: {review.get('screenshot_file')}")
        lines.append(f"- occupied_ratio: {review.get('metrics', {}).get('occupied_ratio')}")
        lines.append(f"- primary_points: {review.get('metrics', {}).get('primary_points')}")
        lines.append(f"- speaker_seconds: {review.get('metrics', {}).get('speaker_seconds')}")
        if review.get('issues'):
            lines.append(f"- issues: {', '.join(review['issues'])}")
        else:
            lines.append('- issues: none')
        lines.append('')
    return '\n'.join(lines).strip() + '\n'
