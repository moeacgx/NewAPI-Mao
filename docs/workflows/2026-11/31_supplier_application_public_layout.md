# 供货商申请页接入站点侧栏与公共导航

## 问题与根因

- Default `/supplier-applications` 放在顶层公开路由，页面组件只渲染 `SectionPageLayout`，没有挂载 `AuthenticatedLayout`，因此登录前后都是没有顶栏、侧栏的全屏页面，与相邻控制台页面不一致。
- Classic `/console/supplier-applications` 虽然有 `PageLayout` 外壳，但 `showSider` 只按路径判断。匿名访问时也会挂载 `SiderBar`，由 `useSidebar` 请求 `/api/user/self`，侧栏另会请求 `/api/extensions`，公开页面因此触发账号级请求，并显示一套不属于匿名访客的侧栏。

## 修改范围

- Default `web/src/features/supplier-applications/index.tsx`
  - 已登录（`auth.user` 且 `auth.accessToken`）：外层改用 `AuthenticatedLayout`，内容仍是原来的 `SectionPageLayout` 标题与卡片，侧栏、顶栏、内容宽度和移动端收起行为与相邻控制台页面一致。
  - 匿名：外层使用 `PublicLayout`，显示站点公共顶栏导航（含「供货商申请」入口、语言、主题和登录按钮），内容为页面标题加同一张卡片，列宽收束在 `max-w-3xl`。
  - 两种外壳共用同一份面板内容；「我的提交」标签只在登录后渲染，匿名只挂载申请表单。
- Classic `web/classic/src/components/layout/headerbar/consoleHeaderBehavior.js`
  - 新增 `shouldRenderConsoleSidebar({ isConsoleRoute, isMobile, drawerOpen, hasUser })`，把原有“桌面常驻、移动端抽屉展开”的规则与登录态合并。
- Classic `web/classic/src/components/layout/PageLayout.jsx`
  - `showSider` 改用该函数并传入 `Boolean(userState?.user)`；其它控制台路由都受 `PrivateRoute`/`AdminRoute` 保护，登录态必然存在，行为不变。
- Classic `web/classic/src/components/layout/headerbar/index.jsx`
  - `isConsoleShellRoute` 追加登录态：匿名访问公开控制台路由时回落到站点公共页头，不显示控制台侧栏按钮；`MobileMenuButton` 与 `HeaderLogo` 使用同一判断，避免出现打开后没有任何侧栏的空按钮。
- Classic `web/classic/src/pages/SupplierApplication/index.jsx` 与 `web/classic/src/index.css`
  - 未登录时容器加 `is-public`（`max-width: 960px` 居中），表单不再铺满整屏；登录后保持原控制台容器宽度。

## 未改动

- 申请表单字段、校验、动态分组、模型标签、草稿保存与恢复、匿名提交前登录引导、登录后不自动提交、成功清理草稿、失败保留、跨账号草稿隔离。
- 个人申请、消息和管理接口的认证与权限；本变更不新增、不修改任何请求。
- 页面文案；没有新增 i18n 键。

## 验证

- Default：`bunx vitest run src/features/supplier-applications/__tests__/supplier-application-layout.test.tsx`（2/2 通过，覆盖匿名公共顶栏、无侧栏、不重定向、不请求 `/api/supplier-applications` 与 `/api/user/self`；登录后 `[data-sidebar="sidebar"]`、跳转主内容链接与「我的提交」标签存在）。
- Default：`bun run typecheck`（`tsgo -b` 无错误）；`bunx oxlint -c .oxlintrc.json` 检查改动文件无告警。
- Classic：`node --test src/components/layout/headerbar/__tests__/console-header-contract.test.mjs`（7/7 通过，含匿名不挂载侧栏、PageLayout/HeaderBar 共用登录态判断的契约）。
- Classic：`node scripts/run-compat-tests.mjs src/components/supplier/__tests__/supplier-application-draft.compat.test.jsx`（18/18 通过，草稿与提交路径未受外框改动影响）。
- 改动文件执行 `prettier --write` / `--check`，`git diff --check` 无空白错误。

## 已知限制

- 按任务要求未启动浏览器、Docker、WSL 或独立验收站，未做真实视觉验收和窄屏实机截图；桌面/移动端表现依据组件结构与既有布局类判断。
- `src/components/layout/headerbar/__tests__/pricing-template-header.test.mjs` 在基线版本即因 `../../../../helpers/customNav` 缺少扩展名而无法用 `node --test` 解析（文件实为 `customNav.jsx`），与本变更无关，未修改。
- Classic 匿名容器宽度只在 CSS 层收束，未做浏览器像素测量。
