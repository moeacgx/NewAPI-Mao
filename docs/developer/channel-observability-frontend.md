# 渠道可观测性前端（事项 135）

健康概览及模型/渠道交叉明细展示缓存读取、写入与 Token，徽标的分母为有有效读取记录的对应输入量。历史或缺失记录不纳入配对，覆盖数量随统计范围展示；两个模板使用同一原生组件与数据契约。

事项 327：两套入口共用影响分析与双向明细，按返回时间边界冻结翻页；健康、模型、故障、错误、失败事件、操作矩阵和速度采用各自视图。活跃探测单独读取渠道，只有显式操作才发起测试。检查短屏滚动、交叉明细返回与并发请求隔离。

本专题记录 `channel-quality` 内置扩展与 Default/Classic 两套模板在渠道可观测性改版中的
前端契约。后端采集、聚合和 HTTP 契约见后端专题；本文件只说明前端如何消费这些接口。

## 数据来源与组件位置

- 实际入口：`extension/builtin/channel-quality/public/native/default.mjs` 与 `classic.mjs`
- 可读源码：`web/src/features/channel-observability/`、`web/classic/src/pages/ChannelObservability/`
- 可复现构建：`extension/native-source/channel-quality/build.mjs`
- 统一接口：`/api/channel-analytics` 下的 `model-performance`、`performance-trend`、
  `impact`、`health`、`issues`、`errors`、`error-trend`、`failures` 及既有接口
- 速度监控：`/api/channel-analytics/speed-monitor/config`（Root PUT 保存配置）、
  `/speed-monitor/options`（分组、渠道、分组内模型选项）和 `/speed-monitor`（读取窗口行）

Default 由 `index.tsx` 组织健康概览、模型与渠道、故障分析、错误统计、原始失败记录、操作矩阵、活跃探测和速度监控；Classic 在 `index.jsx` 沿用 Semi UI。两者向 `web/shared/channel-impact.jsx` 注入宿主按钮和请求器。Default 单独绕过宿主 GET 合并，保留现有 TanStack 查询。影响面板默认实时中转；按页签调用分组汇总、双向卡片、分类对比、指纹矩阵、脱敏事件、多窗口和速度聚合。原有健康、趋势、状态码和监控配置各有独立口径。

`Report` 首次使用相对分钟数或明确起止时间，后续分页、排序和弹窗使用实际闭合窗口；矩阵多窗口用 `lock_end` 固定结束桶，超出保留期的列禁用，单格下钻传 `detail=1` 及该列锁定起止。错误矩阵行列独立分页，缺失格不当零；点击格保留实际分组/模型/渠道与指纹，详情可看错误计数趋势和原始脱敏样本。原始失败页同时筛状态来源、状态码、类型、阶段、流式和 outcome，状态分布和事件列表共用事件筛选和实际窗口。健康状态预筛模型卡片，模型详情和榜单按 `closed=1` 返回的起止进入失败记录，返回时保留原卡片。模型榜标明模型及渠道实际加载范围，渠道速度配置另保留 `/speed-monitor` 的 Root 编辑页；保存成功会刷新相邻面板快照。速度监控表在全量排序后分页。探测结果仅匹配当前测试模型，本次结果时间单独展示；已有 `test_time` 和 `response_time` 不能证明成功，标为未知。无测试时间且本次未测的渠道为未测。

## 原生扩展语言资源

- Default 原生页通过宿主 `react-i18next` SDK 映射取得宿主 `useTranslation()`，继续使用宿主加载的 `translation` 资源；原生 ESM 的 `channel-quality-sdk` 是打包模块命名空间，不是 i18next namespace。
- Classic 原生页通过 Classic SDK 映射取得同一宿主 `react-i18next` hook。Classic 的渠道可观测性源文件以中文文案作为 `t()` key，必须在七个 Classic locale 的 `translation` 字典中提供这些源 key 的值，才能随语言切换；健康等级由 `healthMeta` 返回 label key，渲染时同样必须经过 `t()`。
- 本地基线简中存在根级 `Health overview` 等键，宿主按 `translation` 查找时会错过；Classic 部分中文键的值为英文。按实际层级修正并逐项翻译通知事件。`web/scripts/sync-i18n.mjs` 自动选择键最多的词典，不从组件抽取，不能单凭同步报告确认源码覆盖。截图环境版本和语言切换未实测。
- 仅做本地静态资源存在性核对，未通过浏览器实际切换语言。

## 渠道速度与首字监控

