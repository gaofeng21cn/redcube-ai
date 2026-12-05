#!/usr/bin/env python3
"""Deterministic OOXML (.pptx) Physical Bounding-Box & Layout Geometry Auditor for RedCube AI.

Inspects any `.pptx` archive directly via Python's built-in `zipfile` + `xml.etree.ElementTree`
(zero external binary dependencies) to catch the top 4 AI slide layout defects BEFORE VLM review:
1. Element-to-element bounding-box overlap (intersection area / IoU between text boxes & shapes)
2. Out-of-bounds slide edge clipping or margin violation
3. Font size below legibility floor (< 10pt)
4. Text-box character overflow (estimated text area exceeding container box capacity)
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

EMU_PER_PT = 12700.0
NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
}


def _emu_to_pt(val: str | int | None, default: float = 0.0) -> float:
    if val is None:
        return default
    return float(val) / EMU_PER_PT


def _rect_intersection_area(a: dict[str, float], b: dict[str, float]) -> float:
    x_left = max(a["x"], b["x"])
    y_top = max(a["y"], b["y"])
    x_right = min(a["x"] + a["w"], b["x"] + b["w"])
    y_bottom = min(a["y"] + a["h"], b["y"] + b["h"])
    if x_right <= x_left or y_bottom <= y_top:
        return 0.0
    return (x_right - x_left) * (y_bottom - y_top)


def _effective_char_units(text: str) -> float:
    units = 0.0
    for ch in text:
        if "\u4e00" <= ch <= "\u9fff" or "\u3000" <= ch <= "\u303f" or "\uff00" <= ch <= "\uffef":
            units += 1.0
        elif not ch.isspace():
            units += 0.55
        else:
            units += 0.25
    return units


def audit_pptx_geometry(
    pptx_path: Path,
    *,
    min_font_pt: float = 10.0,
    edge_margin_pt: float = 12.0,
    overlap_ratio_threshold: float = 0.08,
) -> dict[str, Any]:
    slide_w_pt = 960.0
    slide_h_pt = 540.0
    issues: list[dict[str, Any]] = []
    slide_summaries: list[dict[str, Any]] = []

    with zipfile.ZipFile(pptx_path, "r") as zf:
        if "ppt/presentation.xml" in zf.namelist():
            pres_root = ET.fromstring(zf.read("ppt/presentation.xml"))
            sld_sz = pres_root.find("p:sldSz", NS)
            if sld_sz is not None:
                slide_w_pt = _emu_to_pt(sld_sz.attrib.get("cx"), 960.0)
                slide_h_pt = _emu_to_pt(sld_sz.attrib.get("cy"), 540.0)

        slide_files = sorted(
            [n for n in zf.namelist() if re.match(r"^ppt/slides/slide\d+\.xml$", n)],
            key=lambda s: int(re.search(r"slide(\d+)\.xml$", s).group(1)),  # type: ignore[union-attr]
        )

        for slide_idx, sname in enumerate(slide_files, 1):
            sroot = ET.fromstring(zf.read(sname))
            sp_tree = sroot.find(".//p:cSld/p:spTree", NS)
            if sp_tree is None:
                continue

            def _iter_leaf_shapes(
                container: ET.Element,
                tx: float = 0.0,
                ty: float = 0.0,
                sx: float = 1.0,
                sy: float = 1.0,
            ):
                for child in list(container):
                    t_local = child.tag.split("}")[-1]
                    if t_local == "grpSp":
                        g_xfrm = child.find("p:grpSpPr/a:xfrm", NS)
                        if g_xfrm is not None:
                            g_off = g_xfrm.find("a:off", NS)
                            g_ext = g_xfrm.find("a:ext", NS)
                            c_off = g_xfrm.find("a:chOff", NS)
                            c_ext = g_xfrm.find("a:chExt", NS)
                            if None not in (g_off, g_ext, c_off, c_ext):
                                gx = tx + _emu_to_pt(g_off.attrib.get("x")) * sx
                                gy = ty + _emu_to_pt(g_off.attrib.get("y")) * sy
                                gw = _emu_to_pt(g_ext.attrib.get("cx")) * sx
                                gh = _emu_to_pt(g_ext.attrib.get("cy")) * sy
                                cx0 = _emu_to_pt(c_off.attrib.get("x"))
                                cy0 = _emu_to_pt(c_off.attrib.get("y"))
                                cw = _emu_to_pt(c_ext.attrib.get("cx"))
                                ch_ = _emu_to_pt(c_ext.attrib.get("cy"))
                                nsx = (gw / cw) if cw > 0 else sx
                                nsy = (gh / ch_) if ch_ > 0 else sy
                                ntx = gx - cx0 * nsx
                                nty = gy - cy0 * nsy
                                yield from _iter_leaf_shapes(child, ntx, nty, nsx, nsy)
                                continue
                        yield from _iter_leaf_shapes(child, tx, ty, sx, sy)
                    elif t_local in {"sp", "pic", "graphicFrame"}:
                        yield child, t_local, tx, ty, sx, sy

            boxes: list[dict[str, Any]] = []
            for sp, tag_local, tx, ty, sx, sy in _iter_leaf_shapes(sp_tree):
                nv = sp.find(".//p:cNvPr", NS)
                el_id = nv.attrib.get("id", "?") if nv is not None else "?"
                el_name = nv.attrib.get("name", tag_local) if nv is not None else tag_local

                xfrm = (
                    sp.find("p:spPr/a:xfrm", NS)
                    or sp.find("p:xfrm", NS)
                    or sp.find(".//a:xfrm", NS)
                )
                if xfrm is None:
                    continue
                off = xfrm.find("a:off", NS)
                ext = xfrm.find("a:ext", NS)
                if off is None or ext is None:
                    continue
                x = tx + _emu_to_pt(off.attrib.get("x")) * sx
                y = ty + _emu_to_pt(off.attrib.get("y")) * sy
                w = _emu_to_pt(ext.attrib.get("cx")) * sx
                h = _emu_to_pt(ext.attrib.get("cy")) * sy
                if w <= 1.0 or h <= 1.0:
                    continue

                # Skip full-bleed background shapes covering >= 85% of the slide
                is_background = (w * h) >= 0.85 * (slide_w_pt * slide_h_pt)

                texts = [t.text for t in sp.findall(".//a:t", NS) if t.text]
                full_text = "".join(texts).strip()
                font_sizes_pt: list[float] = []
                for rpr in sp.findall(".//a:rPr", NS) + sp.findall(".//a:defRPr", NS):
                    if "sz" in rpr.attrib:
                        try:
                            font_sizes_pt.append(float(rpr.attrib["sz"]) / 100.0)
                        except ValueError:
                            pass

                min_sz = min(font_sizes_pt) if font_sizes_pt else None
                if min_sz is not None and full_text and min_sz < min_font_pt:
                    issues.append(
                        {
                            "slide": slide_idx,
                            "element_id": el_id,
                            "element_name": el_name,
                            "severity": "warning",
                            "code": "font_below_legibility_floor",
                            "detail": f"Font size {min_sz:.1f}pt < {min_font_pt:.1f}pt floor",
                        }
                    )

                if not is_background:
                    if x < -1.0 or y < -1.0 or (x + w) > (slide_w_pt + 1.0) or (y + h) > (slide_h_pt + 1.0):
                        issues.append(
                            {
                                "slide": slide_idx,
                                "element_id": el_id,
                                "element_name": el_name,
                                "severity": "error",
                                "code": "element_exceeds_slide_canvas",
                                "bbox_pt": {"x": round(x, 1), "y": round(y, 1), "w": round(w, 1), "h": round(h, 1)},
                                "detail": f"Element extends outside {slide_w_pt:.0f}x{slide_h_pt:.0f}pt canvas",
                            }
                        )
                    elif full_text and (
                        x < edge_margin_pt
                        or y < edge_margin_pt
                        or (x + w) > (slide_w_pt - edge_margin_pt)
                        or (y + h) > (slide_h_pt - edge_margin_pt)
                    ):
                        issues.append(
                            {
                                "slide": slide_idx,
                                "element_id": el_id,
                                "element_name": el_name,
                                "severity": "warning",
                                "code": "text_violates_safe_margin",
                                "detail": f"Text box encroaches within {edge_margin_pt:.0f}pt edge margin",
                            }
                        )

                if full_text and w > 10 and h > 10:
                    default_font = min(font_sizes_pt) if font_sizes_pt else 14.0
                    est_req_h = 0.0
                    paragraphs = sp.findall(".//a:p", NS)
                    for para in paragraphs:
                        p_text = "".join(t.text for t in para.findall(".//a:t", NS) if t.text).strip()
                        p_sizes: list[float] = []
                        for rpr in para.findall(".//a:rPr", NS) + para.findall(".//a:defRPr", NS):
                            if "sz" in rpr.attrib:
                                try:
                                    p_sizes.append(float(rpr.attrib["sz"]) / 100.0)
                                except ValueError:
                                    pass
                        p_font = max(p_sizes) if p_sizes else default_font
                        if not p_text:
                            est_req_h += p_font * 0.5
                            continue
                        chars_per_line = max(1.0, (w - 8.0) / p_font)
                        p_lines = max(1.0, _effective_char_units(p_text) / chars_per_line)
                        est_req_h += p_lines * (p_font * 1.32)
                    if est_req_h > h * 1.25 and len(full_text) >= 12:
                        issues.append(
                            {
                                "slide": slide_idx,
                                "element_id": el_id,
                                "element_name": el_name,
                                "severity": "error",
                                "code": "text_box_vertical_overflow_risk",
                                "detail": f"Estimated text height {est_req_h:.1f}pt exceeds box height {h:.1f}pt",
                            }
                        )

                boxes.append(
                    {
                        "id": el_id,
                        "name": el_name,
                        "has_text": bool(full_text),
                        "is_background": is_background,
                        "x": x,
                        "y": y,
                        "w": w,
                        "h": h,
                    }
                )

            # Pairwise text-bearing box overlap detection
            fg_boxes = [b for b in boxes if not b["is_background"] and b["has_text"]]
            for i in range(len(fg_boxes)):
                for j in range(i + 1, len(fg_boxes)):
                    b1, b2 = fg_boxes[i], fg_boxes[j]
                    inter = _rect_intersection_area(b1, b2)
                    if inter <= 0:
                        continue
                    smaller_area = min(b1["w"] * b1["h"], b2["w"] * b2["h"])
                    ratio = inter / smaller_area if smaller_area > 0 else 0.0
                    if ratio >= overlap_ratio_threshold:
                        issues.append(
                            {
                                "slide": slide_idx,
                                "element_pair": [b1["id"], b2["id"]],
                                "severity": "error",
                                "code": "text_box_collision_overlap",
                                "overlap_ratio_of_smaller": round(ratio, 3),
                                "detail": f"Text elements '{b1['name']}' and '{b2['name']}' overlap by {ratio*100:.1f}%",
                            }
                        )

            slide_summaries.append({"slide": slide_idx, "element_count": len(boxes)})

    error_count = sum(1 for x in issues if x["severity"] == "error")
    return {
        "schema": "rca.pptx_layout_geometry_audit.v1",
        "ok": error_count == 0,
        "slide_dimensions_pt": {"width": round(slide_w_pt, 1), "height": round(slide_h_pt, 1)},
        "slide_count": len(slide_summaries),
        "error_count": error_count,
        "warning_count": len(issues) - error_count,
        "issues": issues,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Deterministic PPTX Bounding-Box & Overflow Auditor")
    parser.add_argument("--pptx", required=True, type=Path)
    parser.add_argument("--min-font-pt", type=float, default=10.0)
    parser.add_argument("--margin-pt", type=float, default=12.0)
    args = parser.parse_args(argv)
    rep = audit_pptx_geometry(args.pptx, min_font_pt=args.min_font_pt, edge_margin_pt=args.margin_pt)
    print(json.dumps(rep, indent=2, ensure_ascii=False))
    return 0 if rep["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
