# 概览页移除完成引导后的独立快捷操作栏

## 目标与范围

维护者再次明确要求移除 zzapi `/dashboard/overview` 右上角 `nav[aria-label="快捷操作"]`，包含「API 密钥」
「渠道」「使用日志」「定价」四个按钮。此前 `.447`/`.448` 只发布了工单首次加载与供货商网址列，本项未实现，
不能把发布版本当作本项已处理。

只移除「完成引导后」这条独立渲染输出点；新手引导内部（展开态的「推荐操作」卡片、折叠态的紧凑按钮）
仍按原逻辑保留，它们不是同日出现的残留独立栏。不改后端、导航、计费或其它页面。

基线 `origin/custom-main` `a5e6d5ce6041f6ab30f27d86c0f684fe590cd910`，仓库 `moeacgx/NewAPI-Mao`
（不可变 ID 1314832136）。

## 定位与根因

- `web/src/features/dashboard/components/overview/overview-dashboard.tsx` 中 `quickActions` / `visibleQuickActions`
  数据有两个消费方：引导卡片内的 `QuickActionItem`、折叠引导与独立栏共用的 `CompactQuickAction`。
- 独立栏来自 `setupStatusReady && setupComplete && (<nav aria-label={t('Quick actions')} …>)`，即引导判定为
  “已完成”后仍渲染一行右对齐按钮。它没有业务含义，只重复了新手引导里的入口，且与右侧导航区域视觉重复。
- 该输出由 #420 引入（`2e52c2c91`），本轮按新要求撤回这一处。

## 变更清单

- `overview-dashboard.tsx`：删除 `setupStatusReady && setupComplete` 分支的整个 `<nav>`。`CompactQuickAction`、
  `quickActions`、`visibleQuickActions` 仍被引导内的两处使用，保留不动，因此没有留下只为该栏服务的死代码或空占位。
- `overview-dashboard.test.tsx`：把三条要求旧行为的断言改为新行为。
  - 完成引导的普通用户/管理员：不再出现 `Quick actions` 导航，`/keys`、`/channels`、`/usage-logs`、`/pricing`
    四个链接都不渲染；用 key 查询状态 `success` 等待数据落定，避免异步期间空断言误通过。
  - 冷启动用例：key 返回后同样断言无导航、无四个链接。
  - 保留引导内的正向断言（展开态「推荐操作」可点击跳转 `/usage-logs`，折叠态仍有三条入口，`Channels` 仍仅管理员）。
- 未改 i18n：`Quick actions` 键仍被渠道编辑抽屉使用，`CompactQuickAction`/`QuickActionItem` 相关键仍在引导内使用。

## 双模板核对

- Default：上述 `OverviewDashboard` 组件即 `/dashboard/overview` 内容区唯一来源（`web/src/features/dashboard/index.tsx`
  的 `OverviewDashboard`），已改。
- Classic：概览为 `web/classic/src/pages/Dashboard/index.jsx` → `web/classic/src/components/dashboard/index.jsx`。
  全仓检索 `Quick actions` / 快捷操作无命中；`DashboardHeader.jsx` 只有搜索与刷新两个图标按钮，页面没有新手引导，
  也不存在同类独立残留栏。故 Classic 无源码改动，记录依据即可。
- 侧栏与顶部导航、`/keys`、`/channels`、`/usage-logs`、`/pricing` 页面本身均未改动。

## 红绿测试

- 红（`git checkout --` 恢复基线实现，仅保留新测试）：
  `npx --no-install vitest run src/features/dashboard/components/overview/overview-dashboard.test.tsx`，
  3 失败 / 3 通过，退出码 1；失败项即三处「完成引导仍渲染 Quick actions 导航」。
- 绿（恢复修复实现，源文件 SHA-256 `81b9c0284ab908c3c04efc3e52c968a41597230a954402b211d240f5de2597f3`）：
  同命令 6 通过，退出码 0。
- 回归：`npx --no-install vitest run src/features/dashboard` 5 文件 41 项通过，退出码 0。
- `bun run typecheck`（`tsgo -b`）退出码 0；`npx --no-install oxlint -c .oxlintrc.json` 覆盖两个改动文件退出码 0。

## 未覆盖项与边界

- 未启动浏览器/真实站点，未做视觉验收；本次不提交、不推送、不开 PR、不合并、不发版、不部署。
- 未在真实账号下验证 localStorage 引导状态迁移，只依赖既有组件测试的 saved-expanded 用例；行为上引导状态与独立栏
  已解耦，任何保存值都不会恢复独立栏。
- 未运行全量前后端测试，未处理与本项无关的基线错误。

## 清理

- 临时备份 `.tmp/overview-dashboard.tsx.fixed` 用于红绿对照，任务结束后删除；`.tmp/` 不入库。
- `web/node_modules` 为本工作树新装的本地依赖（`bun install --frozen-lockfile`，已被忽略），保留给后续审查与 CI。
- 未创建后台进程、容器或临时分支。
