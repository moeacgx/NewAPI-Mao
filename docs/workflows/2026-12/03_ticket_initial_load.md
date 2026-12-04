# 后台工单首次加载失败修复

## 目标与范围

维护者反馈：经常首次打开后台工单加载失败，手动刷新后才正常。本工作项只处理 Default 管理员工单入口
`/ticket-management` 的首屏判定，不改供货商网址列、概览入口、新手指引、后端写改或其它工作树。基线
`origin/custom-main` `10d8144c8087d6d4fbc341bbde8f952d1f152886`，仓库 `moeacgx/NewAPI-Mao`（不可变 ID 1314832136）。

## 入口与首屏数据链路

- Default 管理员工单页：`web/src/routes/_authenticated/ticket-management/index.tsx` 的 `beforeLoad` 读取
  `useAuthStore` 中的用户，按 `user.permissions.admin_permissions.tickets.read` 决定是否跳转 `/403`；
  `web/src/features/tickets/index.tsx` 再用同一份快照计算 `canRead`，命中拒绝时直接展示
  “You do not have permission to view tickets.” 并且**不发送**列表请求。
- 权限快照来源：登录、令牌轮换、刷新返回 `buildSelfUserData` 中的 `permissions.admin_permissions`；
  除这几条路径外，前端不会主动重算。
- Classic 管理员工单页：`web/classic/src/pages/Tickets/index.jsx` 的 `TicketAdmin` 每次挂载都通过
  `useUserPermissions` 请求 `/api/user/self` 后再判定，因此没有同一类快照落后问题。

## 根因

Default 把登录时缓存的权限快照当作最终判定，并且**只在整页刷新重新获取登录包时才更新**。当服务端策略
已经授权（部署新增工单资源、调整管理员权限、或跨节点策略同步完成）而当前标签页的快照仍是拒绝时：

1. 路由守卫按旧快照直接跳 `/403`，页面根本没有机会请求列表；
2. 直接渲染页面时展示无权限提示，也不会发起复核或列表请求；
3. 只有整页刷新重新走 `/api/user/auth/refresh` 拿到新快照后才恢复。

20 分钟级别的 access token 轮换也会刷新用户对象，但在此之前快速首次进入工单页仍会失败，因此符合
“经常首次打开失败、手动刷新后正常”的反馈。

## 可复现触发序列（组件级）

1. 登录态中的 `user` 为管理员（role 10），`permissions.admin_permissions.tickets.read = false`；
2. 服务端 `/api/user/self` 已返回 `tickets.read = true`；
3. 渲染 `<Tickets admin />` 或执行 `/ticket-management` 的 `beforeLoad`。

修复前：页面展示无权限提示且不请求列表，守卫跳转 403；修复后：复用一次 `/api/user/self` 复核，
确认授权后加载列表并写回登录态。

## 变更清单

- `web/src/features/tickets/access.ts`（新增）：`verifyTicketAdminAccess()` 统一复核。缓存已授权直接放行；
  缓存拒绝时请求 `/api/user/self`（`disableDuplicate`，独立于其它组件的共享请求）并写回登录态；
  网络/截止/会话异常返回 `unavailable`；复核期间切换账号或写入新快照时丢弃迟到结果。
- `web/src/stores/auth-store.ts`：新增 `snapshotVersion`，登录包写入（`setBundle`）和用户写入（`setUser`）
  时递增；登出（`reset`）清空 user/session，旧快照因用户为空而失效，不依赖代次递增。
- `web/src/features/tickets/index.tsx`：区分 `waiting`（登录态未就绪）、`checking`（复核中）、`unverified`
  （复核不可用，展示可重试错误）、`denied`（服务端确认拒绝）和 `ready`；`canRead` 只由当前快照的复核结论决定。
- `web/src/routes/_authenticated/ticket-management/index.tsx`：`beforeLoad` 在快照拒绝时等待复核，
  确认拒绝才跳 403；暂时不可用交给页面展示可重试状态。
- `web/src/i18n/locales/{en,zh,zh-TW,fr,ja,ru,vi}.json`：新增 3 条文案。
- `docs/developer/tickets.md`：补充管理端权限复核约定。
- 测试：新增 `first-load.test.tsx`（7 项）、`first-load-session.test.tsx`（4 项）与
  `first-load-router.test.tsx`（4 项），更新 `interactions.test.tsx` 的“缺少管理读取权限”用例。

## 独立复审后的阻断修复（2026-12-04）

独立只读复审为 BLOCKED，两项阻断均已按源码复核后修复，同时集中追查用户所述“页内刷新恢复”的本地时序。

### 阻断一：复核结果未绑定会话与快照

- 复核开始时捕获用户 ID、会话 SID 与 `snapshotVersion`；返回后、写回前两次核对快照是否仍是当前状态。
  会话结束、SID 变化或更新的快照写入后返回 `stale`，不调用 `setUser`，不据旧结果放行、跳 403 或恢复列表。
- 复核查询键加入 SID（`ticketAccessQueryKey`），列表查询键也加入 SID；同账号新会话不会复用旧会话的
  权限结论或列表缓存。组件只采信快照仍然有效的结论，快照被替换后按新快照重新复核。
