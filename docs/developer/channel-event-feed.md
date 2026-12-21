# 渠道尝试事件流（外部运维只读订阅）

事项 450 为获准的外部运维工具提供有界、可续读、脱敏的渠道尝试事件流。渠道归属与控制仍属于事项 446。

## 启用

主节点迁移主库授权表及 SQL 日志库事件表。选择了 SQLite、MySQL 或 PostgreSQL 日志库的节点，在 `channel_metrics_setting.enabled` 开启且显式设置 `NODE_NAME` 时采集。实例名使用最长 63 字节的小写 ASCII 字母、数字、点、下划线或连字符，首字符为字母或数字。同一日志库的采集节点使用唯一实例名，并在重启后复用。进程重启沿用数据库中的日志流代次。参与同一订阅的写入与读取节点必须共享同一逻辑日志库，或将读取路由固定到对应的日志库。同一个主库可以管理不同日志库的授权，但各日志库需使用独立检查点。

从旧候选升级时，先停止共享该日志库的旧版本写入者，升级所有读写节点后再恢复流量；不要混用采集修订。迁移为每个日志库轮换持久化随机代次，将新流起点置于迁移时已分配的提交位置之后。旧记录可能含有错误的探测归属、模型或结果分类，不对新版开放，仍按原保留策略清理。未完成兼容迁移的新版节点不读写事件。`v1` 游标返回 HTTP 400 `invalid_feed_cursor`，记录覆盖断点后无游标首读；采集修订前的 `v2` 游标仍是有效格式，在新代次返回 HTTP 409 `stream_changed`，按下文恢复。常规重启不轮换代次。若回滚到旧候选，不继续对外提供事件流；旧采集器不具备新版保护。关闭采集可停用渠道指标或移除显式实例名并重启，撤销授权可终止后续读取。

若还原库缺失日志流头且仍有尝试事件或裁剪记录，迁移拒绝初始化。主节点启动时仅记录 `channel event feed migration failed`，其他服务可继续启动。事件追加与裁剪拒绝写入；有效授权的首读和续读均返回 HTTP 503 `feed_unavailable`，响应没有水位或恢复游标。

1. 暂停该日志库的事件流读写，核对日志库连接和备份范围。
2. 从同一个一致性快照恢复事件表、流头和裁剪表，或使用经确认的新空日志库。保留不完整副本，勿手工补填流头或修改采集修订。
3. 由主节点对目标日志库执行正常启动迁移，再恢复流量。消费端暂存最后一次成功检查点；若有效日志流的检查点返回 `409 stream_changed`，核对代次后记录覆盖断点，并按恢复游标续读。

## 接口

读取接口使用专用授权。

```http
GET /api/channel-event-feed/events?limit=100&cursor=<opaque>
Authorization: Bearer cef.<grant_id>.<secret>
```

查询参数只允许在授权范围内继续收窄，不能扩大：

- `instance_id`：可重复，稳定实例标识（部署时配置的 `NODE_NAME`）。
- `channel_id`：可重复，渠道稳定 ID，不按名称匹配。
- `group_id`：可重复，分组稳定 ID；沿用选渠时解析出的分组身份，读取时按 ID 批量查询当前名称。
- `traffic_source`：可重复，接受 `relay`、`probe`、`task`、`playground`、`canvas`。
- `result`：可重复，接受 `failure`、`success`、`not_sent`、`cancelled`。
- `limit`：1–200，默认 100。

接口按持久化提交顺序投递。迟到的尝试排在先提交的尝试之后，`occurred_at_ms` 可以早于上一条事件。提交位置只出现在定长加密游标中。

每个尝试事件包含稳定 `event_id`、实例、发生时间、可读时间、渠道和分组 ID、请求模型、实际路由模型、结果、受控失败分类、延迟和重试信息。请求模型来自命中的渠道配置名或受限的 Gemini 数字思考变体。实际模型采自传输边界上可证实的路径模型、映射、适配器转换或已执行的管理员字面覆盖。透传正文和复制任意请求字段的动态覆盖可能没有可信模型值，此时省略该字段。`available_at_ms` 是提交事务标记的近似可见时间，读接口只看到已提交行。`trace_id` 是每个逻辑请求的随机关联值，`retry_planned` 只表示尝试结束时计划重试。消费方须使用可信登记映射核对实例与数字 `channel_id`、`group_id`，并复核本地绑定代次。展示名称只用于展示，缺失模型和未知归属留作未归因。

- Azure 的 `/deployments/` 路径或 realtime 的 `deployment` 查询项优先于正文模型覆盖，旧渠道使用实际去点后的部署名。不含部署选择的 URL 不作此推断。
- 原生豆包任务只将已授权、映射后的模型写入上游正文；`metadata` 的任意大小写 `model` 键均不覆盖模型，其他业务字段按原规则合并。未经宿主证明实际模型的任务传输（包括 JS 插件描述符）省略 `upstream_model`，不从正文或 URL 猜测。

`attribution` 明确区分：

