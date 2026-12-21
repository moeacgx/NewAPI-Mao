# .394 数据库备份清理与在线压缩发布

## 版本范围

版本 `v1.0.0-rc.10.1.10.394` 基于 `custom-main`，纳入 `kettu/r2` 的数据库管理能力：

- 内置 R2 分层备份与离线恢复，按核心数据、滚动 24 小时用量窗口和每日配置分范围保存、去重和校验。
- 分类保留清理，共享系统任务 active key 与进程内维护锁，提供预览、自动清理、仅清理一次和清理状态展示。
- PostgreSQL 基于 `pg_repack` 的在线空间回收，自动/手动压缩、冷却与待处理记录恢复、客户端/扩展版本核对、租约保护和残留检测；Dockerfile 构建 pg_repack 1.5.3 客户端。
- Default 与 Classic 共用的数据库管理页面及 15 份语言包更新。

实现与验收边界见[数据库管理](../developer/database-management.md)和[在线空间回收记录](22_database_online_compaction.md)。

## 数据与升级边界

主节点启动时 AutoMigrate 新增 `database_management` 及其快照、清理相关数据结构，后续复审判定为 `database_management` 增加 `last_compact`、`last_compacted`、`compact_error`、`compact_pending`。备份与清理配置默认关闭，未配置 R2、未点击预览启用前不会自动执行备份或清理。

应用回滚不要求恢复业务数据库，也不删除已创建的数据库管理表和新增列；已执行的清理与压缩不可逆，回退前需保留备份并核对。PostgreSQL 在线压缩要求数据库已安装并启用同版本 `pg_repack` 扩展。

## 发布与验证

- 本地：Go 定向测试（含数据库管理及系统任务模型）、Default 前端 5 项压缩交互测试与类型检查、Default/Classic 生产构建、语言包与 Prettier 检查通过。
- Codex 多轮只读复审，最终确认无 P1 阻塞；修复了清理/压缩互斥、租约与原子落库、libpq 连接串转换、SSL 密码隔离、待处理任务冷却与恢复等问题。
- zzapi 已先行部署 `kettu/r2` 版本并验证 pg_repack 干跑、扩展版本、健康与回退边界；当前 zzapi 清理表均小于 8 MiB，尚未触发真实表重建。
- 本版本通过合并到 `custom-main` 后打附注标签 `v1.0.0-rc.10.1.10.394` 触发 Linux 双架构二进制与 GHCR 多架构镜像发布。
- maolaoapi 更新使用发行后的固定 GHCR 摘要，先备份，再确认主节点迁移后依次滚动三个应用节点，不重建 PostgreSQL 或 Redis。

## 正式发布记录

