# 第三套前端模板：Wave

Wave 是与 Default（`web/src`）、Classic（`web/classic`）并列的第三套可选前端模板。当前提供首页、模型广场（`/pricing`）与模型详情占位页（`/pricing/:model`）；登录页与控制台尚未实现。

## 模板注册

主题值统一由 `theme.frontend` 选项驱动，取值新增 `wave`：

- `setting/system_setting/theme.go`：`FrontendThemeWave = "wave"`；`NormalizeFrontendTheme` 接受 `default`、`classic`、`wave`，其它值回退 `default`。
- `common/constants.go`：`SetTheme` 接受 `wave`；`GetTheme` 返回当前值。`ThemeAwarePath` 对 Wave 沿用 Default 的回跳映射，因为 Wave 尚无独立控制台路由。
- `controller/option.go`：`theme.frontend` 校验复用 `NormalizeFrontendTheme`，错误信息列出三个可选值。
- `common/embed-file-system.go`：`NewThemeAwareFS(default, classic, waveFS...)` 按当前主题选择构建产物；`waveFS` 为空时回退 Default，保持旧调用方行为。
- `router/web-router.go`：`ThemeAssets` 增加 `WaveBuildFS` / `WaveIndexPage`；`selectThemeIndexPage` 选择首页；入口资源回退可在三套主题的指纹文件名之间映射。
- `main.go`：嵌入 `web/wave/dist` 与 `web/wave/dist/index.html`。

## 构建

Wave 复用 `web` 的 `package.json` 与 `node_modules`，源码与配置在 `web/wave`：

```bash
cd web
bun run dev:wave     # 开发服务器，端口 5174，/api 代理到 :3000
bun run build:wave   # 产物输出到 web/wave/dist
bun run typecheck    # 含 Default 与 Wave 两套 TS 工程
```

`web/wave/rsbuild.config.ts` 将 `@` 指向 `../src`，使 Wave 可以复用 Default 的计费与系统配置模块（`@/features/pricing/lib/price`、`@/stores/system-config-store`），Wave 自身代码使用相对路径或 `@wave`。

CI、Dockerfile、`release.yml`、`electron-build.yml` 均需为 Wave 产出构建产物或占位 `index.html`；缺少 `web/wave/dist/index.html` 时 `go:embed` 会直接编译失败。

## 首页数据

- 模型卡片读取 `GET /api/pricing`，并把站点级 `group_ratio` 附着到每个模型，与 Default 的 `usePricingData` 一致；价格使用 Default 同一套 `formatPrice` / `formatRequestPriceDisplay` / `getDynamicPricingSummary` / `getBillingCompositeFactor`。
- 价格覆盖：标准价与充值价（`price` / `usd_exchange_rate` 不同时并列展示）、分组倍率（`getDisplayGroupRatio`）、动态/阶梯表达式（`billing_mode=tiered_expr`，含特殊表达式原样展示）、固定价与分辨率/质量变体区间、缓存读（`cache_ratio`）与缓存写（`create_cache_ratio`）。`quota_type` 缺失或无可用价格时不渲染价格，不编造。
- `PricingModel.context_length`、`vendor_name` 等可选字段仅在接口返回时展示；接口不提供的字段留空。
- 请求失败显示错误态与重试按钮；无数据展示空态。

## 外部首页内容

- `GET /api/home_page_content` 返回的非空配置优先于 Wave 内置首页：URL 使用 sandbox iframe，HTML 通过 `RichContent` 的隔离渲染，Markdown 通过 `RichContent` 渲染；清空该配置后恢复 Wave 内置首页，可回滚。
- 内容缓存键为 `wave_home_page_content`，与 Default 的 `home_page_content` 隔离，避免两套模板互相覆盖。
- iframe 继承主题与语言（`postMessage`），sandbox 与 Default 保持一致。

## 路由

