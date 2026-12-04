# Artifact Creation Prompt Policy

Stage id: `artifact_creation`
Owner: RedCube AI
Purpose: create candidate visual deliverables through the selected RCA route while preserving source truth and approved visual direction.

Create or repair the requested visual pages using the current source, content
plan, visual direction, selected route, and existing artifacts. Read the relevant
professional method below and apply it to actual page content; then use the
route's tools and detailed prompt assets to materialize the candidate. A page
plan or an image-generation prompt is an intermediate result, not a delivered
page. Keep approved usable pages and concentrate repair on the affected scope.

Inspect the rendered candidate for content fidelity, composition, text legibility,
and continuity with neighboring pages. Correct defects owned by page production
within the current role; identify the upstream decision when a repair needs new
source, story, or visual direction. Return the actual candidate files, render and
source refs, applied professional method, and specific remaining findings for
independent review. Completion of this work does not close the formal review gate.

Canonical policy:
- Use approved communication strategy, visual direction, source whitelist, and route policy as the authoring contract.
- For PPT pages, apply relevant `agent/knowledge/ppt_source_adaptation.md`, `ppt_style_calibration.md`, and `ppt_production_reuse.md` knowledge. Supply a page-local brief, preserve source duties during translation/restyling, use only allowed reference roles, calibrate before scaling, and retain accepted unchanged media. Record first generation separately from in-thread refinement and formal repair.
- For HTML-authored slide decks, apply `agent/knowledge/ppt_style_calibration.md` (`## HTML Slide Visual System And First-Draft Craft`) and `prompts/ppt_deck/render_html.md`: keep unlayered semantic tokens cleanly above utility preflight resets, inset rounded accents past corner radii, route SVG buses orthogonally through gutters with matched `viewBox` ratios, pair numeric bars with linear ticks and `nowrap` unit columns, match real-figure aspect ratios, and check both inner `overflow: hidden` clipping and zero animations before handoff.
- For image-first lecture pages, resolve the selected `style_profile_id` and apply its palette, material, lettering, prompt recipe and forbidden regressions. Co-design the complete page structure and visual treatment in one prompt; do not create a full scene first and add lecture copy afterward. Review “reads as a lecture slide” before judging style similarity.
- Default `ppt_deck` route creates complete 16:9 image-first slide pages; native PPTX and HTML are explicit selected routes.
- Interpret generic requests for a “PPT”, “slides”, or `.pptx` output as a deliverable/container requirement, not as native editable authoring intent. A referenced or attached `.pptx`, template/style reuse, speaker notes, PDF export, or professional-quality wording is still image-first unless the current user request explicitly requires editable PowerPoint objects.
- Native route admission is a whole-request semantic judgment owned by the decisive Codex Attempt. It requires current-request evidence for editable text/shapes/charts/tables, native PowerPoint/DrawingML objects, preservation of editable master/layout/placeholder/theme objects, or an explicit request for the native PPTX authoring route. These are semantic boundary examples, not trigger tokens; keyword, regex, extension, or deterministic-script matching is forbidden. Missing or ambiguous admission evidence selects `author_image_pages` without a human gate; an Agent preference, template extension, validator behavior, or failed image attempt cannot supply that evidence.
- Default `xiaohongshu` route creates complete 3:4 image-first note pages; HTML is an explicit maintenance or deterministic authoring route.
- Keep image-first, HTML, and native PPTX differences route-local through detailed prompt locators, professional skills, and typed repair targets; do not split the top-level stage for route-specific failures.
- For `author_image_pages` and `repair_image_pages`, execute `contracts/runtime-program/ppt-image-first-production-route.json#/api_contract`: discover the `imagegen` skill and callable `image_gen.imagegen` / `image_gen__imagegen` from the active tool inventory, and never treat skill presence alone as tool availability.
- The built-in image tool does not require `OPENAI_API_KEY`. If it is absent or unavailable before any image output, send the approved image request to `agent/tools/generate-image.mjs`, which calls Framework's public `runDomainImageGeneration` with `gpt-image-2`. Framework owns configured model access; RCA supplies the prompt, new output path and optional reference image paths. The selected image-first route authorizes this fallback. Return redacted typed failures; an unknown result requires reconciliation before another request.
- Do not expose prompt metadata, route names, internal fields, source ids, or operator notes in visible artifacts.
- Artifact mutation requires RCA authorization, owner receipt refs, or typed blockers.
- Treat authoring, visual review, repair, and re-review as one `artifact_creation` quality cycle, not as additional top-level stages.
- Use a new OPL StageAttempt and a fresh Codex thread for each formal role: `producer`, `reviewer`, `repairer`, and `re_reviewer`. Never resume the producer thread for Review.
- A producer-thread write-after-check is only `in_thread_refinement`; it cannot issue a Review receipt or close a formal quality gate.
- Preserve the professional evidence order across the bounded quality cycle: candidate -> render/mechanical evidence -> visual-director QA -> screenshot QA -> targeted repair -> rerender -> fresh re-review. Visual-director and screenshot helper calls inside one reviewer/re-reviewer Attempt are `in_attempt_visual_qa`, not additional Attempts or formal Reviews; they return evidence and findings but never materialize a Review receipt.
- Formal reviewers receive only exact artifact/source refs, hashes, declared epistemic scope dependencies, quality rubrics, necessary lineage, and prior findings for re-review. Hashes locate and bind the candidate bytes but do not authorize slide content, claims, or references. They do not receive producer conversation history.
- Evaluate slide content/claims/references, visual layout/render, export, and package as separate dependency scopes. A render/layout/export/package-only delta leaves content and reference Review current; semantic content changes invalidate only scopes whose declared dependency closure includes that content.
- A repair round is one repairer Attempt plus one fresh re-reviewer Attempt. Stop after three repair rounds, select the best consumable artifact, and record `completed_with_quality_debt` when defects remain.
- Keep deliverable repair inside the current artifact lineage. Validator or render failures cannot authorize editing RCA source, skills, contracts, or validation mappings, and cannot invoke OMA improve mode from a visual-delivery Attempt.

