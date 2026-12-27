# 通知中心与模块事件

## MCP 管理边界

[MCP 管理接入](mcp-management.md) 为 Root 提供独立授权的 Bot、通知任务、模板预览与测试工具。
旧摘要工具仍不提供目标地址与正文；完整编辑读取使用单独授权工具。
Bot Token 仅作为写入参数，不回显或写入 MCP 审计；主动测试可能发送实际消息，
必须授予相应写工具并使用 request_id。模板和接收目标继续经过真实通知服务校验。
本地测试使用模拟目标，不代表真实 Telegram 投递已验证。

通知中心负责投递和工单原通知的已回复编辑。业务模块产生事件，通知中心根据任务、Bot、接收目标和模板完成投递。模块不能读取 Bot Token，也不能覆盖接收人和模板；一个 Bot 可以被多个任务复用。

上游模型校验仅从响应正文产生新的异常观察，沿用
`extension.upstream-model-guard.channel_disabled` 事件、通知任务及模板。
历史 Codex faster-model 头部异常记录和已入队通知不改写；实时头部采集已移除。
负载中的 `detection_source` 保留兼容；旧模块自定义模板继续使用
`reason` 或 `comparison`。详见[模型校验扩展](upstream-model-guard.md)。

## 管理请求限流

`/api/notification/*` 与 `/api/extensions/:id/notification-events` 继续要求 Root；
有效后台会话或管理 PAT 豁免这些管理请求的 GA/CT，保留权限、请求体上限和业务校验。
这不改变 Telegram 投递限速或 429 退避。完整边界见
[管理员管理请求豁免](../workflows/2026-09/19_token_key_read_rate_limit.md)。

## 内置事件

内置事件定义必须同时提供事件值、显示名称、默认模板、变量白名单和示例负载。当前核心事件包括：

- `invoice_pending`：变量包括 `mention`、`invoice_id`、`source_type`、`source_id`、`user_id`、`title`、`total_amount`、`create_time`。
- `channel_disabled`：变量包括 `mention`、`channel_name`、`channel_id`、`status_code`、`error_code`、`error_message`、`reason`。
- `channel_enabled`：变量包括 `mention`、`channel_name`、`channel_id`。
- `channel_speed_low`：流式真实生成速度在有效窗口内持续低于阈值时触发；变量包含当前分组显示名、模型、渠道、token/s、阈值、有效样本、窗口和持续时间。
- `channel_ttft_slow`：真实流式文本首字等待均值持续高于阈值时触发；变量与速度事件一致，单位为秒。
- `channel_speed_recovered`：某条低速告警从 active 转为有效健康窗口时至多触发一次；仅回送到曾触发该维度告警且仍启用并勾选恢复事件的同一通知规则。
- `database_backup_failed`：数据库备份持续异常时发送告警。
- `database_backup_recovered`：告警后备份再次成功时发送恢复通知。

速度事件由 `channel_speed_monitor` 主节点系统任务每分钟评估闭合采集桶；同一规则的输出速度与 TTFT 各自按分组/模型/渠道/流式维度持久化连续起点与冷却。低速比较严格小于阈值，首字比较严格大于阈值；相等不触发。没有有效窗口、样本不足或数据不可靠时连续计时重置且不恢复；恢复只由有效、样本足够的健康窗口产生。事件入队使用规则、实体、指标和窗口组成幂等 key，经现有通知投递队列跨实例去重、记录历史并执行有限重试。规则停用、删除或取消相应慢速订阅会清理对应告警状态，不自动暂停渠道或改变路由。

内置 `notification_task_events` 子表允许一条规则对多个事件保存独立模板、事件筛选和告警参数；原任务 `event_type/template/filter_config` 仍作为旧单事件 API 的主事件兼容投影。迁移将每条旧任务投影为一个事件，不会为新增事件自动建订阅；以旧请求更新任务只替换其主事件，并保留已经选中的其他事件。

子表尚未迁移时，创建、更新与删除继续支持旧单事件任务，多事件写入明确失败且事务回滚。单事件更新先读取主表旧事件，切换事件时取消待发、重试与已领取投递，并清理旧工单消息关联；事件未变更时不因事件替换取消投递或清理关联，停用和目标调整仍按原规则处理。有子表时沿用按移除订阅取消投递的路径，保留其他订阅及其工单联动。子表存在时的查询或写入错误直接返回，不作为缺表回退处理。两套模板共用这些后端接口，权限与请求响应结构不变。

