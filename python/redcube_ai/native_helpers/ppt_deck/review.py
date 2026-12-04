#!/usr/bin/env python3
import argparse
import asyncio
import json
import os
import statistics
import sys
from pathlib import Path
from typing import Any, Dict, List, Tuple

from playwright.async_api import async_playwright

from redcube_ai.native_helpers.ppt_deck.review_geometry import (
    BLOCK_CONTENT_OVERFLOW_TOLERANCE,
    DEFAULT_DEVICE_SCALE_FACTOR,
    SURFACE_SCROLL_OVERFLOW_TOLERANCE,
    set_frame_size,
)
from redcube_ai.native_helpers.ppt_deck.review_summary import (
    baseline_check as compute_baseline_check,
    build_markdown,
)

from redcube_ai.native_helpers.ppt_deck.review_slide import review_slide, summarize_checks


CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]


def _find_playwright_cache_binaries(prefix: str, rel_paths: List[Tuple[str, ...]]) -> List[str]:
    found: List[str] = []
    home = Path.home()
    for cache_dir in (home / "Library" / "Caches" / "ms-playwright", home / ".cache" / "ms-playwright"):
        if not cache_dir.is_dir():
            continue
        dirs = [entry for entry in cache_dir.iterdir() if entry.is_dir() and entry.name.startswith(prefix)]

        def _rev_key(entry: Path) -> Tuple[int, str]:
            suffix = entry.name[len(prefix):]
            return (int(suffix) if suffix.isdigit() else 0, entry.name)

        for entry in sorted(dirs, key=_rev_key, reverse=True):
            for parts in rel_paths:
                candidate = entry.joinpath(*parts)
                if candidate.is_file():
                    found.append(str(candidate))
    return found


