# 数据库在线空间回收（pg_repack）

## 目标与根因

自动清理按保留期删除记录后，PostgreSQL 仅把行空间标记为可复用，表文件不会自动缩小。zzapi 清理 953,285 行后数据库仍为约 12 GB，其中 `logs` 表 10.2 GB 只有 24 行；手动执行 `VACUUM FULL` 耗时约 13.6 秒并短暂独占 `logs` 表，数据库缩到 2,359 MB。

本次为数据库管理增加在线空间回收：

- PostgreSQL 使用 `pg_repack` 在线重建清理涉及的表，保留服务在线，只在开始和结束时短暂加锁。
- 自动清理成功且至少删除一行时，在距上次在线压缩满 24 小时后自动入队 `database_compact`；清理调度会等待在线压缩完成。
- Root 可在 Default 与 Classic 的清理页签查看上次压缩时间、释放空间、排队/执行状态和错误，并手动触发在线压缩。
- MySQL、SQLite、ClickHouse 不执行在线压缩；接口返回明确错误，页面提示仅支持 PostgreSQL。

## 数据与接口契约

- `database_management` 表由 GORM AutoMigrate 增加 `last_compact`、`last_compacted`（释放字节数）、`compact_error` 三列，不修改已有字段与数据。
- 新系统任务 `database_compact` 由主节点任务调度器执行，白名单表为日志库 `logs` 和主库 `tasks`、`midjourneys`、`quota_data`、`user_ip_records`；单表小于 8 MiB 跳过；任务超时 2 小时。
- `POST /api/database/compact` 使用 Root 鉴权，不要求请求体；非 PostgreSQL 或清理任务进行中时拒绝。同类压缩任务活跃时返回冲突提示。
- `GET /api/database/status` 增加 `last_compact, last_compacted, compact_error, compact_status, compact_supported`。`compact_status` 为 `pending` / `running` 时页面高频轮询。
- `pg_repack` 连接参数从 `SQL_DSN`（日志独立库使用 `LOG_SQL_DSN`）解析，密码仅通过子进程 `PGPASSWORD` 环境变量传递，不进入命令行参数或错误文本。
- 执行参数使用 `-D`（不终止冲突会话）和 `-k`（跳过客户端超级用户检查，使用扩展与表属主权限）。执行前检查 `pg_repack` 扩展目录和 `repack.version()` 是否可用。

## 依赖与部署

- 应用 Dockerfile 新增 `builder-repack` 阶段，从 `reorg/pg_repack` 的 `ver_1.5.3` 标签下载并校验 SHA-256 后编译客户端，运行时镜像安装 `libpq5` 并复制 `/usr/local/bin/pg_repack`。本地与远端最终镜像需实际构建验证。
- 目标 PostgreSQL 必须安装并创建与客户端同版本的 `pg_repack` 扩展（1.5.3）。zzapi 数据库当前只有旧扩展目录记录，`zzapi-postgres` 容器缺少扩展库文件；部署时需要先补 PostgreSQL 服务端扩展文件并重启或重建数据库容器，或在维护窗口验证扩展调用。未验证前不能宣称 zzapi 已支持在线压缩。
- 旧应用镜像不会识别新状态字段，但可安全读取新增三列；回滚应用不要求恢复数据库，也不会删除已创建的 PostgreSQL 扩展。

## 验证记录

- 后端：`gofmt`、`go build ./model/ ./service/ ./controller/ ./router/`；新增单元测试覆盖 PostgreSQL URL/关键字 DSN 解析、密码仅进入环境变量、扩展版本和服务支持范围。
- 前端：Default 与 Classic 共用 `web/shared/database-management` 组件和 15 份语言包（Default 7 个、Classic 8 个）新增 10 个键；Default 类型检查通过，新增 3 项在线压缩交互测试通过，Default 与 Classic 生产构建通过，Classic 语言包 Prettier 检查通过。
- pg_repack 构建阶段已在 zzapi 主机隔离镜像中验证，客户端 `pg_repack --version` 输出 `pg_repack 1.5.3`。

## zzapi 部署记录

- 提交 `960dafafef87afc34e87a6d78a235cb3c844657d` 已推送到 `kettu/r2`。
- 在 zzapi 主机本地构建镜像 `ghcr.io/moeacgx/newapi-mao:kettu-r2-960dafafef87`，镜像 ID `sha256:14e03462871e64df3a083ac44bf05bd374e31d0358278b5a29514b26c4d21a3b`，未推送 GHCR。
- 从 PGDG 下载 `postgresql-15-repack_1.5.3-3.pgdg13+1_amd64.deb`（MD5 `838a0de7d1c442aa8296cf904fe48da2`），只提取并复制 `pg_repack.so`、`pg_repack.control`、`pg_repack--1.5.3.sql` 到运行中的 `zzapi-postgres` 容器；未升级 PostgreSQL 包、未重启容器。`SELECT repack.version()` 返回 `pg_repack 1.5.3`。注意这些文件位于容器可写层，后续重建 `zzapi-postgres` 容器后需要重新安装或改为持久化镜像/挂载。
- 主节点 zzapi 先更新以触发 `database_management` 新增三列迁移，再更新 zzapi-slave-1 和 zzapi-slave-2。三个应用容器均 healthy、零重启，版本为 `kettu-r2-960dafafef87`，主题为 `default`；PostgreSQL 与 Redis 的容器 ID 和启动时间未变。
- 部署前备份位于 `/home/docker/zzapi/backups/kettu-r2-8a7802290a4a`；回退镜像为上一版 `sha256:1dee067af39cd347c5efe1a833b3c179c7edadd47182b50533eb7627f2ba1bbb`。
- 应用容器内 `pg_repack --version` 输出 1.5.3；以 `-N -D -k -t logs` 干跑连接真实数据库返回 `INFO: repacking table "public.logs"`。当前清理表白名单表均小于 8 MiB 阈值，因此尚未在 zzapi 触发实际表重建；下次清理删除数据且表达到阈值后按 24 小时冷却自动尝试。
- 公网 `https://zzapi.maolaoapi.com/api/status` 返回版本 `kettu-r2-960dafafef87`、主题 `default`；未登录访问用户信息与数据库管理接口均为 401。