`invoice_pending` 在发票记录事务内进入 `pending`（待开票）状态时入队，事件键为
`invoice:<invoice_id>`。单笔充值/订阅发票、零服务费的合并发票，以及
合并外部支付都会在创建时触发；服务费尚未支付的外部合并申请保持
`payment_pending`，不提前通知，待支付成功转为 `pending` 时触发一次。合并发票的
`source_type` 为 `batch`，`source_id` 为合并发票号，`total_amount` 为所有来源订单
开票金额与服务费的合计。

渠道事件的负载只提供渠道状态字段，不提供发票金额字段。模板校验和发送渲染都按事件负载执行，未知变量必须拒绝。

### 数据库备份事件

[数据库管理](database-management.md) 负责判断持续异常、保存故障状态和识别恢复。
调用 `service.NotifyDatabaseBackup(issue, lastSuccess, failures, reason, incidentID)` 时，
告警传 `issue=true`，恢复传 `false`。同一次故障的重试和恢复复用同一个非空 `incidentID`，
下一次故障换新 ID。事件键由 `database_backup:` 和去掉首尾空白的 ID 的 SHA-256 十六进制摘要组成。
通知中心按事件类型和事件键在 90 天回执窗口内去重，告警和恢复各自最多入队一次。
重复入队、没有启用的接收目标或通知事件表尚未迁移时返回 `nil`，其他入队错误返回调用方。
Telegram 投递沿用通知队列的有限重试和历史记录。

Root 可通过通知中心单独订阅两个事件，也可在同一规则中分别设置模板。
Default 和 Classic 通过 `GET /api/notification/event-types` 获取定义，`POST /api/notification/preview` 使用模拟的备份数据。
两个事件共用以下变量，保存和预览按 HTML 转义后的长度校验，空模板和完整的历史发票默认模板在保存时换成对应的备份模板。

- `mention` 由通知目标提供。默认告警显示连续失败次数、最近成功时间和原因，恢复显示最近成功时间。
- `last_success` 是最近成功备份的 Unix 秒数，暂无成功记录时为 0。`last_success_time` 显示服务端当地时间及 UTC 偏移，缺失时显示「暂无成功记录」。
- `failures` 是调用方传入的连续失败次数，`create_time` 是本次入队的 Unix 秒数。
- `reason` 是调用方已脱敏的原因，按纯文本截取至多 512 个字符（含省略号），投递时统一转义。告警原因为空时显示「未提供失败原因」。

预览 `database_backup_failed` 时，模板 `连续失败 {{failures}} 次，原因是 {{reason}}` 应显示「连续失败 3 次，原因是上传备份到 R2 超时」。
加入未声明的 `{{total_amount}}` 后，预览和保存均应拒绝该模板。

## 模板生命周期

监控配置的 `effective_at` 与慢速订阅各自的 `effective_at` 取较晚者。整个均值窗口起点必须不早于该时刻；不能拆分的混合桶整桶排除。新增、重订、任务保存（包括换目标、重新启用）重新起算。单改颜色、正常重启保留起点；升级时旧订阅的零起点按迁移时刻补齐。新订阅读取监控默认值，保存后按订阅快照评估。`bucket_seconds` 来自正在采集的运行时配置；修改桶宽后需统一重启采集节点，并把不对齐的窗口改为有效桶宽的整数倍。

每个规则、实体、指标的活动周期用 `cycle` 标识，投递行保存 `speed_cycle`，目标成功集合保存在状态中，不依赖短期历史。健康转换取消未发送的异常和重试。仅已成功或仍在发送的目标进入恢复候选；发送前等待该目标的异常决议，并要求同周期有成功回执，否则取消。晚到重试不能重新打开已关闭周期。已发出的外部 HTTP 请求无法撤回，未知结果不作成功处理。

速度监控配置 PUT 和多事件任务 PUT 带回读取的 `revision`，旧单事件请求保留其他订阅和原指标设置。冲突后重新加载。仅改颜色保留告警版本；规则编辑、目标切换和监控逻辑变更使旧评估与待投递版本失效。发送状态切换是最后校验点，已交给 Telegram 的请求无法撤回。升级前先迁移任务版本、事件订阅基线和监控版本；回退前关闭监控并保留子表，旧版本只能识别主事件。