- 回归覆盖同 ID 不同 SID、同 SID 快照更新（旧的允许结论不得恢复当前拒绝的列表）、A→B 以及退出后返回。

### 阻断二：复核没有有限等待

- 整次复核共用 `TICKET_ACCESS_DEADLINE_MS`（8 秒）截止：`AbortController` 终止底层请求，`Promise.race`
  保证即使 401 认证刷新或重放阶段一直待定也会结束等待；迟到结果被消费函数吸收，不会成为未处理的拒绝。
- 截止后返回 `unavailable`，路由守卫不跳 403，页面展示可重试状态；Retry 重新发起带新截止时间的复核。
- 路由守卫通过 `context.queryClient` 与页面共用同一个缓存键和结论（30 秒复用窗口），成功或确认拒绝
  路径只复核一次。
- 回归使用真实内存路由（`createRouter` + `createMemoryHistory` + 生产 `beforeLoad`）覆盖持续待定、
  截止后 Retry、重试成功和确认拒绝跳 403；测试只把截止时间缩短到 80ms，截止与取消逻辑本身是生产代码。

### 用户所述“页内刷新”的证据缺口

- 顶部 Refresh 只在 `canRead` 时渲染，缓存快照被拒绝时不显示；确认拒绝状态也没有该按钮。若用户点击的是
  顶部 Refresh，页面当时应已通过首屏判定，失败发生在列表首次请求，与本次首屏复核修复不是同一路径。
- 已有读取权限时，列表首请求 401 由公共拦截器刷新令牌后重试一次；刷新暂时失败时列表进入带 Retry 的错误态。
  本地没有可复现的确定性缺陷，也没有生产日志、真实账号或浏览器会话，无法确证用户当次的失败原因。
- 因此保留“线上根因未确认”，没有加入无条件自动重试来掩盖症状；如后续拿到失败时的网络/服务端日志，
  再按列表请求路径单独定位。

## 红绿测试

- 新增用例在修复前运行：`bunx vitest run src/features/tickets/__tests__/first-load.test.tsx`，6 失败 / 1 通过，
  失败原因是旧快照直接判定无权限、未发起 `/api/user/self` 复核、守卫直接跳转 403，退出码 1。
- 修复后：`first-load.test.tsx` 7 通过，退出码 0。
- 回归批次一（first-load、interactions、layout、api）：4 文件 29 项通过，退出码 0。
- 回归批次二（account-switch、batch-actions、pending-tickets、auto-reply-settings、auto-archive-settings、
  pending-locales、sidebar、schema）：8 文件 53 项通过，退出码 0。
- `bunx oxlint` 覆盖 5 个改动 TS/TSX 文件：退出码 0；`bun run typecheck`（tsgo -b）：退出码 0。
- i18n 校验：解析 7 份 locale 并确认 3 条新键存在且值非空。

复审修复后的红绿（2026-12-04，`--maxWorkers=1 --pool=threads --no-cache --configLoader runner`）：

- 红（恢复候选的修复前实现，仅保留新测试）：`first-load-session.test.tsx` + `first-load-router.test.tsx`，
  3 失败 / 5 通过，退出码 1。失败项对应两项阻断：同 ID 不同 SID 的旧回包仍被采信、同一会话新快照未能
  让旧的允许结论失效、待定复核没有截止（守卫永久等待）。
- 绿（恢复修复实现，文件 SHA-256 与修复版一致后运行）：同命令 8 通过，退出码 0。
- 全量工单测试：`src/features/tickets/__tests__` 14 文件 90 项通过，退出码 0。
- `bun run typecheck`（tsgo -b）退出码 0；`bunx oxlint` 覆盖 7 个改动 TS/TSX 文件退出码 0。
- `first-load.test.tsx` 的守卫用例改为传入真实 `queryClient` 上下文，并核对跳转目标为 `/403`。

## 未覆盖项与边界

- 未访问生产、CloudSSH 或真实账号，未做浏览器/视觉验收；未真机验证后端策略同步的时序，本修复只保证
  前端不会把“快照拒绝但服务端已授权”判成最终失败。
- Classic 未改动：其权限每次挂载都从服务端读取，不存在同类问题；本次未制造无意义页面改动。
- 未修改后端权限、缓存或部署逻辑；若生产仍出现服务端 403，需要后端/部署侧日志继续确认。
- 本阶段不提交、不推送、不创建 PR、不合并、不发版、不部署。

## 清理

- 临时探针测试 `zz-probe.test.tsx` 已删除；`web/node_modules` 为本地依赖，保留待审查与后续 CI 使用。
- 未创建后台进程、容器或临时分支；i18n 同步脚本生成的 `_extras`/`_reports` 已删除。
- 报告与证据保留在 `.tmp/`。

## HEAD 与 origin

- 工作树：`D:\workspaces\newapi\ticket-initial-load-20261203`，分支 `Worktree/ticket-initial-load-20261203`。
- 基线 HEAD：`10d8144c8087d6d4fbc341bbde8f952d1f152886`（= `origin/custom-main`），本次实现尚未提交。
