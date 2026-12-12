<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/opl-slideforge-logo-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/opl-slideforge-logo.webp" />
    <img src="assets/branding/opl-slideforge-logo.webp" alt="OPL SlideForge logo" width="132" decoding="async" />
  </picture>
</p>

<p align="center"><strong>English</strong> | <a href="./README.zh-CN.md">中文</a></p>

<h1 align="center">OPL SlideForge</h1>

OPL SlideForge helps experts, teachers, and creative teams turn lecture notes, drafts, and references into slide decks, academic defense talks, Xiaohongshu posts, or posters they can deliver.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/redcube-ai-overview-v3-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/redcube-ai-overview-v3.webp" />
    <img src="assets/branding/redcube-ai-overview-v3.webp" alt="OPL SlideForge: from source material to visual delivery" width="100%" decoding="async" loading="lazy" />
  </picture>
</p>

## Take source material through to delivery

Tell OPL SlideForge your audience, purpose, and delivery format. It organizes the material into pages and chooses an approach suited to the result you need. Start by reviewing an outline, comparing visual directions, or building on a layout and artwork you already have. Once you approve the direction, it continues with production and export.

Review and revision stay in the same project. Feedback is tied to specific pages, so you can see which version addressed it and what remains. At delivery, you can trace the exported files back to their source material and review. You decide what is accurate, what works for the audience, and which version to use.

## Start with what you need to deliver

> “Turn these lecture notes into a deck for medical residents. Show me the outline and three sample slides first. After I approve them, finish the deck and give me a PPTX and a PDF.”

> “Use the style we chose last time to turn this explainer into a set of Xiaohongshu posts. Flag the images you need from me and the pages that changed.”

## Fine-tune in place and hand off cleanly

- **Embedded Slide Visual Fine-Tuner (`ui://rca/slide-editor.html`)**: Open any HTML presentation or card set inside OPL Studio's embedded MCP App (`apps/slide-editor/slide-editor.html`)—or directly in a browser—to edit copy inline, swap local images without leaving editor script residue, inspect exported `.pptx` structure via `officecli`, and write clean HTML back to your workspace.
- **Standard `rednote-steward` Package Handoff (`post.json`)**: For Xiaohongshu deliverables, `./bin/rca-rednote-bundle` packages verified 3:4 cards, normalized copy, extracted topics, and `media-lineage.json` provenance into a standard `post.json` bundle ready for `rednote-steward` (`xhs-ops prepare`).

## Get started

Install **OPL SlideForge** from the OPL Software Center. Open a project and share the material you have, the audience, and your delivery format. Start with a reviewable outline or sample pages. [Usage guide](docs/product/human_quickstart.md) · [Current status](docs/status.md)

[Image-first PPT route](docs/delivery/image-first-ppt-production-route.md) · [Export and review evidence](docs/delivery/image-deck-export.md) · [Documentation](docs/README.md) · [Architecture](docs/architecture.md)
