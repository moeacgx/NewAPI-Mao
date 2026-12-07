# 渠道尝试事件流（外部运维只读订阅）

事项 450 为获准的外部运维工具提供有界、可续读、脱敏的渠道尝试事件流。渠道归属与控制仍属于事项 446。

## 启用

主节点迁移主库授权表及 SQL 日志库事件表。选择了 SQLite、MySQL 或 PostgreSQL 日志库的节点，在 `channel_metrics_setting.enabled` 开启且显式设置 `NODE_NAME` 时采集。实例名使用最长 63 字节的小写 ASCII 字母、数字、点、下划线或连字符，首字符为字母或数字。同一日志库的采集节点使用唯一实例名，并在重启后复用。记录从启用时开始，旧统计数据不回填。停用可关闭渠道指标采集或移除显式实例名并重启；撤销授权可立即终止后续读请求。本次迁移新增表和索引，回滚应用版本后保留已有数据。

## 接口

读取接口使用专用授权，不接受管理员或用户 token：

```http
GET /api/channel-event-feed/events?limit=100&cursor=<opaque>
Authorization: Bearer cef.<grant_id>.<secret>
```

查询参数只允许在授权范围内继续收窄，不能扩大：

- `instance_id`：可重复，稳定实例标识（部署时配置的 `NODE_NAME`）。
- `channel_id`：可重复，渠道稳定 ID，不按名称匹配。
- `group_id`：可重复，分组稳定 ID；沿用选渠时解析出的分组身份，读取时按 ID 批量查询当前名称。
- `traffic_source`：`relay`、`probe`、`task`、`playground`、`canvas`。
- `result`：可重复，接受 `failure`、`success`、`not_sent`、`cancelled`。
- `limit`：1–200，默认 100。

接口按持久化提交顺序投递。迟到的尝试排在先提交的尝试之后，`occurred_at_ms` 可以早于上一条事件。提交位置只出现在定长加密游标中。

每个尝试事件包含稳定 `event_id`、实例、发生时间、可读时间、渠道和分组 ID、请求模型、实际路由模型、结果、受控失败分类、延迟和重试信息。请求模型只在命中渠道显式配置时展示；实际模型仅来自该配置或已应用的模型映射。缺少可信的模型值时省略字段。`available_at_ms` 是提交事务标记的近似可见时间，读接口只能看到已提交行。`trace_id` 是仅为该逻辑请求生成的随机关联值。`retry_planned` 表示尝试结束时决定继续重试；若同一 `trace_id` 的其他获准事件使用了另一个渠道 ID，消费端即可识别切换。

`attribution` 明确区分：

- `channel`：已进入上游传输且渠道、分组身份完整。`upstream_started` 来源于现有传输调用记录，连接失败时不推断上游实际收到了请求字节。
- `not_sent`：没有发往上游，即使选到了渠道也不计入上游失败。
- `unknown`：上游已启动，但渠道或分组身份缺失。带渠道/分组限制的授权永远不会返回未知归属事件；显式允许 `include_unknown` 的实例级授权才会返回，并保持 `unknown` 标记。

主动试测通过 `traffic_source=probe` 区分，默认授权只允许 `relay`。其他来源是 `task`、`playground`、`canvas`。真实请求、主动试测、未发出和未知归属不会按名称混算。

## 游标、分页与完整性

游标使用服务端专有授权密钥通过 AES-GCM 封装提交位置和签发时间，通过附加认证数据绑定授权 ID、权限代次和有效过滤条件。游标定长。过滤值顺序与 `limit` 可变化，生效范围变化时须首读。篡改、跨授权复用和旧代次均返回 HTTP 400 `invalid_feed_cursor`。同一读操作期间权限发生变化可返回 HTTP 409 `feed_grant_changed`。

首次读取从当前保留范围的起点开始。续页和断线补读原样带回 `next_cursor`。事务提交屏障保证新提交的行不会出现在已读游标之前；读取在同一数据库快照内先按授权过滤，再确定提交水位和分页。

