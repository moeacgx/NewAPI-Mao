# 数据库在线空间回收（pg_repack）

## 目标与根因

自动清理按保留期删除记录后，PostgreSQL 仅把行空间标记为可复用，表文件不会自动缩小。zzapi 清理 953,285 行后数据库仍为约 12 GB，其中 `logs` 表 10.2 GB 只有 24 行；手动执行 `VACUUM FULL` 耗时约 13.6 秒并短暂独占 `logs` 表，数据库缩到 2,359 MB。

本次为数据库管理增加在线空间回收：

- PostgreSQL 使用 `pg_repack` 在线重建清理涉及的表，保留服务在线，只在开始和结束时短暂加锁。
- 自动清理成功且至少删除一行时，仅针对本轮实际删除过的 PostgreSQL 白名单表，在距上次成功在线压缩满 24 小时后自动入队 `database_compact`；手动任务检查全部白名单表。
- Root 可在 Default 与 Classic 的清理页签查看上次压缩时间、占用净减少量、排队/执行状态和错误，并手动触发在线压缩。
- MySQL、SQLite、ClickHouse 不执行在线压缩；接口返回明确错误，页面提示仅支持 PostgreSQL。

## 数据与接口契约

- `database_management` 表由 GORM AutoMigrate 增加 `last_compact`、`last_compacted`（占用净减少字节数）、`compact_error`、`compact_pending` 字段，不修改已有字段与数据。
- 新系统任务 `database_compact` 由主节点任务调度器执行，白名单表为日志库 `logs` 和主库 `tasks`、`midjourneys`、`quota_data`、`user_ip_records`；单表小于 8 MiB 跳过；任务超时 2 小时。
- 清理与压缩共用系统任务 active key `database_maintenance` 和进程内维护锁。清理、旧日志清理与压缩不会并发执行；清理调度和手动入口均检查对方进行中的任务，前端在压缩活跃时禁用清理操作。
- `POST /api/database/compact` 使用 Root 鉴权，不要求请求体；非 PostgreSQL 或维护任务进行中时拒绝。同类压缩任务活跃时返回冲突提示。
- `GET /api/database/status` 增加 `last_compact, last_compacted, compact_error, compact_status, compact_supported`。`compact_status` 为 `pending` / `running` 时页面高频轮询；手动任务期间前端同步显示压缩中并隐藏旧错误。前端只在 `compact_supported === true` 时启用在线压缩。
- `pg_repack` 从 `SQL_DSN`（独立日志库使用 `LOG_SQL_DSN`）解析后重建 libpq 关键字连接串：保留标准 libpq 连接选项（SSL、`options`、多主机等），丢弃 pgx 专属/会话参数，拒绝重复参数和 `sslpassword`（避免私钥密码进入 argv）。密码仅通过子进程 `PGPASSWORD` 传递，子进程环境变量使用最小白名单；stderr 限制 4 KiB，读取时跨块匹配 `Skipping repack`/`Invalid index:`，持久化前统一脱敏。
- 每张表通过应用连接解析实际 Schema 与表身份，以带引号的限定表名执行并核查压缩前后占用；重建前后表缺失或占用无效不计为成功。使用 `-D`（不终止冲突会话）、`-k`（跳过客户端超级用户检查）。执行前核对客户端、扩展目录和服务端库版本一致；执行期间检查任务租约，超时/租约丢失优先发送 SIGINT 并保留 30 秒宽限，中断后检测 repack 临时对象并提示人工检查。
- 只有至少成功重建一张表才更新 `last_compact` 与 24 小时冷却；部分失败会更新冷却并记录错误，同时保留已成功表的释放字节；全部跳过/失败只记录 `compact_error`，不占用冷却。`last_compacted` 为成功重建表的占用净变化（多表增长抵扣，净增长记 0）。状态落库使用带任务租约 EXISTS 条件的原子更新；自动压缩的待处理表写入 `compact_pending`，在维护任务释放后继续尝试入队；系统任务 `log_cleanup` 也共用数据库维护 active key。

## 依赖与部署

- 应用 Dockerfile 新增固定摘要的 `builder-repack` 阶段，从 `reorg/pg_repack` 的 `ver_1.5.3` 标签下载并校验 SHA-256，编译到固定路径 `/out/pg_repack`，最终镜像安装 `libpq5` 并在构建时验证 `pg_repack --version`。
- 目标 PostgreSQL 必须安装并创建与客户端同版本的 `pg_repack` 扩展（1.5.3）。仅复制文件到运行中的容器可写层不持久，重建数据库容器需使用固定安装了扩展文件的镜像或挂载；首次部署前 zzapi 只有扩展目录记录，缺少扩展库文件。
- 新增列由主节点启动时迁移；滚动更新需先更新主节点并确认新列存在，再更新从节点。zzapi 首次部署已按此顺序执行。
- 旧应用镜像不会识别新状态字段，但可安全读取新增三列；回滚应用不要求恢复数据库，也不会删除已创建的 PostgreSQL 扩展。