- Default 与 Classic 的可读入口均包含速度监控页；Root 可以保存监控显示范围和阈值，其他具有渠道读取权限的管理员使用同一配置。
- 显示范围以稳定 `group_id` 绑定分组、以 `group_hash + model_hash` 隔离同名模型，或按渠道 ID 绑定；分组/模型名称只用于显示。组范围覆盖组内所有模型/渠道，避免逐条配置。
- `/speed-monitor` 使用最近闭合的告警均值窗口（默认 5 分钟）。输出速度为窗口内合格生成 token × 1000 / 生成阶段毫秒总和；流式与非流式行分开，非流式标记端到端 token/s。首字只计算成功真实流式文本样本 `real_ttft_sum_ms / real_ttft_count / 1000`；响应头等待和一般 `ttft_ms` 不能冒充首字。
- 两项读数各自返回有效样本数、样本充足状态、窗口及更新时间。过期、不可证明、零分母或样本不足是未知，不按零值或绿色填充。
- 输出颜色边界默认 `<10` 红、`10–<25` 黄、`25–<50` 绿、`≥50` 深绿 token/s；首字默认 `<1` 深绿、`1–<2` 绿、`2–<5` 黄、`≥5` 红秒。颜色分界仅作显示。Root 配置的持续告警阈值独立保存在每条通知事件订阅，并可分别配置窗口、持续时长、最低样本、冷却与恢复订阅。
- 前端通过 native v1 Default SDK 的 Switch 和现有 UI 导出实现；Classic 使用独立 Semi UI 页面。原生资源必须由 `bun extension/native-source/channel-quality/build.mjs` 从源文件生成。

## 时间窗口

- 页面默认统计范围为最近 24 小时。`model-performance` 和 `performance-trend` 始终提交
  明确的 `start_timestamp`/`end_timestamp`，展示窗口与健康窗口分开。
- `/errors`、`/issues`、`/error-trend` 在每个窗口生命周期里只有**首次**主请求省略时间参数，
  由后端选择已结束且经过刷写缓冲的最近完整桶（窗口 W1）。接口返回实际
  `start_timestamp`/`end_timestamp` 后，前端把这对边界传给矩阵、渠道/模型分布、趋势和
  `/failures` 下钻；此后同一生命周期的所有主请求（包括切排序/问题类型/搜索后回到第 1 页、
  第 2 页回第 1 页、后台 refetch 和主请求重试）都复用 W1，不重新取当前时间。只有主动刷新
  或用户改时间/范围才会结束当前生命周期并重新取窗口（W2），新旧窗口不混用。
- `/health` 使用自身默认的近 30 分钟对照此前 24 小时窗口，不把 24 小时展示窗口当作健康
  证据；页面显示后端返回的 `health_window`。
- 所有时间按浏览器本地时区展示，并在页面标注当前显示时区。

### 窗口代次与旧响应

- 统计窗口与当前筛选/刷新代次绑定。代次变化时窗口同步失效，不依赖事后 effect 清理；
  旧代次的窗口不会进入新代次的请求参数。
- 只采纳当前代次且不属于 placeholder 的真实响应。快速从 B 切到 C 或响应乱序返回时，
  迟到的 A/B 不能锁定窗口，也不能覆盖 C 的真实边界。
- 新筛选请求未完成时若保留上一筛选卡片，页面显示明确的“正在按新筛选重新统计”过渡态；
  旧数据不可触发下钻，窗口文本也不回退显示旧边界。
- 默认 24 小时只有每个生命周期的首次主请求省略时间参数，拿不到后端真实边界前不下发矩阵、
  渠道分布、趋势和明细请求；W1 返回后，矩阵、结果榜、趋势、分页、下钻以及后续所有主请求
  （含第 1 页）统一复用 W1。显式时间筛选本身带边界，可以立即请求；刷新或改范围才换 W2，
  已取得的 W1 不会被带进新生命周期。
- Default 与 Classic 使用相同的代次语义；Classic 以 `queryKey + refreshKey` 作为代次键。

### 依赖请求顺序与操作归属

- 既有报错和表现面板主请求先行：默认 24 小时先发主列表请求（`/errors` 的 `view=errors`、
  `/model-performance` 第 1 页），拿到真实边界后再依次发矩阵、
  渠道卡、趋势和明细。Classic 不再把主请求与矩阵/类型放进同一个无时间参数的 `Promise.all`，
  避免两个请求各自被后端分配到不同的闭合桶。
- 主请求失败时只显示错误与“重试”；重试只重发主请求，主请求未返回前不发依赖请求，也不会
  用空参数发起明细查询。Default 的重试同样遵循 `enabled` 与 `windowReady`。
- 矩阵、渠道卡、覆盖率与总数按“筛选身份”保存；筛选或查询变化后旧矩阵渠道 ID、旧总数和
  旧卡片不会触发新请求。显式时间切换时同样成立。
- 分页、矩阵翻页、详情与加载更多在旧结果仍显示时禁用，并在处理函数内再核对归属；当前
  结果就绪后恢复正常翻页，不允许跳过未加载的第 1 页。
- 页码绑定完整列表身份（Classic 为 `generation|sort|issueType|query`，矩阵为
  `generation|issueType|query`；Default 为筛选/刷新/维度/排序/健康/搜索）。身份变化时在
  请求参数计算前就取第 1 页，不依赖事后 effect 回写，因此不会先发一条新筛选的旧页码请求。
  重置页码不重新取得统计窗口，W1 保持不变。
