# Default 模型调用分析 404 修复

## 问题与根因

Default 管理员的「模型调用分析」页面打开后提示 `Request failed with status code 404`，顶部统计卡片显示 `--`，消耗分布和模型调用图表没有数据；性能健康区域正常显示，因为它请求的 `/api/perf-metrics/summary` 返回 200。

Default `web/src/features/dashboard/api.ts` 的 `getUserQuotaDates()` 在管理员模式下调用 `/api/data`，但后端只注册了 `GET /api/data/`。完整路由树启动后，`/api/data` 没有自动重定向到带尾斜杠路径，而是落入 NoRoute 返回：

- `GET /api/data` → 404 `Invalid URL (GET /api/data)`
- `GET /api/data/` → 401（无登录凭证，说明路由存在并进入鉴权）

本地用完整 `SetRouter` 可复现同一 404；仅用 `SetApiRouter` 时 `/api/data` 会 301，说明问题来自完整路由树中根路径与共享前缀路由（`/api/data/` 与 `/api/database/*`）的组合。Classic 仪表盘使用带尾斜杠的 `/api/data/` 与 `/api/data/self/`，不受影响。

## 范围与方案

- Default `web/src/features/dashboard/api.ts`：管理员配额数据路径改为 `/api/data/`，普通用户继续使用 `/api/data/self`。
- 后端 `router/api-router.go`：在 `dataRoute` 同时注册 `GET /api/data` 和 `GET /api/data/`，两者都使用现有 `middleware.AdminAuth()` 和 `controller.GetAllQuotaDates`。无尾斜杠路径作为旧版页面和外部调用方的兼容入口。
- 新增 Default 前端 API 契约测试 `web/src/features/dashboard/__tests__/api.test.ts`。
- 新增后端路由回归测试 `router/api_router_data_test.go`，确认无尾斜杠、有尾斜杠及个人路径已注册，且无凭证访问均返回 401。
- 不修改鉴权、查询参数、响应结构、计费、数据库或 Classic 模板；不新增配置或迁移。

## 验证结果

- 生产只读预检：本机回环节点 `GET /api/data` 为 404 `Invalid URL (GET /api/data)`，`GET /api/data/` 为 401；`GET /api/perf-metrics/summary` 为 200。
- 修复后完整路由本地探针：`GET /api/data`、`GET /api/data/`、`GET /api/data/self` 均进入鉴权返回 401，不再 404。
- 后端定向测试 `go test ./router -run TestSetApiRouterRegistersDataRootWithAndWithoutTrailingSlash$ -v -count=1 -timeout 60s`：通过。
- Default 前端定向测试 `bunx vitest run src/features/dashboard/__tests__/api.test.ts`：2 项通过。
- Default `bun run typecheck`、改动文件 oxlint、`bun run build`：通过；`gofmt -l` 与 `git diff --check` 通过。
- 生产部署与浏览器验收见 [.397 发布记录](23_release_397.md)：三节点更新至 `.397`，线上 Default `/dashboard/models` 数据正常加载，`GET /api/data/?...` 返回 200。
