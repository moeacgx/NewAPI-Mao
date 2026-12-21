# 渠道可观测性统计口径

## 模型与渠道总表（事项 364）

`GET /api/channel-analytics/impact?view=overview&axis=models&minutes=1440&sort_by=calls&page=1&page_size=30` 沿用 `ChannelRead`。`axis` 支持 `models`、`channels`、`groups`、`records`、`attention`。先按实际分组、模型哈希、渠道 ID、响应方式计算每个组合的健康证据，再按所选维度全窗合并、排序、分页。`q` 匹配模型、渠道或分组显示名称。`attention` 仅包含需关注和异常组合，同一组合有多条原因也只计一次。表头与行都使用合计分子、分母计算比例。`sort_by` 可选 `calls`、`count`、`rate`、`output`、`attention`。

统计窗口与健康窗口分开显示。复用服务器返回的 `start_timestamp`、`end_timestamp` 和 `locked=1` 固定统计窗口。普通入口的健康窗口截至统计结束桶，基准窗口紧邻健康窗口。旧桶非流式生成计数和计时在读取时排除，保留成功非流式总耗时与结算用量。无需迁移或清理数据。验证跨组同名、别名、低覆盖、旧非流式桶、关注组合排序、翻页和详情返回。

从 `/health` 下钻时，`view=overview` 在 `health_level` 筛选下成组接收 `health_start_timestamp`、`health_end_timestamp` 和 `baseline_start_timestamp`，对应来源 `health_window` 的当前起止和基准起点，基准终点为当前起点。三者须按桶对齐，健康期最大 24 小时，基准最大 72 小时（允许向下对齐起点的桶误差）。在同一读取快照中按来源窗口确定健康组合，按有效分组身份、模型哈希、渠道 ID 和响应方式关联所选时段统计。今天出现异常且昨天没有请求的组合保留健康证据，昨天尝试数为零，用量未知。清除健康筛选同步解除来源窗口，`series` 和 `samples` 只接收统计窗口与具体组合。

`summary` 和 `items` 共用 `calls`、`failures`、`rate`、`group_count`、`models`、`channels`、`attention`、`abnormal`、`streaming` 及影响分析的缓存和计时字段。`duration` 为成功非流式延迟总毫秒除以对应样本数再转秒，无样本时省略。`records`、`attention` 返回 `group_key`、`group_name`、`model_hash`、`channel_id`、`stream`、`health_level` 和 `health_reasons`。超过 400 个需映射的别名及创建边界，或展示统计、健康证据任一查询超过 50,000 个聚合组合时需缩小范围，无截断结果。分页锁定时间边界，不能阻止迟到的桶写入。

`/api/channel-analytics/summary` 保留原有累计缓存 Token 和命中率字段，并附带 `cache_paired_input_tokens`、`cache_paired_read_tokens`、`cache_read_ratio` 与独立的 `cache_reported_write_tokens`。写入只在明确上报时返回数值，缺报或缺列返回 `null`，显式零返回 `0`。健康概览卡片只用同一条请求同时明确上报的输入量和缓存读取量计算占比，汇总分子、分母后再相除。缺少新桶列、无配对样本或分母为零时，读取配对字段返回 `null`，前端显示未知；显式读取零且分母为正时显示 `0%`。旧累计读取字段继续用于原有接口消费者，不参与配对占比。

速度监控查询始终限定实时流式样本。切换到速度监控时隐藏通用响应方式筛选，但保留用户在其他统计页的选项。健康等级卡片点击后，按其来源 `/health` 完整窗口与原有筛选锁定渠道集合，再关联统计窗口中的模型和分组组合；渠道等级不受模型分页或维度切换影响。有效别名组按原始分组分别判级，再以最严重来源等级筛选，统计指标仍合并全范围数据。

健康下钻携带 `health_scope`，值为原始流量筛选的 URL 查询串，不含统计窗口或下钻追加的模型、分组、渠道。后端验证来源筛选，在同一快照内先按请求模型确定完整渠道集合，再读取当前展示维度的组合证据。渠道等级只决定入选，组合保留自身等级与原因，`attention` 只列实际异常或关注组合。旧调用缺少 `health_scope` 时沿用当前筛选作为来源。回归包含单渠道两个非流式模型成功率 80/100 与 100/100、分页与换轴、请求和上游模型、昨天用量、别名证据，以及缓存缺报、显式零、缺列降级。

