# 供货商申请管理列表：网址列

- 目标：管理列表直接显示网站网址，点击在新标签页打开（事项151）。
- 范围：Default `web/src/features/supplier-applications/admin.tsx`（判定函数 `getSafeSupplierSiteHref` 在同目录 `schema.ts`）、Classic `web/classic/src/components/supplier/SupplierApplicationManagementTable.jsx`（组件内 `getSafeSiteHref`）。不改后端接口、数据库、提交逻辑，也不改公开申请表单的原有校验（`isValidSupplierUrl`、Classic `isValidUrl` 保持原样）。
- 数据：沿用申请 DTO 已有的 `site_url`（后端与 TypeScript 类型均保证为字符串）。
- 独立复审阻断（P2）：原先复用宽松校验，URL 解析器会修复异常输入，但 `href` 直接使用原始字符串，`https:host.example` 等值会被放行，有的在页面 base 下解析成站内路径。修复为展示边界上的严格判定。
- 判定：去除首尾空白后必须以显式 `http://` 或 `https://` 开头；authority 非空且不含 `@`；不含空白、控制字符（含 NUL）和反斜杠；URL 解析后主机非空；用另一个 base 解析 href 的结果必须与直接解析一致。
- 行为：「网址」列紧随「站点」列。合规值渲染为 `target="_blank"`、`rel="noopener noreferrer"` 的链接，带外链图标、单行截断、`title` 为完整地址。空字符串、`https:host.example`、`https:///host.example`、`https://@host.example`、authority 内反斜杠、NUL 控制字符、`javascript:`、`ftp:`、含用户信息等只显示 `-`。站点名详情按钮与对话入口不变。
- 国际化：新增 `Website URL`，Default 与 Classic 全部语言文件均已补齐。
- 验证：Default `vitest run src/features/supplier-applications`；Classic `node scripts/run-compat-tests.mjs src/components/supplier`；`tsgo -b`。两套回归测试挂载真实管理表格，先在旧实现下红（应有 2 个链接，实际 7 个），修复后绿。
- 未覆盖：未在真实浏览器中查看窄屏横向滚动、视觉效果，也未做键盘与屏幕阅读器实测。
