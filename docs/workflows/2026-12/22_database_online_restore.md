# 数据库在线一键还原与压缩超时重试

## 目标与根因

- 数据库管理页原有 R2 备份只有离线 CLI 恢复入口，线上需要停机、手工停容器和重建数据库，不是傻瓜式操作。本次在「备份历史」增加 Root 可点击的「还原备份」，由应用完成任务校验、临时 Schema 写入、短暂停写切换和缓存刷新。
- maolaoapi 手工在线压缩 `logs` 曾成功一次；清理删除 568 万行后再次压缩时，`logs` 因等待锁超时被 `pg_repack` 跳过，错误为 `Skipping repack public.logs due to timeout`。任务结果仍记录了成功表的释放字节，`logs` 留在 `compact_pending`。原因包括默认 60 秒等待时间过短、清理后 autovacuum 长时间占用冲突锁，以及旧实现失败后不重试。

## 在线一键还原

- 新增 `database_restore` 系统任务，和备份、校验共用 `database_backup` active key 串行创建；与清理、在线压缩、`log_cleanup` 通过维护检查互斥并共用主节点进程内维护锁。
- 仅当主库与日志库共用同一个 PostgreSQL 数据库时开放；`POST /api/database/restore {version}` 由 Root 提交，其他引擎和独立日志库继续使用离线 CLI。
- 任务先按现有 R2 校验逻辑下载并检查恢复点，再在临时目录和临时 Schema 中建表、写入并核对行数与序列；此阶段站点保持在线。`GET /api/database/status` 增加 `restore_supported`、`restore_status`、`restore_task_id`，历史列表根据能力显示按钮。
- 切换前任务写入 `switching` 状态并记录旧表 Schema 名称，所有节点 watcher 进入维护门禁并等待 5 秒传播。普通 API 和代理请求返回 503（`Retry-After: 5`），保留静态页面、`/api/status`、数据库管理接口和系统任务轮询。切换完成后即使任务因断连或缓存失败结束，watcher 也会保持门禁，持续重试清理 Redis 和刷新进程内缓存，只有全部成功才解除。
- 在单个事务内锁定当前 Schema 的原表，将旧表移动到 `newapi_old_<时间>_<随机>` Schema，再把临时 Schema 中的新表移动到当前 Schema；`lock_timeout=30s`，失败回滚。随后断开其他数据库客户端连接、清空当前 Redis 数据库缓存，任务结束时各节点刷新渠道、选项、定价和授权策略缓存并解除门禁。
- 只替换快照范围内的业务表及其从属索引、约束、序列；未纳入还原的外部外键会阻止切换，`database_management`、数据库会话、系统任务等运行表保留。当前旧 Schema 保留供人工回退，旧版本旧 Schema 和遗留临时 Schema 后续清理。

## 压缩超时重试

- `pg_repack` 命令增加 `-T 300`，每个表最多尝试 3 次、间隔 10 秒；超时、获取锁失败、`Skipping repack` 才重试，`Invalid index:`、检测到 repack 残留对象或其他错误立即结束该表。
- 开始压缩目标表前在 PostgreSQL 12+ 通过 `pg_stat_progress_vacuum.relid` 精确定位并取消该表上仍在运行的 autovacuum，避免清理后 vacuum 与 `pg_repack` 的 AccessExclusiveLock 冲突；不终止普通业务连接，继续使用 `-D` 和 `-k`。
- 自动压缩任务不再执行前先移除待压缩表；成功后才移除已处理表，自动/手动失败表都会写回 `compact_pending`，其他成功表的释放字节继续记录。

## 验证记录

- 后端：`gofmt`、`go test ./model ./middleware ./router` 全量通过；`service` 数据库管理相关定向测试通过，包括 `TestPgRepackCommandUsesSanitizedDSNMinimalEnv`（断言 `-T 300`）、`TestCompactFailureRetryableDistinguishesTimeoutFromInvalidIndex`、`TestLimitedBufferTracksInvalidIndexAfterSkipMarker`、`TestDatabaseRestoreSupportedRequiresSinglePostgresDatabase`、`TestDatabaseRestoreTaskUsesBackupKeyAndNeverSchedules`、`TestStartDatabaseTaskRestoreValidatesSupportVersionAndTarget`；`go build ./...` 通过。
- 中间件：`TestDatabaseRestoreGuardTogglesMaintenanceResponses` 与 `TestDatabaseRestoreGuardAllowsAdminPollingAndStaticPages` 覆盖普通请求 503、静态/管理轮询放行、门禁关闭后放行。
- PostgreSQL 机制探针：在 maolaoapi 生产容器内使用临时 Schema 验证 GORM 事务 `SET LOCAL search_path` 建表、显式主键插入、`pg_get_serial_sequence` 与 `setval`，并回滚清理；`ALTER TABLE ... SET SCHEMA` 迁移序列的 SQL 事务验证成功。未改动业务表。
- 前端：Default 4 项在线还原交互/禁用/不支持/无凭据测试与 5 项压缩测试通过；`bun run typecheck`、受影响文件 oxlint、Default/Classic 生产构建通过；15 份语言包补齐 6 个键。
- 发布：PR #465 合并到 `custom-main`（`6f56ae5e5c6534f775824fe42109d1cc5ade3a73`），标签 `v1.0.0-rc.10.1.10.395`，GitHub Release 与 GHCR 镜像发布成功；GHCR 固定摘要 `sha256:cf5245d274638b6b07c8b6bed89801d815e1d78f32b99479f28ee8ffe0cf68a1`。
- maolaoapi 三节点已滚动更新至 `.395`，healthy、零重启，版本与公网状态正确，PostgreSQL/Redis 及同主机其余 30 个容器未变；部署前备份位于 `/apps/maolaoapi/backups/pre-maolaoapi-395-20261222T0055Z`。
- 部署后手动压缩重试成功（任务 `systask_manual395compact_20261222011103`）：重建 `logs`、`tasks`、`quota_data`，释放 7,585,087,488 字节，`logs` 降至 5,061 MB，`compact_error` 清空，`user_ip_records` 因小于阈值保留待处理。
- 线上尚未配置 R2 凭据和恢复点，因此尚未执行真实 R2 在线一键还原；首次使用前需先在数据库管理页配置 R2 并生成至少一份快照。详见[.395 发布记录](22_release_395.md)。
