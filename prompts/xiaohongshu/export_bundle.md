# xiaohongshu / export_bundle

交付 bundle 是正式 `package_and_handoff` stage，输出**直接兼容 `rednote-steward` 入队校验的标准制品包**（不再重复造小红书本地发布轮子）：

## 标准制品契约（`rednote-steward` Handoff）

- 调用 `./bin/rca-rednote-bundle`（或 MCP 工具 `rednote_export_post_bundle` / `agent/tools/rednote-post-bundle.mjs`）在 `publish/`（或指定的 `bundle_dir`）下一次性落盘：
  1. **`post.json`**（`schemaVersion: 1`, `platform: "xiaohongshu"`）：
     - `account`（目标账号别名）、`kind`（`publish` / `edit`）
     - `title`（`<= 20` Unicode 字符）、`body`（`<= 1000` Unicode 字符，正文内散落的 `#话题` 自动提纯进 `topics` 数组以消除 plain-hashtag 告警）
     - `topics`（`<= 10` 个不带 `#` 与逗号的话题名）
     - `images`（`1..18` 张经魔数与 SHA-256 回读校验的 3:4 PNG/JPEG/WebP 卡片文件名）
     - `seriesId`、`episode`、`contentType` 与 `mediaLineage: "media-lineage.json"`
  2. **`media-lineage.json`**（`schemaVersion: 1`）：完整记录源 HTML / 源页面到最终上传图片字节的 SHA-256 派生溯源链，100% 满足 `rednote-steward` `inspectLineage` 校验。
  3. **`slideforge-handoff-receipt.json`**：记录与 `rednote-steward` `contentFingerprint` 逐字节一致的内容指纹与推荐移交命令 `xhs-ops prepare <publish_dir>`。
- series 模式额外落盘发布节奏、目录索引、交付总览与 `README.md`。
- 默认仅生成可校验的制品包与移交回执，不擅自修改外部平台状态；仅在用户显式要求入队（`--enqueue` / `enqueue: true`）时调用本机 `rednote-steward`（`xhs-ops prepare <publish_dir> --json`）进入待审发布队列。
