# 渠道速度与首字等待持续监控

## 目标与范围

在渠道可观测性中提供持久化的速度监控配置、聚合查询和可选 Telegram 告警。真实流式 TTFT 与生成阶段输出速度独立计算；非流式端到端速度只展示，不用作流式告警指标。缺失、过期或低样本数据保持未知，不按健康处理。告警仅通知，不自动禁用渠道或改变路由。

## 契约

- 配置保存在 `channel_speed_monitor_configs`，告警状态按通知任务和稳定指标实体保存在 `channel_speed_monitor_alert_states`；状态变更及通知事件入队共用数据库事务和通知序列锁。
- `/api/channel-analytics/speed-monitor` 返回窗口聚合、可靠性和样本状态；`/config` 提供 Root 可写的配置，`/options` 提供分组、模型及渠道范围选项。分组 ID 用于配置，展示名称通过当前分组名称解析。
- `notification_task_events` 保存一条规则的多个事件订阅、独立模板及告警阈值。旧 `event_type/template/filter_config` 作为兼容主事件投影，历史单事件任务迁移为单项订阅。
- 每条速度/TTFT 订阅可配置阈值、均值窗口、持续时间、最低样本和冷却。只在持续异常跨过持续时间后通知；健康且有效窗口恢复后，只有仍订阅恢复事件的原规则收到一次恢复通知。

## 双模板及原生扩展

- Default 页面位于 `web/src/features/channel-observability/speed-monitor-view.tsx`，Classic 页面位于 `web/classic/src/pages/ChannelObservability/SpeedMonitorView.jsx`；两者读写相同 API、展示可靠性/样本状态并提供 Root 设置入口。
- 通知中心 Default/Classic 均支持一条规则多事件、事件级模板与速度告警参数；前端七语言包增加对应键。
- `channel-quality` 原生入口通过 `extension/native-source/channel-quality/build.mjs` 生成至 `extension/builtin/channel-quality/public/native/`。Classic 新用的 Semi UI `Checkbox` 同步加入宿主 SDK 导出及构建白名单。

## 中文页面文案修复

本地简中基线的部分词条位于 JSON 根层而不在 `translation`，Classic 部分中文键映射到英文；这可以解释英文回退，截图环境版本未确认。两套 SDK 提供宿主 `useTranslation`，`channel-quality-sdk` 是打包命名空间。Default 同步以键数最多的词典为基准，不扫描组件。

本次为 Default 的健康概览、模型与渠道、失败分析、错误统计、原始失败、24 小时范围、时区、健康窗口/等级/状态、健康卡片说明及总览指标卡副文案补齐七语 locale；Classic 则为中文源 key、健康等级和健康原因文案补齐七语资源，并使健康标签经 `t()` 渲染。Classic 与 Default 的代码/locale 加载路径不同，但均由各自原生宿主 SDK 访问宿主 i18n hook。语言资源经静态 key 存在性与 JSON 解析检查，不代表浏览器语言切换实测。

## 验证范围与限制

第二轮按实际 `translation` 层检查健康卡片、速度页和事件文案。此前的键存在检查不能证明译值正确；本地还发现简中值被同步到其他语言。此次修正榜单、健康筛选、健康正常项和窗口提示，未验证截图环境、历史非本期文案或浏览器切换。告警从生效后的完整窗口起算，按周期及目标确认异常送达后才允许恢复，详见通知专题。

- 已执行官方原生扩展生成脚本；Default 和 Classic bundle 生成成功。
- 已执行本地静态差异空白检查及两个翻译回填脚本的 Node 语法/执行检查。
- Classic 的 `bun run i18n:sync` 因工作区未安装 `i18next-cli` 无法运行；未安装依赖，锁文件保持不变。JavaScript 的 `node --check` 不接受 `.jsx` 扩展名；Classic JSX 已由官方原生构建解析。
- 初始本地交付时，按事项限制未运行测试、lint、类型检查、应用构建、服务或浏览器，当时尚未提交或推送；后续提交与 CI 修复见下文，未发布或部署。

## PR #453 第二轮 CI 兼容修复

当前修复基于 `960e2f9c1a1551d9c931b55c80962d8a4a4f7020` 的后端 job `151326337171`，日志仅有两项失败。`TestUpdateNotificationTaskCancelsDeliveriesFromOldEventType` 在未迁移事件子表的数据库中更换主事件后，旧投递仍为 `pending`。`TestMCPFullOperationsNotificationControllerRoundTrip` 在更新时无条件读取缺失的 `notification_task_events`，导致控制器返回失败。

修复把无子表的旧事件读取与取消投递集中在 `ReplaceNotificationTaskEventsTx`，模型更新也调用该兼容路径；控制器仅在子表存在时读取订阅。缺表时只允许单事件，事务内保留取消旧投递及清理工单关联语义；有表时保留原订阅差异处理。实际查询和写入失败继续向上传递。未修改现有测试或断言。

Default 与 Classic 共用通知控制器，无需改动页面、语言或原生产物。限定核对两个失败测试、更新事务、版本失效和工单清理调用，并执行 Go 格式化及差异空白检查。本轮不运行本地测试、lint、类型检查、构建、数据库或 Telegram 实测，推送后由协调者跟踪 CI。

文档沿用现有 Markdown 格式，本轮仅增加文字与代码符号引用，没有新增链接或 API 示例；引用的两个测试和函数已对照源码核对。工作区未安装项目的 `oxfmt`，未运行自动 Markdown 格式化，也未安装依赖。
