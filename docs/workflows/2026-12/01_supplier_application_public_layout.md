# 供货商申请页接入站点侧栏与公共导航

## 问题与根因

- Default `/supplier-applications` 放在顶层公开路由，页面组件只渲染 `SectionPageLayout`，没有挂载控制台外壳，登录前后都是没有顶栏、侧栏的全屏页面，与相邻控制台页面不一致。
- Classic `/console/supplier-applications` 虽然有 `PageLayout` 外壳，但 `showSider` 只按路径判断。匿名访问会挂载账号侧栏 `SiderBar`，由 `useSidebar` 请求 `/api/user/self`，侧栏另会请求 `/api/extensions`，公开页面因此触发账号级请求；若直接隐藏侧栏，又会失去与其它页面一致的布局。

## 修改范围

- Default `web/src/features/supplier-applications/index.tsx`
  - 已登录（`auth.user` 且 `auth.accessToken`）：使用 `AuthenticatedLayout` + 原 `SectionPageLayout` 标题与卡片，侧栏、顶栏、内容宽度和移动端收起行为与相邻控制台页面一致。
  - 匿名：使用新增的 `SupplierApplicationsGuestLayout`（`guest-layout.tsx`），复用 `SidebarProvider`、`Sidebar`、`SidebarContent`、`NavGroup`、`SidebarRail`、`SidebarInset`，页头由 `Header` + `SystemBrand` + `TopNav` + 语言/主题/登录控件组成。公开导航同时出现在顶栏和侧栏，不会因为自定义右侧内容而丢掉 `TopNav`。
  - 访客导航不只按 `requiresAuth` 过滤：解析目标 URL 后按同源 `pathname` 判断，`/dashboard`、`/console`、`/admin`、`/system-settings`、`/affiliate-management` 等已知账号控制台/管理前缀（按路径段匹配）一律排除；比较值统一转小写，与实际路由不区分大小写的语义一致。`external` 只用于展示（自定义导航的内部链接勾选新标签也会置为 true），不参与权限判断；内部相对路径和同源绝对 URL 走同一套规则，query/hash 不影响判定。自定义导航入口配置会拒绝 `//` 协议相对 URL（`normalizeUrl`），过滤不把 URL 解析能力当作可配置支持。不同源的公开链接保持可用。
  - 顶栏右侧保留语言、主题和登录入口；搜索、通知、个人菜单、配置抽屉不挂载。`LanguageSwitcher` 只会在已登录时回写语言，匿名点击不会请求 `/api/user/self`。
- Classic `web/classic/src/components/layout/headerbar/consoleHeaderBehavior.js`
  - 新增 `isPublicConsolePath(pathname)`，仅匹配 `/console/supplier-applications`（含尾斜杠）。
  - `shouldRenderConsoleSidebar({ isConsoleRoute, isMobile, drawerOpen, hasUser, allowGuest })`：登录用户沿用原规则；匿名仅在 `allowGuest`（公开路由）时显示，桌面常驻、移动端随抽屉展开。
- Classic `web/classic/src/components/layout/PageLayout.jsx`
  - 计算 `isGuestConsoleRoute = !hasUser && isPublicConsolePath(pathname)`；有用户时渲染原 `SiderBar`，访客在公开路由渲染新增的 `GuestSiderBar`。其它控制台路由仍受 `PrivateRoute`/`AdminRoute` 保护，行为不变。
- Classic `web/classic/src/components/layout/GuestSiderBar.jsx`（新增）
  - 复用 Semi `Nav`、`sidebar-container`、分组标题与底部折叠按钮；导航项来自 `useNavigation` 的公开链接，过滤控制台、`requiresAuth` 自定义项、按配置需登录的模型广场，以及 `/console`、`/dashboard`、`/admin`、`/system-settings` 等已知私有前缀。目标先解析为 URL，同源时按小写化的 `pathname` 比较，`isExternal` 只决定展示目标，不作为公开凭据。`isConsolePath`、`isConsoleHomePath`、`isPublicConsolePath` 与实际路由一样不区分大小写；`/console/supplier-applications`（含混合大小写）是公开页，按 `isPublicConsolePath` 例外保留。点击折叠按钮与账号侧栏一样写入 `body.sidebar-collapsed`。
  - 不挂载 `SiderBar`，因此没有 `/api/user/self`、`/api/extensions`、`useUserPermissions` 等账号级请求。
