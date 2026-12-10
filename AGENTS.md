# OPL SlideForge (RedCube AI)

视觉交付领域智能体（`opl.package.v2`，`identity.id=rca`，`v0.3.19`），面向图像优先与原生可编辑 PPT 的设计、生成、内嵌 HTML 幻灯片可视化微调、版式评审与标准制品导出交付。

## 核心边界与架构闭环
- **单一真源**：包身份、内嵌 MCP App（`rca.slide-editor` / `ui://rca/slide-editor.html`）与宿主贡献由 `opl-package.json` 声明，阶段编排由 `agent/stages/manifest.json` 声明，主入口为 `agent/primary_skill/SKILL.md`。
- **内嵌幻灯片微调 MCP App**：零依赖单文件可视化微调器 `apps/slide-editor/slide-editor.html` 由 `./bin/rca-slide-editor-mcp`（`agent/tools/slide-editor-mcp.mjs`）托管，支持在 OPL Studio 内直接点击改字、替换本地图片、调用 `officecli` 核验 Office 结构并将纯净 HTML 写回工作区；同时支持浏览器离线独立打开。
- **小红书标准制品交接（`rednote-steward`）**：小红书交付侧通过 `./bin/rca-rednote-bundle`（`agent/tools/rednote-post-bundle.mjs`）直接输出标准 `post.json` + `media-lineage.json` 制品包，按需交由 `rednote-steward`（`xhs-ops prepare`）入队待审，不再重复维护独立发布队列。
- **本地编辑自由**：用户对导出的幻灯片、配图或草稿所做的手工微调属于合法输入，不设阻断性哈希锁。
- **验证入口**：日常修改运行 `bash scripts/verify.sh smoke`（CI 运行 `bash scripts/verify.sh ci`）。