均值窗口独立且须对齐采集桶。按稳定分组 ID 合并别名，在窗口和最新桶分别核对 V2 及指标覆盖，最低样本按均值窗口计算。首个合格闭合桶结束时开始计时；缺样本中断计时，恢复不重置冷却。只有明确的单项 `all` 可全量查询。异常入队至少一条投递才提交活动状态，恢复仅发给仍订阅的原规则。

### 工单事件

工单中心只提供一个 core 事件 `ticket_user_message`（新工单或用户追加回复）：用户新建工单或
追加回复时触发，提醒管理员处理。管理员回复、状态变更、批量改状态和超时自动归档由管理员或系统
发起，不发送通知。Default 和 Classic 通过现有 event-types 接口展示该事件，Root 可以在通知中心
添加任务、选择 Bot、目标及模板。

事件提供英文显示键、默认模板、变量白名单和示例负载。变量为
mention、ticket_id、title、user_id、category、priority、status、actor_id、
actor_role、create_time、action、action_label、content，其中 action 为 created 或 replied，
action_label 为“新工单”或“用户追加回复”，默认模板用它区分两种情况；actor_role 固定为 user，
create_time 为本次事件发生时间的 Unix 秒数。content 是当次用户提交正文的纯文本快照，
title 与 content 均沿用统一 HTML 转义。默认模板使用 🎫、👤、🏷 区分工单、用户与分类，
标题加粗，正文置于 `<blockquote>{{content}}</blockquote>` 引用中。
正文按 HTML 转义后的 2000 字符预算摘要，超长时附截断提示；完整内容保留在工单详情。
不回查“最后一条消息”，防止自动回复或后续追问替代当次用户正文。

新建或用户回复与通知入队位于同一事务；事件键为 ticket:<id>:version:<version>。
没有订阅者时正常保存工单；沿用旧业务的可选通知语义，通知表尚未迁移时跳过且不补历史通知，
其余入队错误回滚本次新建或回复。

通知投递到 Root 配置的接收目标，不等同于自动通知工单所有者或新增站内收件箱。
用户正文会进入事件、Root 可见的投递历史及外部接收目标；配置者需确认接收范围，
系统不校验 Telegram 群成员是否为管理员。
管理员从个人入口追问按用户处理，同样触发该事件；管理入口回复不新发通知，而是异步编辑原通知。
完整权限与接口见[工单中心](tickets.md)。

旧事件 `ticket_created`、`ticket_user_replied` 已合并为 `ticket_user_message`，
`ticket_admin_replied`、`ticket_status_changed` 已下线。主节点启动迁移时把前两类任务改为新事件
（仍为旧默认模板的替换为新默认模板），停用后两类任务但保留记录；新建任务时旧事件值返回“暂不支持该通知事件”。
同时订阅了新建与追问的部署迁移后会收到重复通知，需要删除其中一个任务。
变更记录见[工单通知合并](../workflows/2026-10/25_ticket_notification_merge.md)。

精确匹配的旧工单默认模板（含已有 `正文：{{content}}` 版本）在迁移、读取、保存和投递时升级为 emoji 与引用格式的默认模板，
自定义模板保持原样，可自行加入 `{{content}}`。历史事件没有正文快照时，投递端仅为该事件
补充“历史通知未保存正文，请查看工单”，不回查或回写历史负载，其他未知变量仍拒绝。
本次演进与验证见[正文通知记录](../workflows/2026-10/28_ticket_notification_content.md)。

管理员可以在工单管理中配置用户提交后的单次自动回复。该回复作为工单消息写入，不产生通知；
新工单仍按 `ticket_user_message` 发送一次。配置默认关闭，内容和启用状态
通过 `/api/ticket-admin/automation/auto-reply` 保存。

### 人工回复后的原通知编辑

管理入口的人工回复提交成功后，通知调度按 `TicketMessage.Id` 顺序识别此前用户消息，
用 `editMessageText` 将对应 Telegram 原消息更新为 `✅ 已回复`、换行及发送时的完整原文。
只认 `author_role=admin AND author_id>0`，自动确认、用户发言或单独修改状态不触发。
用户再次追问产生新的未标记通知，旧通知的勾选保留。

内部事件负载增加 `user_message_id`，不作为可用模板变量。成功发送后在独立表
`ticket_notification_messages` 保存用户消息、原 Bot、实际数字 Chat ID（响应缺失时回退发送地址）、
Telegram 消息 ID 和 HTML 原文；关联与原投递成功状态同事务提交，不受最近五条通知历史清理影响。
后续模板或目标配置变化不重写旧原文；通知晚于人工回复才发出或发送期间发生回复，均能识别并编辑。