- PR [#464](https://github.com/moeacgx/NewAPI-Mao/pull/464) 合并到 `custom-main`，合并提交 `e52260a55f4bfef9f766192ad3dcee34bdd3056f`；PR 的 Backend/Linux verifier 与 Frontend tests 均通过。
- 附注标签 `v1.0.0-rc.10.1.10.394` 指向上述合并提交。GitHub Actions `Release (Linux)` run `50915164934`、`Publish Docker image (Multi-arch)` run `50915164688` 均成功。
- Linux Release 资产：`new-api-v1.0.0-rc.10.1.10.394` SHA-256 `2b48451f1416cd76d60ac95963b2b5cc66a173b0ba19a90f70dd1d144a351e90`（163,721,479 字节）；`new-api-arm64-v1.0.0-rc.10.1.10.394` SHA-256 `cc1f6cd34486061fb8da4a73c528601222ef8711c067339a4f1cdbebe65dd28b`（158,204,167 字节）；`checksums-linux.txt` SHA-256 `80ba693e48dd9b221d0d1aee6b3fd1ac74af610e6ce90ec851a1e6079284827f`。
- GHCR 多架构镜像标签 `v1.0.0-rc.10.1.10.394` 的固定摘要为 `sha256:9dc6c0e2bb894a001acc9d2fc494cfaed685dfeb40bfcb13df3c78d357d4064e`；镜像标签为 `version=v1.0.0-rc.10.1.10.394`、`revision=e52260a55f4bfef9f766192ad3dcee34bdd3056f`，镜像内 `pg_repack 1.5.3`。

## maolaoapi 生产更新记录（2026-12-21 UTC）

- 主机 `OVH | NEWAPI`（CloudSSH serverId 63），Compose 项目 `maolaoapi-ovh`，配置文件 `/apps/maolaoapi/docker-compose.json`。
- 更新前备份位于 `/apps/maolaoapi/backups/pre-maolaoapi-394-20261221T2248Z`（0700），包含 compose 原文件、容器 inspect 与状态、`data.tar.gz`（88,692,660 字节）、`db.dump`（1,584,355,330 字节，`pg_restore --list` 共 1,205 项 TOC）和 `SHA256SUMS`，备份哈希校验通过。部署前 PostgreSQL 为 15.18、`pg_repack` 扩展为 1.5.3、`database_management` 尚不存在、数据库维护任务为 0、数据库约占 22 GB。
- 使用独立匿名 Docker 配置按固定摘要拉取 GHCR 镜像并标记为 `maolaoapi-local:v1.0.0-rc.10.1.10.394`；未覆盖二进制，未重建 PostgreSQL 或 Redis。Compose 仅将三个应用服务的镜像标签从 `.393` 改为 `.394`，其余环境、端口、卷与依赖服务保持不变；更新后 Compose 文件 SHA-256 为 `6238268f9ecf2431df68bc52971e824341ea560e0e8e47278f9e1226d927f055`。
- 按主节点优先顺序更新：先更新 `maolaoapi`，确认 AutoMigrate 创建 `database_management` 表及 `last_compact`、`last_compacted`、`compact_error`、`compact_pending` 四列（当前 0 行，默认未启用）后，再依次更新 `maolaoapi-slave-1`、`maolaoapi-slave-2`。更新前确认 `database_cleanup`、`database_compact`、`log_cleanup`、`database_backup`、`database_verify` 无 `pending/running`；期间周期性 `channel_test` 不属于数据库维护任务，未阻塞更新。
- 容器变更（完整 ID 与启动时间）：
  - `maolaoapi`：`457c4bd93977272ac28d5f4ffd4d99506d2295961cd7f90bc837e1fbe4c9bee7` → `5c1c8fdf4edb7385e8863886ceb73e9346b39631a805be7a1685d718404bdb4c`，启动时间 `2026-12-19T23:27:05.66948781Z` → `2026-12-21T22:50:37.590495092Z`。
  - `maolaoapi-slave-1`：`54dbd09f7773e66b5ad7723cb26cf27e7fe23c3bc5ef3d1fe66165aa841a132c` → `af4e43cc06517639681ed7fa12aa675f4285d3f38d246d495521958d04eaec52`，启动时间 `2026-12-19T23:25:00.911961543Z` → `2026-12-21T22:52:27.088449083Z`。
  - `maolaoapi-slave-2`：`34718d690f13d1ee4b193e649f1df513dc248b105bab49414bba1b1a922275b8` → `17bc79fc5be6a921b841ebd7ff81cca477b66af0386371ca288cb74e46d41730`，启动时间 `2026-12-19T23:22:28.147907353Z` → `2026-12-21T22:53:44.727089801Z`。
- 验收：三个应用容器均 `healthy`、重启次数 0，镜像 ID 为 `sha256:9dc6c0e2bb894a001acc9d2fc494cfaed685dfeb40bfcb13df3c78d357d4064e`，版本标签 `.394`、revision `e52260a55...`。本机 18095/18100/18101 与公网 `https://maolaoapi.com/api/status` 均返回版本 `v1.0.0-rc.10.1.10.394`、主题 `default`、系统名 `MaoLaoAPI`；首页 200，页面引用的 7 个静态 JS/CSS 资源均 200；未登录访问 `/api/user/self`、`/api/database/config`、`/api/database/status` 与 `POST /api/database/compact` 均为 401；启动日志包含 `NewAPI-Mao v1.0.0-rc.10.1.10.394 started`，无 fatal/panic/migration failure 标记；每个应用容器内 `pg_repack --version` 与数据库扩展均为 1.5.3。
- 边界核对：`maolaoapi-postgres` 与 `maolaoapi-redis` 的容器 ID、镜像与启动时间未变；同主机其余 30 个容器的名称、镜像与容器 ID 均与部署前一致。本次未启用 R2 备份/清理配置，未触发清理、备份、压缩或真实表重建任务；应用回滚可恢复 `/apps/maolaoapi/releases/394/compose.before.json` 与原镜像 `maolaoapi-local:v1.0.0-rc.10.1.10.393`（镜像 ID `sha256:704568dfb8bb9498cf478844e9ffa2309b50954ea11585f6ae13e46c17f05f0b`），回滚不要求恢复数据库，也不删除已创建的 `database_management` 表或 PostgreSQL 扩展。