健康判级沿用 `/health` 的原始分组哈希，各自匹配基准窗口。判级后合并有效别名，按异常、需关注、数据不足、正常的顺序取最严重等级，再筛选 `health_level` 和分页。每个展示组合只计一次关注，原因按 `code` 与 `metric` 去重，优先保留严重等级更高的原始证据。统计窗口独立合并全部有效别名，故障率、用量和速度仍按各自分子分母汇总。

`TestChannelOverviewAliasPreservesOriginalHealthBeforePaging` 覆盖旧标识成功 80/100、当前标识成功 900/900 的同一模型和渠道。异常筛选返回一行、一次关注，证据为原始 80% 成功率，统计仍为 1,000 次尝试、20 次故障、2% 故障率和 600 Token / 10 秒。

核对 `TestChannelOverviewCombinesBeforePaging`：两个分组 10/100 与 9/900 合并为 19/1000，配对缓存读取 30/1000。`TestChannelObservabilityWindowAggregatesBeforePaging` 通过 Gin 检查一个组合多种健康原因只计一次，以及实际窗口与显示名称。

## 缓存用量与滚动升级

成功的渠道尝试按同一条用量记录配对读取量与输入量，写入独立统计。窗口读取占比为配对读取之和除以配对输入之和。字段存在标记只在进程内传递，保留上游显式零值。正分母、明确读取零时返回 `0`，读取缺失、无配对或分母为零时返回 `null`。Default 和 Classic 共用蓝色徽标，零值显示 `0.00%`，未知显示 `—`。

- Claude 取原始 `input_tokens`（结算 DTO 的 `PromptTokens`）、缓存读取和规范化写入各一次。写入总量与 5 分钟、1 小时分项之和取较大值。未缓存 100、读取 60、写入 40 得到 `60 / 200 = 30%`。结算 DTO 的 `InputTokens` 已含缓存。流式 `message_start`、`message_delta` 与最终快照传递字段存在标记。
- OpenAI 的输入已经包含缓存。输入 100、读取 20、写入 101 时，写入越界，保留 `20 / 100 = 20%`。读取 80、写入 40 各自有效但总和超过输入 100 时，该条跳过配对。
- Gemini 的 `promptTokenCount` 已含 `cachedContentTokenCount`。输入总量包含 `toolUsePromptTokenCount`，读取量上限为原始 `promptTokenCount`。SSE 为每次上游调用独立记录提示、工具提示、候选和思考的累计最大值。每片只在明确提供读取量时更新该值，缺失沿用前片。观测记录只含数值与字段存在标记，重试时重置，在单次调用成功后写入渠道监控样本。
- 核对两片 SSE 时，首片有正文、提示 100、工具提示 20、输出 5，末片重复提示量且输出为零。末片读取 60、显式 0、全程缺失分别对应 `60 / 120 = 50%`、`0%`、未知，监控保留已上报的输出 5。两片输出都是零时，末片缺失读取量仍沿用首片读取量。协议与结算按最后一个含有效用量的分片处理。正文或图片触发本地输出估算时，流式结算使用汇总输入和估算输出构建快照。缓存倍率为 0.1 时，此例的输入权重为 120。上游有效输出与读取 60 同时参与结算时，输入权重为 `120 - 60 + 60 × 0.1 = 66`。
- 对照结算时固定模型、分组和输出倍率为 1，图片倍率为 2。首片输入 120（含图片 20）、读取 60、输出 5，末片仅显式读取 0 时，原片仍参与结算，额度为 `120 - 60 - 20 + 6 + 40 + 5 = 91`。末片若重复输入 120 且输出为零，有正文时额度为 `120 + 估算输出`。兼容响应外层输入 100、输出 5 且带有效 `billing_usage` 输入 4、输出 2 时，协议保留外层用量，扣费为 6。全程只有嵌套用量时沿用本地提示量和正文估算。

先升级主节点，由它在最终选定的日志库执行 `MigrateChannelAnalyticsLogDB`，再滚动更新其余节点。基础表存在时，每批指标写入和每次影响指标聚合检查 `channel_metric_buckets` 的九个 `cache_usage_*` 列。PostgreSQL 按当前搜索路径用 `pg_catalog.to_regclass` 定位表，统计 `pg_catalog.pg_attribute` 中匹配且未删除的列，预编译查询始终只返回一个计数，避免 DDL 前后 `SELECT *` 结果类型变化。MySQL 和 SQLite 通过零行查询读取列名。

