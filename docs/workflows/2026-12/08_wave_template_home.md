# Wave 第三套前端模板：注册与首页重建

## 目标

在现有 `theme.frontend` 模板选择机制中注册第三套模板 `wave`，并重建首页；不实现模型广场、详情页、登录页与控制台。

## 变更范围

- 后端：`setting/system_setting/theme.go`、`common/constants.go`、`common/embed-file-system.go`、`router/web-router.go`、`main.go`、`controller/option.go`。
- 前端：新增 `web/wave/`（Rsbuild + React 19 + Tailwind v4），`@` 别名指向 `web/src` 以复用计费与系统配置模块。
- 翻译：`web/src/i18n/locales/en.json`、`zh.json` 新增 Wave 首页文案键；Wave 打包 en/zh，其余语言回退英文。
- 构建：`web/package.json` 新增 `dev:wave`、`build:wave`、`typecheck:wave`；`typecheck` 同时检查两套 TS 工程；CI、Dockerfile、Dockerfile.dev、release.yml、electron-build.yml 增加 Wave 构建或占位。

## 契约与兼容

- 已保存 `default` / `classic` 的站点继续使用原模板，首页与导航行为不变；非法主题值仍被拒绝并回退 `default`。
- 外部首页配置（`/api/home_page_content`、URL/HTML/Markdown/iframe 覆盖）在 Wave 中同样生效，清空后回滚内置首页。
- 缺失 `web/wave/dist` 时，`ThemeAssets.WaveIndexPage` 为空，路由回退 Default 首页，不会 panic。

## 验证

- `go build ./...`；`go test ./common/ ./router/ ./controller/ ./model/ -run 'Theme|theme|WebRouter|FrontendOption|RetiredFrontend'`。
- `bun run typecheck`、`bunx oxlint -c .oxlintrc.json wave`、`bun run build:wave`。
- 本地启动后端后切换 `theme.frontend` 为 `wave`，检查首页、刷新保持、切回 Default/Classic。
- 1440×1000 与 390×844 明暗截图，与 `ms_capture` 对照。

## 审查阻断项修复（第二轮）

1. 主题设置表单：Default `system-info-section.tsx` 的 zod 枚举、默认值归一化与下拉选项加入 `wave`；Classic `OtherSetting.jsx` 用 `Select` 取代单向“切换到新版前端”按钮，选项与后端 `NormalizeFrontendTheme` 一致；保存后刷新进入所选模板。
2. 价格口径：Wave 复用 `formatPrice`、`formatRequestPriceDisplay`、`getDynamicPricingSummary`、`getBillingCompositeFactor`，并把 `/api/pricing` 的 `group_ratio` 附着到模型；覆盖标准/充值价、分组倍率、动态/阶梯/固定变体、缓存读写与特殊表达式；缺失价格显示空态。
3. 占位 404：删除 Wave 中指向 `/sign-in`、`/console`、`/pricing` 与法律页的入口；导航仅保留锚点与 `/`；`ThemeAwarePath` 对 Wave 返回 `/`。
4. HomePageContent：Wave 读取 `/api/home_page_content`，URL/HTML/Markdown 覆盖内置首页，清空后回滚；缓存键与 Default 隔离。
5. 构建链路：`Makefile` 新增 `build-wave-web` 并纳入 `build-all-web`、`dev-wave`；新增“Wave 选中但产物缺失回退 Default”的 Go 测试，同时修复 `prepareSiteIndexPage(nil)` 生成空 meta 页导致未回退的问题。

另：修复 `zh.json` 中 301 个误置在根对象的翻译键，Wave 中文与 fr 英文回退已验证无空白。

## 已知未完成

- Wave 未实现模型广场、详情、登录、控制台；`ThemeAwarePath` 仍沿用 Default 控制台路径。
- 首页与参考站的文案、图片、模型数据均为本站内容或真实接口数据，未搬运参考站素材。

## 视觉复刻（第三轮）

按 `ms_capture` 参考站逐区重做展示层，功能逻辑（定价、主题切换、自定义首页内容）未改：

- 公告条：金色渐变、可关闭并记住状态，关闭后头部贴顶。
- Hero：全幅深色遮罩、`clamp(2.75rem, 4.4vw, 3.96rem)` 标题、金色与描边双按钮、右侧缩略图栏与暂停/播放。
- 厂商栏、创作工作台分栏、四类模态卡片、模型卡片（角标/折扣/价格块）、Bento 中心产品区、横向画廊、单面板能力区、全幅 CTA。
- 页脚改为五列（Learn more / Legal / Resources / Featured model APIs / Model categories），底部法律行与社交图标；法律文档改为页内弹层读取 `/api/user-agreement`、`/api/privacy-policy`，避免路由 404。
- 修复 FAQ 选择器 `wave-faq-layout` 与样式失配、移动端头部操作区 45px 横向溢出。
- 素材：`web/wave/src/assets/*.svg` 为自绘占位图，不含参考站图片。

验证：`bun run typecheck:wave`、`bunx oxlint wave/src`、`bun run build:wave`；1440×1000 与 390×844 明暗四图重截，控制台无报错，移动端页面宽度 390px 无横向滚动。