## Codex 审查与修复

Codex 首次只读审查 `8a7802290..ff9675927` 提出 3 项 P1、6 项 P2、3 项 P3：

- P1 清理/压缩双向原子互斥 → 共用 active key `database_maintenance`、进程内维护锁、手动入口双向拒绝、清理调度等待压缩完成，前端压缩期间禁用清理。
- P1 pg_repack 强杀残留与租约 → 每表及落库前检查系统任务租约、SIGINT 取消和 30 秒宽限、残留对象检测提示、仅成功表更新状态。
- P1 连接参数与错误 Schema → 移除密码后的完整 libpq 连接串、按应用连接解析 Schema 并使用限定表名、SSL/多主机等参数保留。
- P2 子进程环境、错误脱敏、冷却/状态误报、释放字节误报、能力字段保护、自动目标选择、版本校验、扩展持久化 → 最小环境白名单、受限 stderr 与脱敏、仅成功重建更新冷却与字节、要求 `compact_supported === true`、自动仅处理本轮删除过的表并检测输出跳过、核对三处版本、规划持久化 Postgres 镜像。
- P3 Dockerfile 参数路径、任务期间前端状态、文档与测试口径 → 固定产物路径和镜像摘要、任务状态同步与隐藏旧错误、按实际覆盖范围修正文档。

Codex 二次复审又指出并已在工作区修复：

- P1 pgx/libpq 连接参数差异 → 重建规范 libpq 关键字 DSN，丢弃 pgx 专属参数、避免 URI `+` 重编码、拒绝重复参数；补充 `options` 空格与重复参数/`sslpassword` 测试，并在 zzapi 用关键字 DSN 干跑成功。
- P1 `sslpassword` 进入命令行 → 识别 URL 与关键字 DSN 中的 `sslpassword` 并明确拒绝；同时移除按密码子串误拒连接串的检查。
- P1 中断后残留检测使用已取消上下文 → 使用 `context.WithoutCancel` 加 10 秒超时独立检查，分别报告检测到残留、未发现或无法检查；租约失效时写同步日志。
- P2 部分成功丢失释放字节、租约与状态写入分离、清理后入队竞争、旧日志清理互斥、大表容量与扩展持久化、stderr 截断漏标记、文档口径 → 逐表累计释放字节、带任务租约条件的原子状态更新、`compact_pending` 持久化重试、`log_cleanup` 共用 active key、流式标记匹配、可持久化 Postgres 镜像方案与文档修正。

Codex 第三次复审指出并已继续修复：

- P1 待压缩恢复绕过冷却/重复重建 → 正常与恢复调度统一到 `schedulePendingDatabaseCompact`，统一检查 24 小时冷却、引擎、白名单与阈值；成功入队/压缩完成后从待处理集合移除，冷却期间保留；前端和调度心跳恢复；为冷却、待处理 CAS 添加测试。
- P2 待压缩丢失与长期无人恢复 → `compact_pending` 采用原始值 CAS 更新；主节点调度心跳调用压缩处理器 `Enabled()` 时恢复待处理任务；旧日志清理 `log_cleanup` 结束后触发恢复；压缩成功后从待处理集合移除已处理表。
- P2 libpq 参数白名单 → 移除当前 libpq 16.9 不支持的 5 个参数并对连接串中的出现明确拒绝；`servicefile` 提示改用 `PGSERVICEFILE`。
- P2 子进程环境继承 → 从 `PG*` 前缀改为显式白名单，排除 `PGHOSTADDR`、`PGSSLPASSWORD` 等；拒绝 `PGSSLPASSWORD`、`PGSSLNEGOTIATION`、`PGMINPROTOCOLVERSION`、`PGMAXPROTOCOLVERSION` 环境变量。
- P2 旧版自动压缩任务缺少目标表 → 通过 `input.Manual` 区分；自动任务缺少 `Tables` 时跳过并报错，手动任务保留全表白名单。
- P3 中断提示/跳过上下文 → 统一拼接残留报告，保存流式命中标记上下文，避免只展示普通 INFO。

Codex 第四次复审指出并已继续修复：