迁移前（0 列）和部分加列期间（1 至 8 列），实时刷新、回填和覆盖写入均跳过整组新增列，影响查询继续返回基础指标。9 列齐全时下一批写入和下一次查询自动恢复。旧节点或降级期间写入的样本只计入原有用量覆盖总数，旧桶的配对计数为零，历史比例未知。回滚保留新增列。

Claude 流式响应经 Chat 转为 Gemini 或 Responses 时，只有零写入标记且无其他输入明细的记录保持 `input_tokens_details: null`，用量快照仍可区分显式零与缺失。

### Gemini 流式转换与结算边界

基于本站 #456，选择性同步 QuantumNous/new-api 的四项修复。前三项可在 `v1.0.0-rc.52`（`04dfcbb71`）核对，结束块修复见其后的 `main`（`65e80c796`）。

- [#7687](https://github.com/QuantumNous/new-api/pull/7687) 的提示、工具提示、候选三组明细分别按模态更新。转换响应中，同一帧的两项 IMAGE 500、589 保留，连续三帧重复后仍为 1089，后片仅报 AUDIO 时保留图片。与官方一致，仅正数明细参与替换。原生 SSE 逐片透传。结算已有末片选取逻辑，跨片补齐仅作用于转换响应的用量副本，避免把前片图片倍率或音频价格带入末片扣费。
- [#8333](https://github.com/QuantumNous/new-api/pull/8333) 的 Chat 转 Gemini 响应在 `usageMetadata.cachedContentTokenCount` 返回缓存读取。提示明细优先，缺失时读取输入明细。独立用量 SSE 帧中，未上报时省略该字段，显式零与正数原样输出。输入 120 中缓存 60 仍返回提示 120，保留已有 Gemini 快照优先级。
- [#8193](https://github.com/QuantumNous/new-api/pull/8193) 在上游缺输出且正文估算为零时，只按有效 Base64 的 16 位 PCM 样本累计时长估算音频，每秒 25 token 并向上取整一次。`audio/l16`、`audio/pcm` 要求采样率 8000 至 192000，声道数 1 至 8，缺省单声道。24 kHz 单声道 48000 字节分两片仍为 25 个音频输出 token，表达式可用 `ao`。无法测量的音频不计费。纯图片缺少 usage 时保持本站既有图片账单，不新增图片估算。真实 usage 优先于音频估算。
- [#8522](https://github.com/QuantumNous/new-api/pull/8522) 的 Gemini 转 Chat 流先发送正文、推理或工具参数，再发一个空增量结束块。工具调用后 STOP 对应 `tool_calls`，显式 `MAX_TOKENS` 对应 `length`，后续用量仍可接收。Claude 结束时一并传递用量。

`TextHelper` 根据返回用量的外层音频明细和模型音频倍率选择扣费入口。`PostAudioConsumeQuota` 直接读取外层文本和音频明细，因此只恢复内层 `billing_usage` 仍会误扣。Chat、Claude 终帧和 Responses 的 `response.completed` 使用独立展示副本。处理器返回的外层明细和内层快照均按最后有效分片构建，再按已有规则补估缺失输出。

`TestTextHelperGeminiStreamAudioSettlement` 使用本地模拟上游和结算记录器。音频倍率为 2、其他倍率为 1 时，首片输入 AUDIO 20，末片输入 100、输出 TEXT 5，客户端仍能看到 AUDIO 20，文本结算为 105。若末片也上报输入 AUDIO 20，音频结算为 `20 × 2 + 5 = 45`，再上报输入 TEXT 80 时为 125。缺少用量时，估算输入 100 加一秒 16 位单声道 PCM 输出，有音频倍率 2 时为 150，无音频倍率时为 125。

静态对照跨片标量合并时，若改用官方全量合并，提示 120、输出 5 后再报提示 120、缓存 60、输出 0 时会保留输出 5，输入权重变为 66。无图片与其他附加费、模型与分组及输出倍率均为 1 时合计 71。本站继续按末片和正文估算，合计 `120 + 估算输出`。跨片标量合并需单独决定。监控记录、重试隔离、分组和价格配置沿用 #456。

## 分组影响（事项 327）

`GET /api/channel-analytics/impact` 复用管理员 ChannelRead，闭合半开桶，按 `view=overview|groups|models|channels|errors|error_series|series|windows|samples` 查询。沿用流量筛选；`group_key` 是返回的稳定 ID 或完整哈希，模型按 `model_dimension` 和对应哈希，渠道按正 ID。查询只读，缓存用量采集依赖上文的日志库迁移。速度视图 `monitor=1` 叠加持久化范围；不写配置。

质量合格尝试为分母，重试独立。全部故障取合格数减合格成功数；类型和指纹只筛选分子，须对账后才显示比率；客户端等非合格事件只作记录。贡献除以上级全量故障数。真实流式首字及生成速度分别累加毫秒/样本及配对 token/毫秒。静态核对 10/100 与 9/900 合计 1.90%，前者贡献 52.63%；检查跨组同名、别名、低覆盖、过期和空页。固定窗口不是跨请求事务快照。

`/impact` 的汇总、分组、模型、渠道、矩阵和趋势分别计算两项流式读数。窗口数据可核实且流式尝试的采集版本完整时，一条有效记录即可显示对应读数。只有首字计时也能显示首字，只有配对输出也能显示速度。首字总毫秒允许为零，生成耗时、配对输出量必须为正。没有有效样本或样本数超过对应分母时，该项返回 `null`。

- 首字覆盖率为 `first / stream_successes`，分母为成功的流式请求数。速度覆盖率为 `generated / generation_candidates`，分母为已结算且有正输出量的流式候选数。两者都不使用全部尝试数、缓存配对数或对方的样本数。
- `ttft_sample_sufficient` 和 `speed_sample_sufficient` 仅控制读数是否适合按阈值着色。分别检查 `alert_minimum_samples` 和 `health_minimum_coverage`，`monitor=1` 的非趋势视图还检查各自最新闭合桶。未达标保留窗口值，最近一桶无流式记录时保留 `Stale samples` 提示。故障率、健康规则、正式排名、持续告警和恢复条件沿用各自的判定。
- 示例：1,000 次流式成功，8 条首字计时合计 12,000 毫秒，显示 1.50 秒，覆盖 0.80%。500 次候选输出中，6 条配对记录合计 120 token、3,000 毫秒，显示 40.0 token/s，覆盖 1.20%。两项均为参考值。新增字段只来自查询汇总，无需改表或回填。

- 示例：`GET /api/channel-analytics/impact?view=groups&minutes=60&breakdown=1&issue_type=timeout&page=1&page_size=30`。`items`、`total`、`page`、`page_size` 是实体分页，`summary` 为整窗；`calls` 是质量合格尝试，`failures` 是所选合格故障，`records` 为已记录事件（可含不可归因事件）。`rate`、`share` 是 0–1 或 null。`first`、`generated` 分别是有效样本数，`ttft` 为秒，`speed` 为 token/s。类型构成、指纹用 `coverage.reasons` 解释缺口。`samples` 同一快照返回事件页、保留期提示和当前筛选的状态分布 `statuses`，`status_scope=client|upstream` 指定统计来源。
- 下钻用 `locked=1`、`start_timestamp`、`end_timestamp` 代替 `minutes`，保留父筛选和 `model_dimension`，追加 `group_key`、相应的 `requested_model_hashes` 或 `upstream_model_hashes`、`channel_ids`。按 `sort_by=count|rate|calls|ttft|speed|recent` 排序。`errors` 用 `channel_page/channel_page_size` 翻列，`axis=models|channels` 切换列维度。`windows` 默认分组、`by_channel=1` 展开组内渠道；`series` 仅限具体组合，最多 12 个不重叠区间。
- 详情用 `detail=1` 标明需要 `group_key`、模型维度和锁定起止；无组分页只传 `locked=1` 和起止。`error_series` 按同一事件筛选返回实际观测点。历史事件早于分组或别名创建时刻、身份冲突时归未知；精确筛选排除旧身份。指标以创建桶为界，无法区分桶内先后。单次查询最多处理 400 个需要按创建时刻拆分的历史标识。
- `windows` 固定 15、60、360、1440、10080 分钟，排序、分页和展开仅用 `lock_end=1` 与 `end_timestamp` 冻结终点。超过保留边界的列标记不可用；实际可查起点向上对齐完整桶。点格后用该列起止查询明细。模型表现接口可用 `closed=1` 让榜单和详情使用同一闭合窗口。
- `monitor=1` 限实时中转，应用当前监控范围与模型维度，冻结后另带 `revision`；单独的 `/speed-monitor` 可传闭合的 `window_end` 固定分页。历史缺少分类、超过保留期、覆盖不足、无效范围均不可外推。单个指标或错误聚合超过 50,000 个基础组合时拒绝并要求缩小范围。前后端和内置资源一起升级或回退；旧页面仍可使用旧契约。

事项 135 在 `/api/channel-analytics` 增加模型表现、健康、问题和报错查询。管理员与渠道读取权限沿用旧接口。Default、Classic 和渠道可观测扩展共用后端契约。采集与诊断独立于路由、结算和治理。

## API

- `model-performance` 在外层分页前过滤分组、模型和渠道；内层按渠道 ID 与流式模式隔离并分页。`q` 匹配模型时保留其所有符合筛选的渠道，只匹配渠道时保留命中的行。按 `stream_tps` 或 `output_tokens` 分别查速度或输出量榜；按 `health_level` 查异常优先的列表。
- `performance-trend` 要求一个精确模型或模型哈希，按时间桶、组、渠道及流式模式分别返回。按 `page`、`page_size` 获取完整时间范围内的已观测点；无观测的桶不是零速度。
- `health` 返回按最严重原因排序的渠道列表。`model-performance` 同时返回行级原因，展示时间窗不替代 `health_window` 指定的判断时间窗。当前和基准时间窗不重叠；健康总览每渠道最多返回 30 条组合的证据，`affected_model_count` 和分页前的统计不截断。
- `model-performance` 先确定本页分组与模型，再用一次查询批量聚合这些组合的渠道表现；健康页同样按本页渠道批量读取证据，不为每个模型或渠道单独计数和查询。数据库完成窗口聚合与排序，游标仅消费本页实体的聚合行，逐组计数并只保留指定渠道页或每渠道 30 条健康证据；不会把原始历史事件加载到内存。分页相等项以渠道、流式、分组及模型身份稳定排序，不依赖 MySQL 8 才支持的窗口函数。
- `issues` 切换 `view=types|channels|models` 并按 `issue_type` 下钻；`errors` 切换 `view=errors|channels|models|matrix`，使用 `fingerprint` 和/或 `channel_ids` 互查。稀疏矩阵按命中的指纹与渠道单元分页，未返回单元不是零。`error-trend` 返回相同筛选的时间分布。`failures` 支持 `fingerprint`、`issue_type`、`q`、`stream` 和 `classification=unclassified`。
- 过滤仍使用稳定分组 code 和模型哈希；名称单独返回。范围为返回的 Unix 秒 `[start_timestamp,end_timestamp)`，按配置的桶粒度对齐。新接口查询宽度同时受保留期、31 天和 20000 个桶限制。报错聚合省略结束时间时使用过两倍刷写间隔的完整桶；显式结束时间仍沿用原规则。翻页和明细应复用响应边界。

### 报错分母

- `failure_share` 是当前错误次数除以同基础筛选下的全部终态失败或取消数。
- `error_share` 是该错误在所选实体内的次数除以同基础筛选下该错误的已分类记录数，未声称覆盖未记录的流量。
- `channel_incidence_rate` 是该渠道或渠道模型组合的错误次数除以相同基础筛选下的全部渠道尝试。错误指纹、问题类型、搜索和其它诊断筛选不改变分母。只在有单一渠道或按渠道聚合时提供。
- `coverage.complete` 仅指已持久化数据完成对账，不代表外部网关或未采集流量的绝对完整性。对账要求两个来源处于同一读取快照、同一对齐范围、在保留期内、全为新版尝试并已过刷写缓冲、无已知采集缺口；除总量外，还核对各桶、渠道、分组、两种模型身份、流式标记、来源和数据起源。任何一项无法确认时，错误次数仍是已保存事件数，精确全量比例返回 `null`。

## 采集与迁移

- 终态渠道尝试是性能和错误的统计单位。上游调用和最终请求保持独立，只有成功且完成结算的渠道尝试携带输出用量。
- 流式计时从识别到首个文本片段开始，到同一上游响应协议完成结束，涵盖共用扫描器上的兼容 Chat/Completions、Responses、Anthropic Messages、Gemini 文本候选。通过 `[DONE]`、协议完成事件或所有已观测候选显式终态后的 EOF 判断完成。角色、思考、心跳、工具参数和用量帧不作为首字。专用非 SSE 路径、不能证明配对的多调用尝试、混合媒体及超过 64 KiB 的帧不推断生成速度。
- 速度只聚合成功、正输出且正时长的配对事实：`SUM(配对输出 Token) / SUM(配对毫秒) * 1000`。缺计时、未达到毫秒精度的成功样本仍保留原有结算输出量。非流式只保留用量、成败与总耗时，`nonstream_tps` 字段返回 `null`，历史同名排序参数按尝试量处理。旧接口的 TTFT 保持兼容，新视图只使用从尝试开始到首个真实文本片段的 TTFT，不用响应头替代。
- 候选量为结算后成功且有正输出量的流式样本，其中的未配对样本计入 `missing_timing`；未结算、输出量为零分别计为 `missing_usage`、`no_output_tokens`，不属于候选分母。新版计数不齐时覆盖返回 `null`，即便存在少数可用速度值也不参与正式排名。
- 报错分组读失败事件库，使用稳定事件 ID 去重，并与同过滤条件下尝试桶的终态失败数对账。记录过期、异步写入、保留或采集缺口会使精确比例不可用。只返回规范化的脱敏错误摘要，查询仅对管理员开放。
- 指纹使用版本化 SHA-256，包含结构化错误码、责任归因、失败阶段、终态、真实上游状态和有界消息模板；归一化请求 ID、UUID 和时间戳等动态字段。持久化和返回的可读摘要只包含稳定中文标签、允许的错误码及允许的真实原文前缀；任意上游或用户原文不返回。相似词不分类，未知 429 不自动当作限流。上游状态 `present=true,code=0` 明确表示无 HTTP 响应；HTTP 200 之后的流中断不是成功完成。
- 每进程每小时最多收录 `max_error_fingerprints_per_hour=4096` 种指纹。超过上限的新指纹不进入具体报错聚合；脱敏明细与问题类型仍保留，并计入未分类数、返回 `fingerprint_cardinality_limit` 原因。不同进程不竞争写同一指纹目录，重启后上限从新进程计。
- 迁移为已有日志库表增加字段与有界索引。旧桶中的新计数为零，旧失败记录的指纹及流式状态未知。滚动部署时用新增采集覆盖标记显示混合数据，不回填生成计时或报错指纹。

## 健康规则

配置位于 `channel_metrics_setting.*`，启动时读取归一化设置。默认近 `health_window_minutes=30` 分钟对照此前 `health_baseline_hours=24` 小时，当前 `health_minimum_samples=30`，基准 `health_baseline_minimum_samples=100`；判断及正式速度榜要求 `health_minimum_coverage=0.8`。

- 质量成功率低于 `health_success_attention=0.99` 需关注，低于 `health_success_abnormal=0.95` 异常。分母只包含适用的渠道尝试，不把客户端取消、用户额度和网关错误计成渠道失败。
- 流式速度相比同渠道、同分组、同模型与同流式设置的历史值下降至少 `health_speed_drop_attention=0.30` 需关注，至少 `health_speed_drop_abnormal=0.50` 异常。
- 首字等待达到历史的 `health_ttft_ratio_attention=2` 倍且不少于 `health_ttft_ms_attention=2000` 毫秒需关注，达到 `health_ttft_ratio_abnormal=3` 倍且不少于 `health_ttft_ms_abnormal=5000` 毫秒异常。
- 样本或覆盖不足不判正常。如果其它证据已满足异常或关注规则，保留这些原因；跨模型只汇总最严重的有效等级，不混合速度。任何规则不改变调度或配置。

## 验证范围

使用 Gin 与 SQLite 验证管理员权限、分组稳定身份、模型与渠道聚合、时间边界、空值和覆盖率、错误比例及分页。使用采集与持久化测试验证协议终态、输出配对和批次重试去重。数据库查询只使用 SQLite、MySQL 5.7.8 与 PostgreSQL 9.6 共同可用的聚合、连接和分页能力。

`TestChannelObservabilityPagesDoNotQueryPerEntity` 对真实 SQLite 查询计数，比较 1 项和 100 项的模型页、渠道健康页，验证查询次数不随实体数线性增加，同时断言跨分组同名模型、内层分页总数、空页和健康证据归属。实际 MySQL/PostgreSQL 连接验证仍不在本轮覆盖内。