- Classic `web/classic/src/components/layout/headerbar/index.jsx`
  - 页头仍按路径选择控制台样式（`isConsoleRoute || /notification-center`），但移动侧栏开关只在本路由确实会渲染侧栏时出现：`isConsoleRoute && (已登录 || isPublicConsolePath(pathname))`。其它匿名控制台路由仍由 `PrivateRoute` 送往登录页，不会出现打开空抽屉的开关。
- Classic 申请页本身不再需要收束容器宽度：访客侧栏出现后沿用控制台容器宽度，与相邻页面一致。

## 未改动

- 申请表单字段、校验、动态分组、模型标签、草稿保存与恢复、匿名提交前登录引导、登录后不自动提交、成功清理草稿、失败保留、跨账号草稿隔离。
- 个人申请、消息和管理接口的认证与权限；本变更不新增、不修改任何请求。
- 页面文案；没有新增 i18n 键。
- 画布与 PR436 相关代码。

## 验证

- Default：`bunx vitest run src/features/supplier-applications/__tests__/supplier-application-layout.test.tsx`（4/4 通过）。
  - 匿名：真实挂载访客外壳，断言 `[data-sidebar="sidebar"]` 存在、侧栏包含「Supplier Application」「Home」与真实外部文档链接、不含「Console」、`requiresAuth` 项、`/affiliate-management`、`/console/ops`、内部相对路径 + 新标签（`external: true`）、同源绝对 URL 以及混合大小写（`/Affiliate-Management`、`/Console/Token`、同源绝对混合大小写）的私有目标；页头顶栏同样保留公开导航与外部文档，且有语言、主题与登录控件；不请求 `/api/supplier-applications`、`/api/user/self`、`/api/extensions`，不重定向、不 POST。
  - 匿名：点击页头 `sidebar-trigger` 后 `[data-slot="sidebar"]` 的 `data-state` 在 expanded/collapsed 间切换。
  - 匿名移动断点：`matchMedia` 与 `innerWidth` 命中移动端后，页头开关打开 `[data-mobile="true"]` 访客侧栏，并保留公开链接、排除私有自定义目标。
  - 登录：`AuthenticatedLayout` 侧栏、跳转主内容链接、「我的提交」标签存在。
- Default：`bunx vitest run .../supplier-applications.test.tsx .../contracts.test.ts` 30/30 通过，合计 34/34；`bun run typecheck`（`tsgo -b`）无错误；`bunx oxlint` 检查改动文件无告警。
- Classic：`node --test src/components/layout/headerbar/__tests__/console-header-contract.test.mjs` 8/8 通过（含 `isPublicConsolePath` 精确匹配、访客/登录侧栏规则、PageLayout 切换访客侧栏、HeaderBar 移动开关仅在登录或公开路由出现的源码契约、GuestSiderBar 无账号请求的契约）。
- Classic：`node scripts/run-compat-tests.mjs src/components/layout/__tests__/supplier-public-layout.compat.test.jsx` 4/4 通过（真实挂载 `PageLayout` 匿名访问供货商申请页，断言访客侧栏可见、公开自定义入口与外部文档保留、`/console` 私有菜单、内部新标签内部链接、同源绝对 URL、混合大小写私有目标与未标记 `requireAuth` 的私有目标隐藏、未请求 `/api/user/self` 与 `/api/extensions`；移动断点下页头开关展开侧栏；`/Console/Supplier-Applications` 混合大小写公开路径仍渲染访客侧栏且开关可用；其它匿名控制台路由不显示空开关并仍跳转登录页）。
- Classic：`node scripts/run-compat-tests.mjs src/components/supplier/__tests__/supplier-application-draft.compat.test.jsx` 18/18 通过（草稿与提交路径未受外框改动影响）。
- 改动文件执行 `prettier --write` / `--check`，`git diff --check` 无空白错误。

## 已知限制

- 按任务要求未启动浏览器、Docker、WSL 或独立验收站，未做真实视觉验收和窄屏实机截图；桌面/移动端表现依据真实组件挂载测试与既有布局类判断。
- `src/components/layout/headerbar/__tests__/pricing-template-header.test.mjs` 在基线版本即因 `../../../../helpers/customNav` 缺少扩展名而无法用 `node --test` 解析（文件实为 `customNav.jsx`），与本变更无关，未修改。
- 访客侧栏与账号侧栏共用折叠状态与视觉，但访客侧栏的导航项来自顶栏公开配置，不包含账号侧栏的用户自定义模块设置（访客没有该数据）。
- 本轮已把最新 `origin/custom-main`（含 PR436 合并 `f1301af31`）合入候选，未改动画布代码。