- P1 自动任务执行前复核冷却 → `executeDatabaseCompact` 取得维护锁后重新读取最新配置；自动任务若仍在 24 小时冷却内则不调用 pg_repack，将目标表重新并入 `compact_pending` 并返回跳过结果；手动任务不受冷却限制。
- P2 清理完成前持久化目标表 → `executeDatabaseCleanup` 保存清理结果后、`FinishSystemTask` 前，把实际删除过的 PostgreSQL 表写入 `compact_pending`；任务结束后统一由恢复调度判断冷却/大小/可执行性并入队，避免清理与写待处理之间重启丢单。
- P3 跳过上下文与 CAS 测试 → 流式命中时只保留标记附近窗口（前 100/后 200 字符）；新增过期 `compact_pending` CAS 失败保留新值、自动压缩执行入口冷却跳过并保留待处理表的回归测试。

Codex 第五次复审无 P1 阻塞，并提出 3 项 P2 已继续修复：

- 部分清理失败仍触发压缩 → 只有 `runDatabaseCleanup` 返回 `err == nil` 且删除数大于 0 才写入待压缩集合；清理异常时不启动重建。
- 写入待压缩记录失败只记日志 → `persistDeletedCompactTables` 返回错误并写入清理任务失败原因和 `cleanup_error`；冷却跳过时写待处理失败也返回任务错误。
- 入队后清除待处理记录与冷却回写竞争 → 入队时不再清除待处理集合；自动压缩任务取得维护锁并复核最新冷却后先认领（CAS 移除目标表）再执行，冷却跳过则保留；手动压缩成功后移除已处理表，消除快照清除覆盖新记录的问题。

Codex 第六次复审确认无 P1 并可提交；额外将压缩失败后的恢复改为仅由主节点调度心跳按间隔执行（失败任务结束时不立即再次入队），避免认领写入持续失败时形成无间隔重试循环；文档同步说明自动/手动压缩成功都会更新最近压缩时间与自动冷却，手动压缩不受冷却限制。

## 验证记录

- 后端：`gofmt`、`go build ./model/ ./service/ ./controller/ ./router/`；`service/database_compact_test.go` 21 项测试（libpq 关键字 DSN 规范化、URL 参数空格、关键字连接串、无效/重复/`sslpassword`/不支持参数/环境变量 DSN、命令参数与最小环境、错误脱敏截断、受限缓冲跨块标记、待压缩表解析、待压缩 CAS 增删、冷却判断、净变化、自动任务缺目标表、执行入口冷却跳过、限定表名、版本解析、数据库引擎支持）；`model/system_task_test.go` 共享 active key/租约归属 2 项与 `model/database_management_test.go` 租约原子更新/待处理 CAS 2 项测试通过。
- 前端：Default 与 Classic 共用 `web/shared/database-management` 组件和 15 份语言包（Default 7 个、Classic 8 个）新增 10 个键；Default 类型检查、5 项在线压缩交互测试和 lint（仅既有 warning）通过；Default 与 Classic 生产构建、Classic 语言包 Prettier 检查通过。
- pg_repack 构建阶段已在 zzapi 主机隔离镜像中验证，客户端 `pg_repack --version` 输出 `pg_repack 1.5.3`；完整应用镜像和 zzapi 二次部署已验证，见下方「zzapi 二次部署记录」。
- 尚未在隔离 PostgreSQL 中完成真实大于 8 MiB 表重建、持续并发 DML、超时中断、锁冲突跳过、SSL 特殊字符和多 Schema 同名表验收；当前 zzapi 清理表均小于阈值，未触发真实表重建。真实容量/收益判断与 PostgreSQL 扩展持久化仍需在二次部署前完成。

## zzapi 首次部署记录（修复前）

