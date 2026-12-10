# RCA Domain Tool Affordances

Owner: `redcube-ai`
Purpose: `domain_tool_affordance_catalog`
State: `advisory_current_contract`
Machine boundary: This file declares available domain tool affordances for RCA stage attempts. It is not a workflow script, executor sequence, review verdict, export verdict, owner receipt, or visual truth source.

## Boundary

RCA stage attempts may use tools to read source context, inspect visual workspaces, render or screenshot artifacts, and produce refs-only evidence. Tool use stays inside the permission, credential, write-scope, side-effect, and forbidden-authority boundaries declared by `agent/stages/manifest.json`, `agent/stages/manifest.json`, the `opl-generated:family_stage_control_plane` projection, and `agent/stages/manifest.json`.

Tool affordances are advisory capabilities, not workflow control. They may expose ways to inspect, render, compare, and repair, but they do not prescribe executor order, choose the visual route, score candidates, or replace AI-first communication / visual direction judgment.

## Affordances

- `source_context_and_visual_brief_reading`: Read source readiness, audience constraints, brand cues, and deliverable requirements for grounded visual work.
- `visual_direction_and_candidate_generation_support`: Generate and compare visual direction candidates while preserving artifact lineage.
- `codex_builtin_image_generation`: Use the installed `imagegen` skill and an actually injected `image_gen.imagegen` / `image_gen__imagegen` callable; this route does not depend on `OPENAI_API_KEY`, and skill presence alone does not prove tool availability.
- `framework_gpt_image_2_fallback`: When the built-in callable is unavailable before output, call `agent/tools/generate-image.mjs` with an approved image request on stdin. The helper uses `opl-framework/domain-task-runtime#runDomainImageGeneration`; Framework owns connection resolution and bounded generation/edit transport. RCA keeps visual and artifact authority. Unknown outcomes return a typed blocker and require reconciliation before another request.
- `native_ppt_render_screenshot_and_export_helpers`: Render, screenshot, and package deliverables when the stage and owner boundary permit artifact operations.
- `visual_review_repair_and_artifact_lineage_support`: Support review, targeted repair, export checks, and no-regression evidence without converting tool output into RCA verdicts.
- `ppt_review_evidence_measurements`: Use catalog helper `ppt_review_evidence` to decode real page images, bind exact hashes and reference roles, and summarize supplied first-attempt observations, attempts/time/known cost. See `docs/delivery/image-deck-export.md`. It returns measurements, not semantic or visual verdicts; it cannot turn placeholder assets into quality evidence.
- `embedded_slide_visual_editor_mcp_app`: Registered MCP server `rca-slide-editor` (`./bin/rca-slide-editor-mcp`) serves `ui://rca/slide-editor.html` (`apps/slide-editor/slide-editor.html`) inside OPL Studio for zero-dependency visual copy/image fine-tuning, workspace HTML read/writeback, and `officecli` structural inspection while preserving direct user edit freedom.
- `rednote_steward_post_bundle_handoff`: `./bin/rca-rednote-bundle` (`agent/tools/rednote-post-bundle.mjs`) materializes standard `rednote-steward` `post.json` + `media-lineage.json` packages with byte-matched content fingerprints and optional `xhs-ops prepare` queue handoff.

## Forbidden Authority

- Tools do not declare visual-ready, review-ready, export-ready, handoff-ready, App release ready, or production ready.
- Tools do not write visual truth, review/export verdicts or artifact bodies without RCA authority. Knowledge writes require the corresponding source-owner acceptance and Framework version checks; tool completion never supplies semantic acceptance.
- Tools do not prescribe executor order, candidate strategy, stage goal, or required parallelism.
- Tools and visual memory refs do not become visual route scorers, winning-layout generators, review-pass gates, export gates, artifact-ready signals, or owner receipts.