- `committed_through` 为授权范围内的提交水位，只用于描述响应的数据库快照。`has_more` 表示相同快照中存在下一页。水位证明持久化前缀已可读，无法证明现实中的所有尝试均已采集；当前快照没有保留记录时返回 `null`。
- `behind` 表示还有已提交记录等待读取。`unsealed` 表示本页读到当前持久化尾部，但无法证明发生时间窗口封口。`gap` 表示读到明确的范围内采集丢弃标记；丢弃标记也占一个分页位置。
- `expired` 返回 HTTP 410 和 `recovery_cursor`。恢复位置在当前保留范围起点，消费者应显式标记缺口再继续。空页始终保留采集覆盖的不确定性，包括重启、排队、未提交和写入故障。

记录按可读时间保留 72 小时。裁剪与写入使用同一事务屏障；每种实例、渠道、分组、来源、结果组合留一条仅含范围及位置的裁剪标记。服务重启后数据库位置及授权密钥保持有效。游标自签发起最多使用 72 小时，消费端应持久化最近一次处理完的 `next_cursor`，并按 `event_id` 去重。`history_truncated` 标示有效范围内存在已过保留期的历史。日志库不可读时返回 HTTP 503 `feed_unavailable`，从最近一次成功处理的游标重试。

## 授权管理

Root 管理接口：

- `GET /api/channel-event-feed/grants?after=<grant_id>`：按 ID 顺序读取至多 100 条授权；用上一页末条 ID 继续。
- `POST /api/channel-event-feed/grants`：创建并仅返回一次明文 token。
- `PUT /api/channel-event-feed/grants/:id`：更新名称、实例、渠道、分组、来源和结果范围，递增权限代次。
- `POST /api/channel-event-feed/grants/:id/rotate-token`：轮换凭据并递增代次。
- `POST /api/channel-event-feed/grants/:id/revoke`：撤销授权。

创建和修改接收 `name`、`instance_ids`、`channel_ids`、`group_ids`、`traffic_sources`、`results` 与 `include_unknown`。至少指定一个实例。实例最多 32 个，渠道和分组各最多 100 个。渠道或分组留空表示该维度全部。只有两项均留空才允许 `include_unknown: true`。默认来源为 `relay`，结果为 `failure`。服务端保存凭据的 SHA-256 指纹，明文只在创建和轮换时返回。每次读取在查询前后复验授权；撤销或使用轮换前凭据返回 HTTP 401 `invalid_feed_credential`。

## 脱敏与写入隔离

事件表只保存白名单结构化字段。关联值由采集器生成。错误与重试只输出受控类别、上游状态码及布尔标记。实例、渠道、分组、来源、结果条件同样约束事件、缺口和水位。接口响应禁止缓存。

采集端只向有界内存队列追加结构化记录，数据库写入和清理由独立任务处理。主队列满时使用独立的有界队列登记范围内缺口，持久化失败保留当前批次重试。进程在写入前退出或两条队列均满时可能失去缺口细节，因此采集覆盖始终保持未封口。

## 与现有统计的关系

事件流复用渠道尝试采集的同一收口，但独立于 5 分钟聚合桶和失败指纹明细。成功、失败、未发出和客户端取消都各自成事件；聚合统计规则不变。读取接口不产生聚合、不触发探测、不修改渠道配置。

## 合成联调示例

以下是一次真实请求尝试的合成示例。示例中的游标仅表示字段格式。

```json
{
  "version": 1,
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
  "next_cursor": "v1.<opaque>",
  "coverage": {
    "state": "unsealed",
    "capture_unverified": true,
    "history_truncated": false,
    "committed_through": "w1.<opaque>"
  }
}
```

同一页出现 `gap_reason: "queue_full"` 时，`coverage.state` 为 `gap`。提交游标超期时返回 HTTP 410，客户端从响应的 `recovery_cursor` 补读。

```json
{
  "version": 1,
  "events": [],
  "has_more": false,
  "recovery_cursor": "v1.<opaque>",
  "coverage": {
    "state": "expired",
    "capture_unverified": true,
    "history_truncated": true,
    "committed_through": null
  }
}
```

撤销授权后，首读及续读都返回 HTTP 401。

```json
{"error":"invalid_feed_credential"}
```
