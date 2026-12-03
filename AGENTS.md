# RedCube AI

视觉交付领域智能体（`opl.package.v2`，`identity.id=rca`），面向图像优先与原生可编辑 PPT 的设计、生成、版式评审与导出交付。

## 核心边界与验证
- **单一真源**：包身份与宿主贡献由 `opl-package.json` 声明，阶段编排由 `agent/stages/manifest.json` 声明，主入口为 `agent/primary_skill/SKILL.md`。
- **本地编辑自由**：用户对导出的幻灯片、配图或草稿所做的手工微调属于合法输入，不设阻断性哈希锁。
- **验证入口**：日常修改运行 `bash scripts/verify.sh smoke`（CI 运行 `bash scripts/verify.sh ci`）。
