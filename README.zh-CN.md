<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/opl-slideforge-logo-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/opl-slideforge-logo.webp" />
    <img src="assets/branding/opl-slideforge-logo.webp" alt="OPL SlideForge 标志" width="132" decoding="async" />
  </picture>
</p>

<p align="center"><a href="./README.md">English</a> | <strong>中文</strong></p>

<h1 align="center">OPL SlideForge</h1>

OPL SlideForge 帮专家、教师和创作团队把讲稿、笔记和参考材料做成可以交付的幻灯片、学术答辩报告、小红书笔记或海报。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/redcube-ai-overview-v3-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/redcube-ai-overview-v3.webp" />
    <img src="assets/branding/redcube-ai-overview-v3.webp" alt="OPL SlideForge：从原始材料到视觉交付" width="100%" decoding="async" loading="lazy" />
  </picture>
</p>

## 从一份材料走到可用成品

交代受众、用途和交付格式后，OPL SlideForge 把材料组织成页面，针对成品选择合适的表达方式。你可以先看大纲、比较几个视觉方向，或带着已有的版式和画面继续。确认后，它推进页面制作和导出。

审稿和回修在同一个项目里进行。你给出的意见对应到具体页面，后续可以看到改过哪一版、还有哪些问题。交付时，成品、审阅结果和原始资料可以对上。你决定内容是否准确、表达是否适合受众，以及采用哪一版。

## 从你要交付的成品开始

> “把这份讲义做成一套给住院医讲课的幻灯片。先给我看大纲和三张样页，确认后做整套，最后给我 PPTX 和 PDF。”

> “沿用上次的画法把这篇科普稿做成一组小红书笔记。把需要我补充的图和修改过的页面标出来。”

## 原位可视化微调与标准制品交接

- **内嵌幻灯片可视化微调 MCP App（`ui://rca/slide-editor.html`）**：在 OPL Studio 内直接打开零依赖 HTML 幻灯片与卡片微调器（`apps/slide-editor/slide-editor.html`，亦支持浏览器离线单文件打开），原位点击改字、替换本地高分图片、配合 `officecli` 做成品版式回读，并在剥离全部编辑器注入属性后写回工作区。
- **`rednote-steward` 标准 `post.json` 制品交接**：小红书交付阶段由 `./bin/rca-rednote-bundle` 直接输出含 `post.json` 与 `media-lineage.json` 溯源链的标准制品包，与 `rednote-steward`（`xhs-ops prepare`）内容指纹逐字节对齐并无缝衔接发布队列。

## 开始使用

在 OPL 软件中心安装 **OPL SlideForge**。打开一个项目，给出已有材料、目标受众和交付格式。可以先从可审阅的大纲或样页开始。[使用入口](docs/product/human_quickstart.md) · [当前状态](docs/status.md)

[整页图 PPT 路线](docs/delivery/image-first-ppt-production-route.md) · [导出与审阅证据](docs/delivery/image-deck-export.md) · [文档索引](docs/README.md) · [架构](docs/architecture.md)
