# 第三套前端模板：Wave

Wave 是与 Default（`web/src`）、Classic（`web/classic`）并列的第三套可选前端模板。第一阶段只提供首页，模型广场、模型详情、登录页与控制台尚未实现。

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

- 模型卡片读取 `GET /api/pricing`，价格使用 Default 同一套 `formatPrice` / `formatRequestPriceDisplay`；币种与 `quota_per_unit` 通过 `GET /api/status` 注入 `useSystemConfigStore`。
- `PricingModel.context_length`、`vendor_name` 等可选字段仅在接口返回时展示；接口不提供的字段留空，不编造。
- 请求失败显示错误态与重试按钮；无数据展示空态。

## 视觉与可访问性

- 设计 token 定义在 `web/wave/src/styles/wave.css`：`--wave-radius: .625rem` 派生 6/8/12/24/26/32 圆角，断点沿用 767/900/950/1100/1250 向下与 360/1280 向上；配色复用 Dashboard 的 oklch 变量。
- 首页分区：公告条与叠加 Header、`wave-hero`、`wave-workspace`、`wave-models`、`wave-benefits`、`wave-gallery`、`wave-selection`、`wave-faq`、`wave-cta`、`wave-footer`。
- Hero 自动轮播尊重 `prefers-reduced-motion`，可暂停；图片与装饰全部使用 CSS 生成的抽象场景，不引用参考站素材。
- 不使用 `alert` / `confirm` / `prompt`。

## 已知限制（第一阶段）

- Wave 不实现模型广场、模型详情、登录、控制台等路由；访问时显示“暂未提供该页面”的提示并返回首页。
- 只打包 `en` 与 `zhCN` 两套翻译；其它浏览器语言回退英文。
- `ThemeAwarePath` 对 Wave 仍指向 Default 的控制台路径，支付回跳在 Wave 下不可用，需在控制台阶段补齐。
- 参考站截图对比只覆盖布局、间距、层级与断点；字体、图片和文案为本站自有内容。