- `channel`：已进入上游传输且渠道、分组身份完整。`upstream_started` 来源于现有传输调用记录，连接失败时不推断上游实际收到了请求字节。
- `not_sent`：没有发往上游，即使选到了渠道也不计入上游失败。
- `unknown`：上游已启动，但渠道或分组身份缺失。带渠道/分组限制的授权永远不会返回未知归属事件；显式允许 `include_unknown` 的实例级授权才会返回，并保持 `unknown` 标记。

主动试测通过 `traffic_source=probe` 区分。直接指定渠道的试测没有生产选渠分组证据，已进入传输时归为 `unknown`。外层选渠前后的鉴权、策略拒绝等发生在尝试起点以前时，仅进入现有请求统计。尝试起点以后、本地准备阶段失败且尚未进入传输时，会生成 `not_sent`。Bedrock SDK、官方任务插件和 WebSocket 按实际 HTTP 或握手边界登记。故障类型优先使用可信上游 HTTP 证据，渠道配置的下游状态码映射继续决定调用方收到的状态。

- 讯飞 WebSocket 的 101 只证明握手。收到正常终态才记成功；坏帧、未完成终态即断开或供应商失败记 `stream_error` / `stream_interrupted`，客户端取消单独记 `cancelled`。已有有效片段及未取消的 SSE `[DONE]` 保留，不将这类异步故障改为新 HTTP 重试。
- 同步插件已发出请求并解析为 `Immediate.Status=FAILURE` 时记 `failure` / `task_failure` / `task_failed`，归属 `channel`，上游 HTTP 状态仍是实测值。已发出后的本地呈现、补预留、持久化或结算失败记 `local_error` / `gateway_error`，归属 `gateway`；本地交付前的取消记 `cancelled`，归属 `client`。这些是观测分类，不改变客户端响应、任务重试或账务边界。

事件读取沿用普通全局 API 的每 IP 预算，默认 180 秒内 360 次。预算与同 IP 的其他 API 请求共享，以部署配置为准。建议按站点预算设置轮询间隔与抖动，收到 HTTP 429 时遵守 `Retry-After` 并保留当前检查点。历史合成记录中的 25 ms 轮询和 5 s 巡检是夹具参数。

## 游标、分页与完整性

响应 `version` 为 `2`，续读游标以 `v2.` 开头。游标使用 AES-GCM 封装提交位置、签发时间、日志流代次及检查点处事件指纹，并绑定授权 ID、权限代次和有效过滤条件。过滤顺序与 `limit` 可以变化，生效范围变化时须首读。篡改、跨授权复用和旧授权代次返回 HTTP 400 `invalid_feed_cursor`。同一读操作期间权限发生变化可返回 HTTP 409 `feed_grant_changed`。

首次读取从当前保留范围的起点开始。续页和断线补读原样带回 `next_cursor`。事务提交屏障保证新提交的行不会出现在已读游标之前；读取在同一数据库快照内先按授权过滤，再确定提交水位和分页。

- `committed_through` 为授权范围内的提交水位，`w2.` 前缀只用于描述响应的数据库快照。续读只能使用 `next_cursor` 或明确给出的 `recovery_cursor`。`has_more` 表示相同快照中存在下一页，当前快照没有保留记录时水位返回 `null`。
- `behind` 表示还有已提交记录等待读取。`unsealed` 表示本页读到当前持久化尾部，但无法证明发生时间窗口封口。`gap` 表示读到明确的范围内采集丢弃标记；丢弃标记也占一个分页位置。
- `expired` 返回 HTTP 410 和 `recovery_cursor`。恢复位置在当前保留范围起点，消费者应显式标记缺口再继续。空页始终保留采集覆盖的不确定性，包括重启、排队、未提交和写入故障。
- `stream_changed` 返回 HTTP 409 和 `recovery_cursor`，适用于采集升级后代次变化、异库、还原后检查点高于当前提交位置、或原位置被不同事件复用。先核实当前连接确实指向预期日志库；意外路由时回到原日志库，确认升级、切换或还原时记录覆盖断点并从恢复游标重放。恢复不补回旧代事件。

记录按可读时间保留 72 小时。裁剪与写入使用同一事务屏障，各范围组合保留最近一次裁剪的位置与事件 ID。游标自签发起最多使用 72 小时。消费方应按 `event_id` 去重，将事件处理结果和本页 `next_cursor` 原子保存。`history_truncated` 标示有效范围内存在已过保留期的新版记录。授权有效但日志库不可读、流头缺失或采集修订不兼容时，返回 HTTP 503 `feed_unavailable`，保留最近成功处理的游标重试。空页、缺口或采集未封口均无法支持健康或控制结论。

## 授权管理

Root 管理接口：

- `GET /api/channel-event-feed/grants?after=<grant_id>`：按 ID 顺序读取至多 100 条授权；用上一页末条 ID 继续。
- `POST /api/channel-event-feed/grants`：创建并仅返回一次明文 token。
- `PUT /api/channel-event-feed/grants/:id`：更新名称、实例、渠道、分组、来源和结果范围，递增权限代次。
- `POST /api/channel-event-feed/grants/:id/rotate-token`：轮换凭据并递增代次。
- `POST /api/channel-event-feed/grants/:id/revoke`：撤销授权。

