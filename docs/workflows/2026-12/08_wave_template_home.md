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
- 外部首页配置（`/api/home_page_content`、URL/HTML/Markdown/iframe 覆盖）由 Default/Classic 前端处理，Wave 未接入，因此不受影响。
- 缺失 `web/wave/dist` 时，`ThemeAssets.WaveIndexPage` 为空，路由回退 Default 首页，不会 panic。

## 验证

- `go build ./...`；`go test ./common/ ./router/ ./controller/ ./model/ -run 'Theme|theme|WebRouter|FrontendOption|RetiredFrontend'`。
- `bun run typecheck`、`bunx oxlint -c .oxlintrc.json wave`、`bun run build:wave`。
- 本地启动后端后切换 `theme.frontend` 为 `wave`，检查首页、刷新保持、切回 Default/Classic。
- 1440×1000 与 390×844 明暗截图，与 `ms_capture` 对照。

## 已知未完成

- Wave 未实现模型广场、详情、登录、控制台；`ThemeAwarePath` 仍沿用 Default 控制台路径。
- 首页与参考站的文案、图片、模型数据均为本站内容或真实接口数据，未搬运参考站素材。