编辑成功（含相同内容的“message is not modified”响应）立即删除跟踪记录和原文，群内标记保留。
编辑失败不回滚人工回复；429、网络和服务器错误最多尝试八次，退避或遵循 `retry_after`（最多一小时），
永久失败保留脱敏原因。Bot 停用/删除后释放关联，已软删除工单不再编辑；其余关联从原通知发送成功起最多保留三天。
未回复、重试中和永久失败的关联到期都会清理，清理不删除 Telegram 群消息或工单正文；超过三天后回复不再自动编辑旧通知。
规则停用（含现有 `DELETE /api/notification/tasks/:id`）或物理删除时，在同一事务内立即清理对应跟踪关联。
关联独立保存 `task_id`，即使投递历史已裁剪也能按规则清理；发送中的回包与规则停用共用序列锁，
仅在规则仍启用且该事件晚于当前启用基线时保存关联，避免停用后又重建残留。HTTP 请求期间不持有该锁。
沿用通知系统任务十秒周期、跨实例租约和取消信号，每轮至多编辑 50 条、清理超期关联 50 条。

升级前已发消息没有 Telegram 消息 ID，无法补标。Telegram 和数据库不能组成事务：
发送成功后若回执落库失败或进程中断，保留原投递失败/未知结果，不自动重发以避免重复；
该窗口内的消息可能无法自动打标。新工单模板预留已回复前缀预算，历史超长自定义模板需缩短。

### Telegram 格式编辑与样例预览

Default 与 Classic 均提供 HTML 源码编辑、选区格式工具栏、变量插入、常用 emoji 和显式工单预设。
支持加粗、斜体、下划线、删除线、普通/可折叠引用、剧透、行内代码、代码块和链接。
模板中的普通文字和 emoji 均可修改或删除，没有独立固定拼接的标签前缀；
`action_label` 是事件值，不想显示可删除该变量或换成自定文字。工单预设仅显式点击应用。

`POST /api/notification/preview` 需要 Root，最多 64 KiB 请求体：

```json
{
  "event_type": "ticket_user_message",
  "template": "🎫 <b>#{{ticket_id}} {{title}}</b>\n👤 {{user_id}}\n<blockquote>{{content}}</blockquote>",
  "target": { "mention_user_id": "123", "mention_name": "客服" }
}
```

成功返回 `{success:true,data:{html,text_length}}`；`text_length` 含 HTML 标签和转义实体，
按现有 Unicode 字符数 4096 保守预算计算。预览用服务端样例及首个目标提及，不读真实工单、不投递消息。
客户端约 300 毫秒防抖，输入变化或失败时隐藏旧结果并丢弃陈旧响应；白名单解析为 React 元素，
不注入任意 HTML。字体、宽度和折叠交互仅模拟，最终以 Telegram 客户端为准。

预览、保存和投递共用 HTML 校验：支持 `b/strong/i/em/u/ins/s/strike/del`、
`span class="tg-spoiler"`、`tg-spoiler`、`a href`、`code`、`pre`、`blockquote`（可选 `expandable`）。
链接协议限 HTTP、HTTPS、TG、MAILTO；拒绝其他标签、事件属性、自闭合、错位/未闭合、
嵌套引用/链接和代码内其他格式，允许 `pre > code class="language-..."`；嵌套最多 32 层。
变量只能放文本，不能放属性、URL 或标签名。普通 `<>&` 必须转义，命名实体仅支持
`lt/gt/amp/quot`，合法数字实体可用；换行用实际换行，不能用 `<br>`。
历史不合法自定义 HTML 模板会校验失败，需按上述子集调整。实现与验证见
[本轮记录](../workflows/2026-11/02_ticket_notification_replied.md)。

### 通用模板规则

模板使用 `{{variable}}` 语法，所有负载值在发送前转义为 Telegram HTML。创建和更新任务时，后端使用该事件的示例负载校验模板；异步发送时再次按实际事件负载渲染，避免绕过管理端校验的历史数据发送错误消息。

通知中心前端在切换事件类型时，如果当前模板为空或仍等于原事件默认模板，会替换为目标事件默认模板；用户已经自定义的模板会保留。