- Wave 自带 `web/wave/src/lib/navigation.ts`：基于 `history.pushState` / `popstate` 的最小路由器，`useLocation` 通过 `useSyncExternalStore` 读取缓存快照（快照必须按引用稳定，否则触发 React #185 无限渲染）。`web/wave/src/components/wave-link.tsx` 是保留修饰键行为的同文档链接组件。
- 路由表：`/` 首页、`/pricing` 广场、`/pricing/:model` 详情占位、其它路径 404。筛选、排序、视图与单位写入查询串（`q`、`type`、`vendor`、`billing`、`context`、`endpoint`、`sort`、`view`、`unit`），刷新与直接访问均可恢复；筛选变更使用 `replaceState`，页面切换使用 `pushState`。
- 服务端不需要新增路由：`/pricing` 与 `/pricing/*` 不匹配任何后端路由，由 `router/web-router.go` 的 `NoRoute` 调用 `selectThemeIndexPage` 返回当前主题的 `index.html`。`ThemeAwarePath` 维持返回 `/`。

## 模型广场（`/pricing`）

- 数据全部来自 `GET /api/pricing`：`data[]` 模型、`vendors[]`、`group_ratio`。分类、厂商、计费方式、上下文分桶、接口类型与所有计数都由该响应计算（`web/wave/src/lib/catalog.ts`），不写死模型名、价格或数量。
- 分类按 `supported_endpoint_types` 推导模态，单模型归入一个分类（text / image / video / audio / vector / rerank / other），计数为零的分类不显示。
- 计费方式沿用本站语义：`billing_mode=tiered_expr` 或存在 `billing_expr` 为动态定价；`quota_type=1` 按秒或按次；其余为按 Token。价格复用 Default 的 `getModelPriceSummary`，随 `/1M` 与 `/1K` 单位切换。
- 筛选侧栏（厂商搜索、计费方式、上下文、接口类型）与顶部工具条（分类、搜索、单位、排序、卡片/表格、导出报价）可组合；重置会一次性清空筛选与排序。移动端使用抽屉，支持滚动锁定、Esc 关闭与焦点回归。
- 报价导出为当前筛选结果的 CSV（浏览器端生成，BOM + UTF-8）。
- 状态：加载骨架、空结果、请求失败可重试。未提供的字段显示“未提供”或 `—`；`/api/pricing` 不含性能数据与供应方数量，因此表格“性能”列固定为“未提供”，“供应方”显示 `—`，不补假数据。

## 导航能力边界

- Header 的 Models 下拉、Pricing 入口与移动菜单均进入 `/pricing`，分类项带 `?type=` 筛选；首页分类卡与页脚入口同样指向广场。
- Wave 仍没有登录、控制台与法律页，因此 Header/Footer 不渲染会 404 的入口。
- `ThemeAwarePath` 对 `wave` 直接返回 `/`，支付与绑定回跳落到真实存在的首页，不指向未实现路由。

## 视觉与可访问性

- 设计 token 定义在 `web/wave/src/styles/wave.css`：`--wave-radius: .625rem` 派生 6/8/12/24/26/32 圆角，断点沿用 767/900/950/1100/1250 向下与 360/1280 向上；配色复用 Dashboard 的 oklch 变量。
- 首页分区：公告条与叠加 Header、`wave-hero`、`wave-workspace`、`wave-models`、`wave-benefits`、`wave-gallery`、`wave-selection`、`wave-faq`、`wave-cta`、`wave-footer`。
- Hero 自动轮播尊重 `prefers-reduced-motion`，可暂停；图片与装饰全部使用 CSS 生成的抽象场景，不引用参考站素材。
- 不使用 `alert` / `confirm` / `prompt`。

## 已知限制

- 模型详情页（`/pricing/:model`）目前只有名称、厂商、描述、模态、上下文、计费方式、接口类型与价格卡；能力矩阵、性能与供应商明细在下一阶段补齐。
- 广场的“性能”列与“供应方”数量没有数据来源，显示“未提供”/`—`，需要后端提供字段后才能展示。
- 登录与控制台路由尚未实现；未登录访问控制台入口不存在。
- 只打包 `en` 与 `zhCN` 两套翻译；其它浏览器语言回退英文。
- `ThemeAwarePath` 对 Wave 返回 `/`，支付与绑定回跳落到首页而非控制台；控制台路由补齐后需改为对应的 Wave 路径。
- 参考站截图对比只覆盖布局、间距、层级与断点；字体、图片和文案为本站自有内容。