- 两端故障分析由 `/impact?view=groups&breakdown=1` 同时返回分布与全窗口影响；旧 `IssuesView` 不再挂载，`/issues` 接口保留兼容。
- Default 与 Classic 模型视图的“加载更多渠道”和详情都按“筛选/刷新/排序/维度/健康筛选/
  搜索 + 分组 code + 模型 hash”缓存，卡片 key、在途标记、分页与渠道列表同样使用该身份；
  请求携带被点击卡片的分组、时间窗口和主查询实际排序/健康/搜索参数。两个模板都传递
  AbortSignal，并以单调代次区分“同参数的上一轮请求”（A→B→A 的迟到结果不能写回）。响应必须
  按分组+模型完整身份匹配，不能取 `items[0]`；匹配失败也要结束该卡在途状态，不追加渠道、
  不推进页码，允许再次点击重试原页。请求按页累计合并并去重，连续加载第 2/3 页不会丢掉
  前一页，也不会把同一 `model_hash` 的其他分组或迟到响应混入当前卡片。
- 模型详情记录打开时的模型维度，趋势请求按维度提交 `model_dimension` 与对应的
  `requested_model_hashes`/`upstream_model_hashes`；切换维度或范围后旧详情失效，不能用
  请求模型哈希代替上游模型哈希。

## 比例、覆盖与空值

- 比例为 `0..1` 或 `null`；`null` 表示零分母、旧历史无分母或不可证明，不显示为 0，也不
  当作健康。
- 三种比例分别标明分母：`failure_share`（全部终态失败与取消）、`error_share`（该问题/错误
  在基本范围的已记录总数）、`channel_incidence_rate`（同范围该渠道全部尝试）。
- `coverage.complete` 只描述持久化尝试与分类记录在查询范围内的对账，不等同线上绝对无丢失。
  覆盖不全时显示“已记录子集”，精确全量比例保持 `null`。
- 触发指纹基数上限时显示 `fingerprint_cardinality_limit` 的中文解释：部分错误尚未归类，
  按报错分布可能不完整；该限制是每节点每小时的错误种类上限，不是错误发生次数上限。
- `issues` 保留已记录的问题类型计数，`errors`/`error-trend` 只聚合有指纹记录，两者总数可能
  不同；页面分别标注来源，不强行对齐。

## 矩阵、状态码与错误归因

- 错误×渠道矩阵是稀疏分页：只渲染接口实际返回的单元；未返回/未加载的格子显示“未加载/
  未知”，绝不填 0。矩阵单元格的 `error_denominator` 是该错误在完整窗口的已记录总数。
- HTTP 状态显示 `upstream_status_present/code` 的真实语义：
  - `present=false`：状态未知；
  - `present=true, code=0`：未收到 HTTP 响应，不显示“HTTP 0”；
  - `429`：限流或额度受限，二者按结构化信号分开统计。
- 动态错误摘要只按文本渲染，不使用 HTML；客户端取消、请求参数错误和归因不明不直接算作
  渠道故障，页面说明采集范围与归因边界。

## 健康与榜单

- 健康总览先给等级、原因和受影响模型，不提供不透明评分。健康规则阈值、样本门槛和覆盖
  门槛由后端 `health_reasons` 的 `metric`、`minimum_*` 字段解释，前端不硬编码所有指标都
  是 30 样本或百分比。
- 速度榜只在同一模型内比较渠道；流式 `stream_tps` 与非流式 `nonstream_tps` 分开。未达到
  `speed_rank_eligible` 的行仍可见，但归入“未参与排名”，不给名次或最快标签。输出总量榜
  独立展示。
- 趋势按 `performance-trend` 分页读取；页面显示“已加载 N / 总 N”，未加载段保持空白且不
  连线；筛选变化或卸载时取消旧请求，避免旧页污染新图表。

## 状态与旧宿主

页面分别处理加载、空、API 失败、数据不足、低覆盖和旧版本缺少新指标。缺少健康或模型表现
聚合时显示明确的“当前宿主/后端版本未提供”状态，不伪造绿灯或排名。旧宿主缺少原生 SDK
导出时入口显示“宿主版本缺少原生组件”，不白屏。

## 验证

```bash
# 前端
cd web
bunx vitest run src/features/channel-observability

# 原生入口与样式隔离
bun extension/native-source/channel-quality/build.mjs
node --test extension/channel_quality_group_names.test.mjs \
  extension/channel_quality_native_css_scope.test.mjs
```

已覆盖：三种比例与 `null`、错误归因与状态码语义、覆盖原因、健康门槛、趋势去重键、
默认 24 小时不强填 now、解析窗口复用、窗口代次隔离（旧 A 不进入 B、placeholder 不锁定、
快速 B/C 与乱序返回、刷新不携带旧边界）、主请求→实际边界→依赖请求顺序（初始、刷新、
失败重试）、矩阵与渠道卡的筛选身份隔离、旧数据翻页/下钻禁用、Classic 模型视图加载更多的
身份隔离与多页累计、稀疏矩阵未加载格、异名分组展示与 code 提交、原生入口真实导入、
CSS 作用域。真实浏览器、窄屏、真实生产接口和多节点未在本轮验证。