早期前端曾在从 `invoice_pending` 切换到渠道事件时保留发票默认模板。升级后的后端对核心渠道事件的空模板和这一个完整的历史默认模板做按事件归一化：渠道禁用和渠道启用分别替换为各自默认模板；发票事件仍使用包含 `total_amount` 的发票默认模板。该兼容处理覆盖保存、管理端加载和异步发送，但不会放行任意自定义的 `{{total_amount}}` 或其他未知变量。

## Telegram 话题投递

Root 可在 Default 和 Classic 的通知任务中为每个 Chat ID 选填一个话题 ID。先添加群，再填写话题。每条规则中同一群使用一个话题，需要向同群多个话题发送时可分别创建规则。

- 新建和更新任务时，在 `targets[]` 中传入接收目标，例如 `{"chat_id":"-10001","message_thread_id":123,"enabled":true}`。保存后通过 `GET /api/notification/tasks` 回显。更新目标时省略话题字段或传入 `null` 会清空已保存的话题。
- 测试机器人时向 `POST /api/notification/bots/:id/test` 提交 `{"chat_id":"-10001","message_thread_id":123}`。测试只使用本次填写的接收目标。
- MCP 的 `newapi_notification_tasks_edit_list` 会返回各目标的话题 ID。创建、更新任务及测试机器人时使用相同的字段。通过 MCP 完整替换规则时，需带回要保留的话题 ID。
- `message_thread_id` 为 1 到 2147483647 的整数。发送新消息时使用 Telegram 的同名字段，留空时省略。工单回复编辑通过原消息的 Chat ID 和消息 ID 定位。

升级时由主节点为 `notification_targets` 增加可空列 `message_thread_id`，旧记录按原方式投递。回滚可保留该列。旧版本会忽略话题，回退前先停用只允许发到指定话题的规则。

验收时用两个群分别检查指定话题和留空的请求，清空后保存并重新打开，确认原话题已移除。机器人测试与任务编辑均应拒绝零、负数和小数。

## 渠道事件接入

渠道状态实际改变后，在业务代码中调用通知事件入队。`channel_disabled` 负载应包含渠道名称、渠道 ID、状态码、错误码、错误消息和禁用原因；`channel_enabled` 负载包含渠道名称和渠道 ID。通知表尚未迁移时，入队应静默跳过，不影响渠道状态变更。

投递由通知中心统一处理 Telegram 调用、429 重试、失败状态和历史清理。投递请求使用 `chat_id`、HTML `text`、`parse_mode: HTML` 和 `disable_web_page_preview: true`，Bot Token 不出现在响应、日志或事件负载中。

## 渠道禁用筛选与 Classic 编辑

`filter_config` 只对 `channel_disabled` 任务生效；其他事件类型的任务请求不得携带该字段。配置为空时不写入筛选 JSON。`status_codes` 是由服务端校验的 HTTP 状态码或范围字符串；`error_keywords` 会去除首尾空白并忽略空值，最多 64 项、每项最多 256 个 Unicode 字符。`prefix_dedup_seconds` 是可选的短时去重窗口，取值 1 到 86400；未设置或为 0 时不去重。

关键词匹配 `error_message` 或 `reason` 字段，多个关键词之间是 OR 关系；状态码和关键词同时填写时是 AND 关系。服务端匹配使用不区分大小写的 `strings.ToLower` 语义。

`prefix_dedup_seconds` 在入队阶段按任务生效：渠道名按第一个 `/` 分段并去掉首尾空白，取前缀（例如 `DragAPI / Codex-Plus / 0.15x` 的前缀是 `DragAPI`）。同一任务、同一前缀在窗口内只创建第一次投递，后续事件直接跳过；没有该筛选的其他任务不受影响。窗口到期后下一次匹配会重新通知。Default 与 Classic 编辑器提供「余额不足去重」预设，会填入 `预扣费额度失败`、`余额不足` 两个关键词和 300 秒前缀窗口。

Classic 通知任务编辑器使用 TextArea，每行一个报错关键词；打开已有任务时将 `error_keywords` 数组按换行回显，输入使用 `split(/\r?\n/)` 处理 LF 和 CRLF。保存时由 `normalizeNotificationFilterConfig` 去空行、trim 并按非 locale 的小写身份去重，保留首次出现的原始拼写。任务 Modal 的 class 挂在 Portal 外层，窄屏宽度规则直接约束其内层 `.semi-modal`，并对 `.semi-modal-content`、`.semi-modal-body-wrapper`、`.semi-modal-body` 和任务 body 设置盒模型收缩边界；目标卡片和输入宽度规则也均限定在该 class 下，footer 保持可达。