创建和修改接收 JSON 对象，字段为 `name`、`instance_ids`、`channel_ids`、`group_ids`、`traffic_sources`、`results` 与 `include_unknown`。未知字段、重复字段、`null` 和尾随 JSON 返回 HTTP 400，授权不会写入。至少指定一个实例，实例最多 32 个，渠道和分组各最多 100 个。渠道或分组省略或显式为 `[]` 时代表该维度全部。只有两项均不限制才允许 `include_unknown: true`。默认来源为 `relay`，默认 `failure` 只观察失败。服务端保存凭据的 SHA-256 指纹，明文只在创建和轮换时返回。管理接口更新、轮换或撤销不存在的授权返回 HTTP 404 `feed_grant_not_found`。每次读取在查询前后复验授权，撤销或使用轮换前凭据返回 HTTP 401 `invalid_feed_credential`。

## 脱敏与写入隔离

事件表只保存白名单结构化字段。关联值由采集器生成。错误与重试只输出受控类别、上游状态码及布尔标记。实例、渠道、分组、来源、结果条件同样约束事件、缺口和水位。接口响应禁止缓存。

采集端只向有界内存队列追加结构化记录。主队列满时使用独立有界队列登记范围内缺口，持久化失败保留当前批次重试。后台为写入失败、无法登记的队列溢出及关停丢弃记录脱敏计数。进程在写入前异常退出或两条队列均满时可能失去缺口细节，采集覆盖始终保持未封口。

## 与现有统计的关系

事件流复用渠道尝试采集的同一收口，但独立于 5 分钟聚合桶和失败指纹明细。成功、失败、未发出和客户端取消都各自成事件。新增真实传输证据可带来以前遗漏的上游调用样本，任务早退收口也会补入以前漏掉的尝试及其调用；修正后的输入会影响部分聚合值，但聚合规则、失败钩子及模型广场采样规则不变。事件的 `task_failure` 和握手后读故障不替代既有聚合分类。Default 与 Classic 继续读取既有渠道分析 API，不读取此外部事件流。读取接口不产生聚合、不触发探测、不修改渠道配置。

## 合成联调示例

以下是模型 A 的一次合成 429。要同时观察 A 的超时、切换后的成功和模型 B 的独立成功，创建授权时要覆盖原、新渠道及对应分组，并在授权和有效过滤中包含 `failure` 与 `success`。读取时可用 `?result=failure&result=success`。A 的三条记录使用相同 `trace_id`，B 使用独立值。示例游标仅表示格式。

```json
{
  "name": "synthetic-reader",
  "instance_ids": ["synthetic-node"],
  "channel_ids": [51, 52],
  "group_ids": [12, 13],
  "traffic_sources": ["relay"],
  "results": ["failure", "success"]
}
```

```json
{
  "version": 2,
  "events": [{
    "event_id": "0ea63103b2554b069f7e64e9b3f69635",
    "trace_id": "2cb2c54ae82b4eeaa131c920fe32ac24",
    "instance_id": "synthetic-node",
    "channel_id": 51,
    "group_id": 12,
    "group_name": "主线路",
    "occurred_at_ms": 1796598000000,
    "available_at_ms": 1796598000125,
    "requested_model": "model-a",
    "upstream_model": "upstream-a",
    "traffic_source": "relay",
    "result": "failure",
    "outcome": "http_error",
    "failure_owner": "channel",
    "error_stage": "upstream_response",
    "failure_type": "rate_limit",
    "upstream_status": 429,
    "latency_ms": 60,
    "attribution": "channel",
    "upstream_started": true,
    "retry_planned": true
  }],
  "has_more": false,
  "next_cursor": "v2.<opaque>",
  "coverage": {
    "state": "unsealed",
    "capture_unverified": true,
    "history_truncated": false,
    "committed_through": "w2.<opaque>"
  }
}
```

同一页出现 `gap_reason: "queue_full"` 时，`coverage.state` 为 `gap`。提交游标超期时返回 HTTP 410，客户端从响应的 `recovery_cursor` 补读。

```json
{
  "version": 2,
  "events": [],
  "has_more": false,
  "recovery_cursor": "v2.<opaque>",
  "coverage": {
    "state": "expired",
    "capture_unverified": true,
    "history_truncated": true,
    "committed_through": null
  }
}
```

采集代次升级、异库或回退返回 HTTP 409。确认目标日志库和变更原因后，客户端记下覆盖断点并用恢复游标继续。

```json
{
  "version": 2,
  "events": [],
  "has_more": false,
  "recovery_cursor": "v2.<opaque>",
  "coverage": {
    "state": "stream_changed",
    "capture_unverified": true,
    "history_truncated": false,
    "committed_through": null
  }
}
```

授权有效但日志流头尚不可用时，返回 HTTP 503，不表示授权不存在。

```json
{"error":"feed_unavailable"}
```

撤销授权后，首读及续读都返回 HTTP 401。

```json
{"error":"invalid_feed_credential"}
```