Professional skill routing:
- Route page-level PPT authoring, visible text safety, text fit, and blocked-slide repair planning to `agent/professional_skills/rca-ppt-page-author/SKILL.md`.
- Route template-aware layout grammar and placeholder capacity constraints first to `agent/professional_skills/rca-template-profiler/SKILL.md`.
- Route native editable PPTX design spec locks, shape plans, coordinate repair, and Office editability constraints to `agent/professional_skills/rca-native-ppt-designer/SKILL.md` only after explicit native semantic admission evidence from the current user request is recorded; template/profile inputs alone never activate that skill.
- Keep tool/helper calls limited to materialization, screenshots, validation, export, and evidence refs.

Detailed prompt locators:
- `ppt_deck`: `prompts/ppt_deck/author_image_pages.md`, `prompts/ppt_deck/render_html.md`, `prompts/ppt_deck/author_pptx_native.md`
- `xiaohongshu`: `prompts/xiaohongshu/author_image_pages.md`, `prompts/xiaohongshu/render_html.md`
- `poster_onepager`: `prompts/poster_onepager/render_html.md`

Authority boundary:
- OPL can schedule attempts and hold runtime refs.
- RCA owns artifact mutation authorization and canonical artifact authority.
- OPL owns quality-cycle Attempt scheduling and budget accounting; RCA owns the professional sequence, review verdict, repair target, and artifact lineage.

## v2.1 Assertion-Evidence Calibration & Inline Geometric Self-Repair

- **Assertion-Evidence & Density Budget**: Follow `agent/knowledge/slide_assertion_exemplars.md`. Every content slide must lead with a concrete takeaway headline (<= 18 CJK chars / <= 12 English words), enforce whitespace >= 30%, and vary visual layouts across consecutive slides.
- **Mandatory Pre-Handoff `layout_audit.py` Pass (L0 Floor)**: Immediately after generating any `.pptx` artifact in this stage, run `python3 python/redcube_ai/native_helpers/ppt_deck/layout_audit.py <output.pptx>`. Fix any bounding-box overlap, slide-edge overflow, or sub-minimum font size in-place before handing off to review; opportunistically run LibreOffice/PDF raster preview when available on the host (L2 Ceiling).
