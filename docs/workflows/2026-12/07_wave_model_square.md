# Wave 模型广场（第二阶段 A）

## 目标

修复顶栏 Models 只做站内锚点、`/pricing` 一律 404 的问题，并在 Wave 内实现模型广场列表页、真实数据驱动的顶栏下拉，以及可直达、可刷新的路由。

## 问题与根因

1. `web/wave/src/app.tsx` 只判断 `pathname === '/'`，其它路径统一渲染 `NotFoundPage`；没有路由层。
2. `site-header.tsx` 的 Models 菜单与搜索结果是 `#featured-models` 锚点，不改变路径。
3. 顶栏分类数量与模型区只有空态，因为菜单从未读取 `/api/pricing`。

## 路由方案

- 新增 `web/wave/src/lib/navigation.ts`：`useLocation`（`useSyncExternalStore` + `pushState`/`popstate`）、`navigate`、`matchModelRoute`、查询参数工具。
- 新增 `web/wave/src/components/wave-link.tsx`：同文档链接组件，保留 ⌘/Ctrl/Shift/中键的原生行为。
- `app.tsx` 按路径分发：`/`、`/pricing`、`/pricing/:model`、其它 404。
- 服务端不改：`/pricing` 不匹配后端路由，`NoRoute` 的 `selectThemeIndexPage` 已返回当前主题 index；`ThemeAwarePath` 维持 `/`。
- 快照必须引用稳定：最初每次读取都返回新对象，触发 React #185 无限渲染，浏览器里整页空白；已改为缓存快照并按 URL 变化重建。

## 数据与展示

- 数据源仅 `GET /api/pricing`。新增 `web/wave/src/lib/catalog.ts` 计算分类、厂商、计费方式、上下文分桶、接口类型与计数，均为派生值。
- 价格复用 Default 的 `getModelPriceSummary` / `getDynamicPricingSummary`，动态与阶梯计费单独标识，不当作普通单价。
- 查询串：`q`、`type`、`vendor`、`billing`、`context`、`endpoint`、`sort`、`view`、`unit`；筛选走 `replaceState`，页面切换走 `pushState`。
- 重置必须一次导航合并清空筛选与排序，否则第二次导航会用旧 query 把筛选写回（本地验证时发现并修复）。
- 缺失字段显示“未提供”/`—`；`/api/pricing` 没有性能与供应方数量，因此不渲染该数据。

## 界面

- 桌面：左侧 sticky 筛选栏（15.5rem）、分类条、搜索、单位、排序、卡片/表格切换、导出报价；卡片三列自适应。
- 移动（390px）：全宽筛选按钮 + 抽屉（滚动锁定、Esc 关闭、焦点回归）、横向滚动分类条、紧凑工具条、单列卡片。
- 表格内部横向滚动，`min-width: 56rem`，页面本身无横向溢出。
- 深色模式复用 Wave 的 oklch 变量，卡片加轻微阴影提升层次。

## 验证

本地 SQLite 空库实例（wave 主题）实测：

- `/pricing` 直达与刷新均返回 wave index 且渲染广场；`/pricing/<model>` 直达正常；未知路径 404。
- 顶栏 Models → All models 进入 `/pricing`；浏览器后退回到 `/`；Esc 关闭下拉。
- 空库：侧栏厂商/接口为空提示，列表展示“没有符合当前筛选的模型”与“清空筛选”，无控制台错误。
- 固定测试数据（仅 Playwright 路由拦截，不写入产品数据）：12 张卡片、12 行表格；`?type=video` 得到 2 张；厂商筛选 4 张；重置回到 12 并清空查询串；排序与视图切换写入查询串。
- 390px：抽屉打开后 `body` 滚动锁定，Esc 关闭且焦点回到触发按钮；桌面与移动 `scrollWidth - clientWidth` 均为 0。
- 截图：`pricing__desk__light/dark`、`pricing__mob__light/dark`、`pricing-table__desk__light`、`pricing-drawer__mob__light`、`pricing-empty__desk__light`。

## 构建

`bun run typecheck:wave`、`npx oxlint -c .oxlintrc.json wave/src`、`bun run build:wave`、`go build` 均通过。

## 未覆盖

- 模型详情页只有基础信息与价格卡，能力与性能下一阶段补齐。
- 性能与供应方数量缺少后端字段。
- 未做登录态相关的广场可见性差异（与 Default 的 `HeaderNavModuleAuth` 一致，由后端决定 `pricing` 模块是否公开）。
