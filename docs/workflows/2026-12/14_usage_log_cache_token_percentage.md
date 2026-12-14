# 使用日志缓存 Token 百分比

## 目标

Default 使用日志的 Token 列在现有输入/输出与缓存读写数字旁显示缓存读取占总输入 Token 的比例。

## 数据契约

- 普通使用日志以 `logs.prompt_tokens` 表示输入 Token；缓存读已包含于该值。
- Claude/Anthropic 结算日志的 `logs.prompt_tokens` 是未缓存输入。只有 `other.usage_semantic=anthropic` 或兼容 `other.claude=true` 能明确分离语义时，才把它与缓存读取、缓存写入合计作为输入总量。
- 对任一语义，若 `other.input_tokens_total` 存在且有效，它优先作为输入总量；分离语义同时校验该值与未缓存输入、缓存读写之和一致。
- `other.cache_tokens` 表示缓存读取（cache read）Token，是比例分子。
- 写入优先使用有效的规范化 `other.cache_write_tokens`；否则从 `other.cache_creation_tokens` 与 5m/1h 拆分之和中取较大值（有拆分时）。这些写入只计入分离语义的输入总量，不计入分子。
- 普通输入比例为 `cache_tokens / input_total * 100`；分离输入为 `cache_tokens / (prompt_tokens + cache_tokens + cache_write_tokens) * 100`。输出不参与分母。

## 显示边界

Token 用量行（输入或输出非零）始终为缓存读量保留徽标位置；字段缺失、非法非负安全整数、分母为零/未知或数据互相矛盾时显示 `—`。仅当读取明确记录为零且输入总量为正时显示 `0%`。百分比不钳制；读量超过总输入时视为异常显示 `—`。仅缓存读取或写入存在的行保留展示，不被输入/输出均为零的早退吞掉。写入显示与占比使用同一规范化写入总量：优先有效 `cache_write_tokens`，否则在创建总量与 5m/1h 拆分同时存在时取较大值。

Default 桌面表格和窄屏卡片共用同一计算函数；Classic 未修改，因为本任务仅针对 Default 使用日志表格。

## 验证边界

完成源码静态核对，确认字段来源、公式、未知态和响应式换行容器。未运行浏览器、服务、生产接口或真实用户日志验收。