- 提交 `960dafafef87afc34e87a6d78a235cb3c844657d` 已推送到 `kettu/r2`。
- 在 zzapi 主机本地构建镜像 `ghcr.io/moeacgx/newapi-mao:kettu-r2-960dafafef87`，镜像 ID `sha256:14e03462871e64df3a083ac44bf05bd374e31d0358278b5a29514b26c4d21a3b`，未推送 GHCR。
- 从 PGDG 下载 `postgresql-15-repack_1.5.3-3.pgdg13+1_amd64.deb`（MD5 `838a0de7d1c442aa8296cf904fe48da2`），只提取并复制 `pg_repack.so`、`pg_repack.control`、`pg_repack--1.5.3.sql` 到运行中的 `zzapi-postgres` 容器；未升级 PostgreSQL 包、未重启容器。`SELECT repack.version()` 返回 `pg_repack 1.5.3`。这些文件位于容器可写层，后续需要持久化镜像或挂载。
- 主节点 zzapi 先更新以触发 `database_management` 新增三列迁移，再更新 zzapi-slave-1 和 zzapi-slave-2。三个应用容器均 healthy、零重启，版本为 `kettu-r2-960dafafef87`，主题为 `default`；PostgreSQL 与 Redis 的容器 ID 和启动时间未变。
- 部署前备份位于 `/home/docker/zzapi/backups/kettu-r2-8a7802290a4a`；回退镜像为上一版 `sha256:1dee067af39cd347c5efe1a833b3c179c7edadd47182b50533eb7627f2ba1bbb`。
- 应用容器内 `pg_repack --version` 输出 1.5.3；以 `-N -D -k -t logs` 干跑连接真实数据库返回 `INFO: repacking table "public.logs"`。当前清理表白名单表均小于 8 MiB 阈值，因此尚未在 zzapi 触发实际表重建。
- 公网 `https://zzapi.maolaoapi.com/api/status` 返回版本 `kettu-r2-960dafafef87`、主题 `default`；未登录访问用户信息与数据库管理接口均为 401。

## zzapi 二次部署记录（复审修复后）

- 提交 `3eaa4ca3a8fc76dcbe5f489e4626b1fda8e000f9` 已推送到 `kettu/r2`。Codex 第六次复审无 P1 阻塞，按建议补上压缩失败后仅由主节点调度心跳恢复（避免认领持续失败造成无间隔重试）并修正文档后提交部署。
- 在 zzapi 主机本地构建完整应用镜像 `ghcr.io/moeacgx/newapi-mao:kettu-r2-3eaa4ca3a8fc`，镜像 ID `sha256:044f9409ece7adaa26b139f3d340a6c519f35ea4ca6e6c9ae6587eb2084e67f4`，构建阶段验证 `pg_repack 1.5.3`。
- 制作持久化 Postgres 镜像 `zzapi-postgres:15-repack-1.5.3`（基于 `postgres:15`，内置 `pg_repack.so`、`pg_repack.control`、`pg_repack--1.5.3.sql`），并把 compose 中 `zzapi-postgres` 镜像行改为该标签；未重启当前 PostgreSQL 容器，后续重建会使用带扩展的镜像。`docker run` 校验镜像内三个扩展文件存在。
- 二次发布前核对无活跃维护任务；主节点 zzapi 先更新以自动迁移 `compact_pending`，确认新列存在后依次更新 zzapi-slave-1、zzapi-slave-2。三节点均 healthy、零重启，镜像 ID `sha256:044f9409ece7`，版本 `kettu-r2-3eaa4ca3a8fc`，主题 `default`；PostgreSQL 与 Redis 容器 ID/启动时间未变。
- 部署前备份位于 `/home/docker/zzapi/backups/kettu-r2-960dafafef87`；回退应用镜像为 `sha256:14e03462871e64df3a083ac44bf05bd374e31d0358278b5a29514b26c4d21a3b`。扩展表版本与服务端库均为 `pg_repack 1.5.3`。
- 公网 `https://zzapi.maolaoapi.com/api/status` 返回版本 `kettu-r2-3eaa4ca3a8fc`、主题 `default`；未登录访问用户信息、数据库配置与 `POST /api/database/compact` 均为 401。真实大于 8 MiB 表重建、并发写入、锁冲突、中断及多 Schema 验收仍待隔离环境完成。

## 生产超时重试修复（2026-12-22）

- maolaoapi 手工压缩 `logs` 首次成功（释放约 5.7 GB），清理删除 568 万行后再次压缩时 `logs` 被 `pg_repack` 超时跳过；此时默认等待时间只有 60 秒，且清理后的 autovacuum 长时间占用冲突锁。
- 修复后每张表使用 `-T 300` 并最多执行 3 次、每次间隔 10 秒；开始前取消目标表冲突 autovacuum，超时/锁冲突/`Skipping repack` 才重试，`Invalid index:`、残留对象或其他错误立即停止该表；失败表保留在 `compact_pending`。
- 已补充命令参数和失败分类测试；部署 .395 后手动压缩重试成功（任务 `systask_manual395compact_20261222011103`）：`logs`、`tasks`、`quota_data` 重建完成，释放 7,585,087,488 字节，`logs` 降至 5,061 MB，`compact_error` 清空。详细记录见[在线一键还原与压缩超时重试](22_database_online_restore.md)和[.395 发布记录](22_release_395.md)。