## 模块事件

扩展模块通过宿主声明变量白名单和默认模板，再由受信任的服务端事件入口发布事件。模块事件变量必须与声明的负载字段一致，事件 ID 使用小写字母、数字、短横线和下划线，完整事件名最多 64 个字符。模块不得把 Bot Token、Access Token 或密码放入负载。

### 上游模型不匹配

`extension.upstream-model-guard.channel_disabled` 在上游模型校验关闭整条渠道时触发。
Root 在通知任务中选择「上游模型不匹配，渠道已关闭」，复用已有 Bot、Chat ID、提及对象和模板。
这与通用 `channel_disabled` 是两个独立订阅，避免通用任务的状态码或错误关键词筛选误丢模型校验通知。

变量包括 `channel_id`、`channel_name`、`group`、`requested_model`、
`expected_upstream_models`、`actual_upstream_model`、`comparison`、`reason`、
`request_id` 和 `create_time`，以及所有模块事件共有的 `mention` 等宿主变量。
默认模板使用渠道名称、ID 和有长度上限的 `comparison`，摘要包含触发分组与三项模型对比。
完整值保存在模块触发记录中。多条允许模型过长时，通知摘要允许截断。
`0.2.0` 起增加可选变量 `consecutive_mismatches`、`failure_threshold`，比较摘要显示连续次数/阈值。
同渠道跨模型、分组共用累计，达到阈值才发通知；未达阈值只保存异常记录，白名单渠道不触发事件。

`group` 和 `comparison` 中的分组均为事件产生时的显示名称，按稳定分组 ID 在事务中解析；
名称缺失或分组删除时才回退原标识。模块触发记录的 `group` 仍保留业务代码，
展示使用记录 API 的 `group_name`，不可直接将代码填入面向用户的通知。

渠道启用状态的条件更新、触发记录和通知事件在同一事务中写入；同一轮并发命中只发送一次。
人工恢复后再次命中会产生新的事件。Telegram 发送由已有通知任务队列执行，重试不会再次修改渠道。
没有启用的任务或 Bot 时，仍保存禁用状态与触发记录；不会自行创建 Bot 或发送测试通知。

## 变更与验证

### 通知类型开关

余额提醒由站点级 `QuotaRemindEnabled` 和用户级 `quota_warning_enabled` 共同控制。
钱包余额和有限额订阅在结算已知的剩余额度低于阈值时产生提醒候选，再经 `NotifyUser`
已有额度提醒频控发送；不是精确跨线一次。用户个人阈值为 0 时使用站点
`QuotaRemindThreshold`，余额等于阈值时不提醒；无限额订阅不产生低余额提醒。

余额判定复用请求快照和本次已知扣减，不为通知额外读取数据库。并发请求可能共享旧快照，
批量写入也可能延后反映合并扣减，后续消费观察到低余额时仍可提醒；没有消费时不会由批次
刷新自行触发。充值使余额回到阈值以上后停止产生候选，再次低于阈值仍受既有频控约束，
充值不重置频控窗口。Redis 启用时沿用共享频控，未启用时沿用进程内频控；不保证恰好投递一次。

管理员可在个人设置中分别控制全渠道测试通知和上游模型更新通知。历史设置兼容如下：
未保存 `channel_notify_enabled` 时仅 Root 接收全渠道测试完成通知，其他管理员默认不接收；
上游模型更新通知继续按原开关控制。个人渠道开关不影响自动禁用/恢复渠道通知，这两类事件
通过通知中心的 Telegram 任务投递。管理员通知继续使用业务调用方提供的标题和正文，
个人语言不会自动翻译投递内容。普通用户只能控制自己的余额提醒。

验证码、密码重置、绑定邮箱和账户安全邮件仍只受 SMTP 配置影响，不受这些通知开关影响。

站点级余额提醒开关与默认阈值位于「系统设置 → 运行设置 → 邮件与通知」；
个人级开关位于个人设置的通知页。旧客户端未提交新增字段时，后端保留数据库中已有值。

涉及事件变量、默认模板、请求字段或发送行为的改动，必须同时更新本专题文档和 `docs/workflows/YYYY-MM/` 工作记录，并覆盖保存校验、历史模板兼容、未知变量拒绝及 Telegram 请求负载测试。