def resolve_browser_candidates() -> List[str]:
    """Resolve automation browsers before falling back to system Google Chrome."""
    home = Path.home()
    raw_candidates: List[str] = []
    env_chrome = os.environ.get("CHROME_PATH", "").strip()
    if env_chrome:
        raw_candidates.append(env_chrome)
    raw_candidates.append(str(home / ".local" / "share" / "automation-browsers" / "chrome-headless-shell" / "chrome-headless-shell"))
    raw_candidates.extend(_find_playwright_cache_binaries("chromium_headless_shell-", [
        ("chrome-headless-shell-mac-arm64", "chrome-headless-shell"),
        ("chrome-headless-shell-mac-x64", "chrome-headless-shell"),
        ("chrome-headless-shell-linux", "chrome-headless-shell"),
        ("chrome-linux", "headless_shell"),
    ]))
    raw_candidates.append(str(home / ".local" / "share" / "automation-browsers" / "Google Chrome for Testing.app" / "Contents" / "MacOS" / "Google Chrome for Testing"))
    raw_candidates.extend(_find_playwright_cache_binaries("chromium-", [
        ("chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
        ("chrome-mac-x64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
        ("chrome-linux64", "chrome"),
        ("chrome-linux", "chrome"),
    ]))
    raw_candidates.extend(CHROME_CANDIDATES)
    deduped: List[str] = []
    for candidate in raw_candidates:
        if candidate and candidate not in deduped and Path(candidate).is_file():
            deduped.append(candidate)
    return deduped


def fail(message: str) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(1)


def target_slide_indexes(slide_ids: str, total: int) -> List[int]:
    ids = [item.strip() for item in str(slide_ids or '').split(',') if item.strip()]
    if not ids:
        return list(range(total))
    indexes: List[int] = []
    for slide_id in ids:
        digits = ''.join(ch for ch in slide_id if ch.isdigit())
        if not digits:
            continue
        index = int(digits) - 1
        if 0 <= index < total and index not in indexes:
            indexes.append(index)
    return indexes or list(range(total))


async def collect_review(args: argparse.Namespace) -> Dict[str, Any]:
    set_frame_size(args.frame_width, args.frame_height)
    html_file = Path(args.html).resolve()
    if not html_file.exists():
        fail(f'HTML file not found: {html_file}')
    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    async with async_playwright() as playwright:
        browser = None
        launch_errors = []
        try:
            browser = await playwright.chromium.launch()
        except Exception as exc:
            launch_errors.append(str(exc))
            for candidate in resolve_browser_candidates():
                launch_args = (
                    ['--disable-features=MacAppCodeSignClone']
                    if sys.platform == 'darwin' and Path(candidate).name.startswith('Google Chrome')
                    else []
                )
                try:
                    browser = await playwright.chromium.launch(executable_path=candidate, args=launch_args)
                    break
                except Exception as cand_exc:
                    launch_errors.append(f"{candidate}: {cand_exc}")
        if browser is None:
            fail("无法启动浏览器进行截图: " + " | ".join(launch_errors))
        context = await browser.new_context(
            viewport={'width': 1920, 'height': 1080},
            device_scale_factor=args.device_scale_factor if args.device_scale_factor else 2.0,
        )
        page = await context.new_page()
        try:
            await page.goto(html_file.as_uri(), wait_until='networkidle')
            await page.wait_for_function("() => Boolean(window.redcubeDeckReview)")
            total = await page.evaluate(
                """
                () => typeof window.redcubeDeckReview.totalSlides === 'function'
                  ? window.redcubeDeckReview.totalSlides()
                  : window.redcubeDeckReview.totalSlides
                """
            )
            slide_reviews: List[Dict[str, Any]] = []
            for index in target_slide_indexes(args.slide_ids, int(total or 0)):
                await page.evaluate('(slideIndex) => window.redcubeDeckReview.showSlide(slideIndex)', index)
                await page.wait_for_timeout(120)
                info = await page.evaluate(
                    f"""
                    async () => {{
                      await document.fonts.ready;
                      const base = window.redcubeDeckReview.inspectCurrentSlide();
                      const wrapper = document.querySelector('.slide.visible .slide-content-wrapper');
                      const tolerance = {BLOCK_CONTENT_OVERFLOW_TOLERANCE};
                      const surfaceScrollOverflowTolerance = {SURFACE_SCROLL_OVERFLOW_TOLERANCE};
                      const round = (value) => Math.round((Number(value) || 0) * 100) / 100;
                      const normalizeText = (value) => String(value || '').replace(/\\s+/g, '').trim();
                      const isVisibleElement = (node) => {{
                        if (!(node instanceof Element)) return false;
                        const style = window.getComputedStyle(node);
                        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) === 0) {{
                          return false;
                        }}
                        const rect = node.getBoundingClientRect();
                        return rect.width > 0 && rect.height > 0;
                      }};
                      const rectRelativeToBounds = (rect, bounds) => {{
                        const left = rect.left - bounds.left;
                        const top = rect.top - bounds.top;
                        const width = rect.width;
                        const height = rect.height;
                        return {{
                          left: round(left),
                          top: round(top),
                          width: round(width),
                          height: round(height),
                          right: round(left + width),
                          bottom: round(top + height),
                        }};
                      }};
                      const hasDecorativeSurface = (node) => {{
                        if (!(node instanceof Element)) return false;
                        const rect = node.getBoundingClientRect();
                        if (rect.width < 12 || rect.height < 12) return false;
                        const style = window.getComputedStyle(node);
                        const backgroundColor = style.backgroundColor || '';
                        const hasBackground = !['rgba(0, 0, 0, 0)', 'transparent'].includes(backgroundColor);
                        const hasBorder = ['Top', 'Right', 'Bottom', 'Left']
                          .some((side) => Number.parseFloat(style[`border${{side}}Width`] || '0') > 0);
                        const hasShadow = style.boxShadow && style.boxShadow !== 'none';
                        const hasRadius = Number.parseFloat(style.borderTopLeftRadius || '0') > 0;
                        return hasBackground || hasBorder || hasShadow || hasRadius;
                      }};
                      const isSurfaceTextTarget = (node) => {{
                        if (!(node instanceof Element) || !isVisibleElement(node)) return false;
                        if (!normalizeText(node.textContent || '')) return false;
                        return hasDecorativeSurface(node);
                      }};
                      const collectAuditTargets = (blockNode) => {{
                        if (!(blockNode instanceof Element) || !isVisibleElement(blockNode)) return [];
                        const targets = [];
                        if (isSurfaceTextTarget(blockNode)) {{
                          targets.push(blockNode);
                        }}
                        for (const node of Array.from(blockNode.querySelectorAll('*'))) {{
                          if (isSurfaceTextTarget(node)) {{
                            targets.push(node);
                          }}
                        }}
                        return targets;
                      }};
                      const buildRelativeRectFromNodes = (nodes) => {{
                        const rects = nodes
                          .map((node) => {{
                            if (!(node instanceof Element) || !isVisibleElement(node)) return null;
                            return rectRelativeToBounds(node.getBoundingClientRect(), bounds);
                          }})
                          .filter(Boolean);
                        if (rects.length === 0) return null;
                        const left = Math.min(...rects.map((rect) => rect.left));
                        const top = Math.min(...rects.map((rect) => rect.top));
                        const right = Math.max(...rects.map((rect) => rect.right));
                        const bottom = Math.max(...rects.map((rect) => rect.bottom));
                        return {{
                          left: round(left),
                          top: round(top),
                          right: round(right),
                          bottom: round(bottom),
                          width: round(right - left),
                          height: round(bottom - top),
                        }};
                      }};
                      const overflowSidesForRects = (innerRect, outerRect) => {{
                        if (!innerRect || !outerRect) return [];
                        const overflowSides = [];
                        if (innerRect.left < outerRect.left - tolerance) overflowSides.push('left');
                        if (innerRect.top < outerRect.top - tolerance) overflowSides.push('top');
                        if (innerRect.right > outerRect.right + tolerance) overflowSides.push('right');
                        if (innerRect.bottom > outerRect.bottom + tolerance) overflowSides.push('bottom');
                        return Array.from(new Set(overflowSides));
                      }};
                      if (!(wrapper instanceof Element)) {{
                        return {{
                          ...base,
                          blockContentAudit: {{ failures: [] }},
                        }};
                      }}
                      const bounds = wrapper.getBoundingClientRect();
                      const qaBlocks = Array.from(wrapper.querySelectorAll('[data-qa-block]'))
                        .filter((node) => isVisibleElement(node));
                      const leafBlocks = qaBlocks
                        .filter((node) => !node.querySelector('[data-qa-block]'))
                        .filter((node) => isVisibleElement(node));
                      const parentGroups = qaBlocks.filter((node) => {{
                        if (!node.querySelector('[data-qa-block]')) return false;
                        const style = window.getComputedStyle(node);
                        const hasExplicitFrame = ['Top', 'Right', 'Bottom', 'Left']
                          .some((side) => Number.parseFloat(style[`border${{side}}Width`] || '0') > 0);
                        return hasExplicitFrame && hasDecorativeSurface(node);
                      }});
                      const collectSurfaceTargetFailures = (blockId, targets) => {{
                        const failures = [];
                        const surfacedTargets = targets
                          .filter((node) => node instanceof Element && isVisibleElement(node))
                          .map((node, index) => ({{
                            node,
                            id: `${{blockId}}:surface-${{index + 1}}`,
                            tag: node.tagName.toLowerCase(),
                            rect: rectRelativeToBounds(node.getBoundingClientRect(), bounds),
                          }}))
                          .filter((item) => item.rect.width > 0 && item.rect.height > 0);
                        for (const target of surfacedTargets) {{
                          const scrollOverflowX = (target.node.scrollWidth || 0) > (target.node.clientWidth || 0) + surfaceScrollOverflowTolerance;
                          const scrollOverflowY = (target.node.scrollHeight || 0) > (target.node.clientHeight || 0) + surfaceScrollOverflowTolerance;
                          if (scrollOverflowX || scrollOverflowY) {{
                            failures.push({{
                              block_id: blockId,
                              target_id: target.id,
                              target_tag: target.tag,
                              overflow_sides: [
                                ...(scrollOverflowX ? ['right'] : []),
                                ...(scrollOverflowY ? ['bottom'] : []),
                              ],
                              scroll_overflow_x: scrollOverflowX,
                              scroll_overflow_y: scrollOverflowY,
                              scroll_overflow_x_px: round((target.node.scrollWidth || 0) - (target.node.clientWidth || 0)),
                              scroll_overflow_y_px: round((target.node.scrollHeight || 0) - (target.node.clientHeight || 0)),
                              block_rect: target.rect,
                              overflow_reason: 'surface_text_scroll_overflow',
                            }});
                          }}
                        }}
                        const horizontalOverlap = (left, right) => Math.max(0, Math.min(left.rect.right, right.rect.right) - Math.max(left.rect.left, right.rect.left));
                        const verticalOverlap = (left, right) => Math.max(0, Math.min(left.rect.bottom, right.rect.bottom) - Math.max(left.rect.top, right.rect.top));
                        for (let index = 0; index < surfacedTargets.length; index += 1) {{
                          const current = surfacedTargets[index];
                          for (const other of surfacedTargets.slice(index + 1)) {{
                            if (current.node.contains(other.node) || other.node.contains(current.node)) continue;
                            const xOverlap = horizontalOverlap(current, other);
                            const yOverlap = verticalOverlap(current, other);
                            if (xOverlap > tolerance && yOverlap > tolerance) {{
                              failures.push({{
                                block_id: blockId,
                                target_id: current.id,
                                adjacent_target_id: other.id,
                                target_tag: current.tag,
                                overflow_sides: [],
                                scroll_overflow_x: false,
                                scroll_overflow_y: false,
                                block_rect: current.rect,
                                adjacent_block_rect: other.rect,
                                overflow_reason: 'surface_text_targets_overlap',
                                overlap_width: round(xOverlap),
                                overlap_height: round(yOverlap),
                              }});
                              continue;
                            }}
                          }}
                        }}
                        return failures;
                      }};
                      const collectTextOverflowFailures = (blockId, targets) => {{
                        const failures = [];
                        for (const target of targets.filter((node) => node instanceof Element && isVisibleElement(node))) {{
                          const targetRect = target.getBoundingClientRect();
                          const targetRelative = rectRelativeToBounds(targetRect, bounds);
                          const textRects = [];
                          const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT, {{
                            acceptNode(textNode) {{
                              if (!(textNode instanceof Text)) return NodeFilter.FILTER_REJECT;
                              if (!textNode.parentElement || !target.contains(textNode.parentElement)) return NodeFilter.FILTER_REJECT;
                              if (!isVisibleElement(textNode.parentElement)) return NodeFilter.FILTER_REJECT;
                              if (!normalizeText(textNode.textContent || '')) return NodeFilter.FILTER_REJECT;
                              return NodeFilter.FILTER_ACCEPT;
                            }},
                          }});
                          while (walker.nextNode()) {{
                            const textNode = walker.currentNode;
                            const range = document.createRange();
                            range.selectNodeContents(textNode);
                            for (const rect of Array.from(range.getClientRects())) {{
                              if (rect.width <= 0 || rect.height <= 0) continue;
                              textRects.push(rectRelativeToBounds(rect, bounds));
                            }}
                          }}
                          if (textRects.length === 0) continue;
                          const overflowSides = [];
                          if (textRects.some((rect) => rect.left < targetRelative.left - tolerance)) overflowSides.push('left');
                          if (textRects.some((rect) => rect.top < targetRelative.top - tolerance)) overflowSides.push('top');
                          if (textRects.some((rect) => rect.right > targetRelative.right + tolerance)) overflowSides.push('right');
                          if (textRects.some((rect) => rect.bottom > targetRelative.bottom + tolerance)) overflowSides.push('bottom');
                          if (overflowSides.length === 0) continue;
                          failures.push({{
                            block_id: blockId,
                            target_tag: target.tagName.toLowerCase(),
                            overflow_sides: Array.from(new Set(overflowSides)),
                            scroll_overflow_x: (target.scrollWidth || 0) > (target.clientWidth || 0) + 1,
                            scroll_overflow_y: (target.scrollHeight || 0) > (target.clientHeight || 0) + 1,
                            block_rect: targetRelative,
                            overflow_reason: 'block_text_overflow',
                            text_rect_count: textRects.length,
                            max_text_right: round(Math.max(...textRects.map((rect) => rect.right))),
                            max_text_bottom: round(Math.max(...textRects.map((rect) => rect.bottom))),
                          }});
                        }}
                        return failures;
                      }};
                      const collectLocalGroupAuditTargets = (groupNode) => collectAuditTargets(groupNode)
                        .filter((target) => target === groupNode || target.closest('[data-qa-block]') === groupNode);
                      const leafFailures = leafBlocks.flatMap((node, index) => {{
                        const blockId = node.getAttribute('data-qa-block') || `block-${{index + 1}}`;
                        const auditTargets = collectAuditTargets(node);
                        return [
                          ...collectTextOverflowFailures(blockId, auditTargets),
                          ...collectSurfaceTargetFailures(blockId, auditTargets),
                        ];
                      }});
                      const groupFailures = parentGroups.flatMap((node, index) => {{
                        const groupId = node.getAttribute('data-qa-block') || `group-${{index + 1}}`;
                        const groupRect = rectRelativeToBounds(node.getBoundingClientRect(), bounds);
                        const descendantBlocks = Array.from(node.querySelectorAll('[data-qa-block]'))
                          .filter((child) => child !== node && isVisibleElement(child));
                        const contentRect = buildRelativeRectFromNodes(descendantBlocks);
                        const overflowSides = overflowSidesForRects(contentRect, groupRect);
                        const failures = [];
                        if (overflowSides.length > 0) {{
                          failures.push({{
                            block_id: groupId,
                            target_tag: node.tagName.toLowerCase(),
                            overflow_sides: overflowSides,
                            scroll_overflow_x: false,
                            scroll_overflow_y: false,
                            block_rect: groupRect,
                            content_rect: contentRect,
                            overflow_reason: 'parent_group_frame_overflow',
                            child_block_count: descendantBlocks.length,
                          }});
                        }}
                        const localTargets = collectLocalGroupAuditTargets(node);
                        failures.push(...collectTextOverflowFailures(groupId, localTargets));
                        failures.push(...collectSurfaceTargetFailures(groupId, localTargets));
                        return failures;
                      }});
                      const imageFailures = Array.from(wrapper.querySelectorAll('img[src], img[srcset]'))
                        .filter((img) => isVisibleElement(img) && img.complete && img.naturalWidth === 0)
                        .map((img) => ({{ source: img.currentSrc || img.getAttribute('src') }}));
                      const fontFamily = (name) => name.trim().replace(/^['"]|['"]$/g, '').toLowerCase();
                      const usedFontFamilies = new Set([wrapper, ...wrapper.querySelectorAll('*')]
                        .filter((node) => isVisibleElement(node) && Array.from(node.childNodes)
                          .some((child) => child.nodeType === Node.TEXT_NODE && normalizeText(child.textContent)))
                        .flatMap((node) => getComputedStyle(node).fontFamily.split(',').map(fontFamily)));
                      const fontFailures = Array.from(document.fonts)
                        .filter((font) => font.status === 'error' && usedFontFamilies.has(fontFamily(font.family)))
                        .map((font) => ({{ family: font.family }}));
                      return {{
                        ...base,
                        blockContentAudit: {{ failures: [...leafFailures, ...groupFailures] }},
                        imageFailures,
                        fontFailures,
                      }};
                    }}
                    """
                )
                screenshot_file = output_dir / f'slide-{index + 1:02d}.png'
                await page.locator('.slide.visible .slide-content-wrapper').screenshot(path=str(screenshot_file))
                review = review_slide(info)
                review['screenshot_file'] = str(screenshot_file)
                slide_reviews.append(review)
        finally:
            await context.close()
            await browser.close()

    screenshot_dimensions = {
        'width': int(round(float(args.frame_width) * float(args.device_scale_factor))),
        'height': int(round(float(args.frame_height) * float(args.device_scale_factor))),
    }
    checks = summarize_checks(slide_reviews)
    baseline_summary = None
    if args.baseline_review:
        try:
            baseline_summary = compute_baseline_check(slide_reviews, Path(args.baseline_review).resolve())
        except ValueError as exc:
            fail(str(exc))

    result = {
        'status': 'pass' if all(checks.values()) else 'block',
        'checks': checks,
        'slide_reviews': slide_reviews,
        'metrics': {
            'slide_count': len(slide_reviews),
            'average_density': round(statistics.mean(review['metrics']['occupied_ratio'] for review in slide_reviews), 4) if slide_reviews else 0.0,
        },
        'device_scale_factor': float(args.device_scale_factor),
        'screenshot_dimensions': screenshot_dimensions,
    }
    if baseline_summary is not None:
        result['baseline'] = baseline_summary

    if args.review_markdown:
        review_markdown = Path(args.review_markdown).resolve()
        review_markdown.parent.mkdir(parents=True, exist_ok=True)
        review_markdown.write_text(build_markdown(result), encoding='utf-8')
        result['review_markdown'] = str(review_markdown)

    return result


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description='Review ppt_deck HTML by taking slide screenshots and computing layout checks.')
    parser.add_argument('--html', required=True)
    parser.add_argument('--output-dir', required=True)
    parser.add_argument('--review-markdown')
    parser.add_argument('--baseline-review')
    parser.add_argument('--max-primary-points', type=int, default=5)
    parser.add_argument('--frame-width', type=float, default=1152)
    parser.add_argument('--frame-height', type=float, default=648)
    parser.add_argument('--device-scale-factor', type=float, default=DEFAULT_DEVICE_SCALE_FACTOR)
    parser.add_argument('--slide-ids', default='')
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    result = asyncio.run(collect_review(args))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
