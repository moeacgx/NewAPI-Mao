# .395 在线一键还原与在线压缩超时重试发布

## 版本范围

版本 `v1.0.0-rc.10.1.10.395` 基于 `custom-main`，包含：

- 数据库管理「备份历史」的 Root 在线一键还原：R2 恢复点校验、临时 Schema 写入、跨节点维护门禁、PostgreSQL 表切换、Redis 与进程内缓存刷新；仅支持主库与日志库共用同一 PostgreSQL 数据库。
- 在线压缩修复：`pg_repack -T 300`，超时/锁冲突最多重试 3 次，PostgreSQL 12+ 精确取消目标表冲突 autovacuum，失败表继续留在 `compact_pending`。
- Default 与 Classic 共用的数据库管理界面、15 份语言包和开发文档。

实现与验证细节见[数据库在线一键还原与压缩超时重试](22_database_online_restore.md)及 [database-management.md](../developer/database-management.md)。

## 正式发布记录

- PR [#465](https://github.com/moeacgx/NewAPI-Mao/pull/465) 合并到 `custom-main`，合并提交 `6f56ae5e5c6534f775824fe42109d1cc5ade3a73`；CI 的 Backend vet, build, and test 与 Frontend typecheck and test 均通过。
- 附注标签 `v1.0.0-rc.10.1.10.395` 指向该提交。GitHub Actions `Release (Linux)` run `50939942955`、`Publish Docker image (Multi-arch)` run `50939942930` 均成功。
- Linux Release 资产：`new-api-v1.0.0-rc.10.1.10.395` SHA-256 `63c92d9766cbf872650e9a91d2424ca094a647e46a4f1b67829c9ba0e6bc37eb`（163,807,495 字节）；`new-api-arm64-v1.0.0-rc.10.1.10.395` SHA-256 `ed7365c8e8b6fee955f12e1e8bd10a07cdee368cabbd4f5233d6394be6bf2a7f`（158,335,239 字节）；`checksums-linux.txt` SHA-256 `529600f0886e9fb3e657b123a6f61e689b3c0765ca19293401b37f4efedad8ba`。
- GHCR 多架构镜像标签 `v1.0.0-rc.10.1.10.395` 固定摘要为 `sha256:cf5245d274638b6b07c8b6bed89801d815e1d78f32b99479f28ee8ffe0cf68a1`；镜像标签 `version=v1.0.0-rc.10.1.10.395`、`revision=6f56ae5e5c6534f775824fe42109d1cc5ade3a73`，镜像内 `pg_repack 1.5.3`。

## maolaoapi 生产更新记录（2026-12-22 UTC）

- 主机 `OVH | NEWAPI`（CloudSSH serverId 63），Compose 项目 `maolaoapi-ovh`，配置文件 `/apps/maolaoapi/docker-compose.json`。
- 更新前备份位于 `/apps/maolaoapi/backups/pre-maolaoapi-395-20261222T0055Z`（0700），包含 compose、容器 inspect、状态快照、`db.dump`（`pg_restore --list` 共 1,212 项 TOC）、`data.tar.gz` 和 `SHA256SUMS`，备份哈希与 TOC 校验通过。
- 按主节点优先顺序更新：先更新 `maolaoapi`，再依次更新 `maolaoapi-slave-1`、`maolaoapi-slave-2`；Compose 仅将三个应用服务镜像标签从 `.394` 改为 `.395`，更新后 Compose SHA-256 为 `7ed668cd2c94f8b4cadeff5539dbb9e085a353e220c1b9127e7570dc1b3c4492`。
- 容器变更（完整 ID 与启动时间）：
  - `maolaoapi`：`5c1c8fdf4edb7385e8863886ceb73e9346b39631a805be7a1685d718404bdb4c` → `e79a4d5ceda98c30ffa2849b3d1aacd40c483697f6bef6d8c153a3a7a9edb2df`，启动时间 `2026-12-21T22:50:37.590495092Z` → `2026-12-22T01:07:43.246245292Z`。
  - `maolaoapi-slave-1`：`af4e43cc06517639681ed7fa12aa675f4285d3f38d246d495521958d04eaec52` → `2140520138cb65703ce8e4b0f76a979635345bac19591d5814dd6a7f3193fd47`，启动时间 `2026-12-21T22:52:27.088449083Z` → `2026-12-22T01:08:48.720206921Z`。
  - `maolaoapi-slave-2`：`17bc79fc5be6a921b841ebd7ff81cca477b66af0386371ca288cb74e46d41730` → `ccac13e242b242b06b9e0f36ddcf07685ccf08dbc9246b22afb06cf4fbbabd7f`，启动时间 `2026-12-21T22:53:44.727089801Z` → `2026-12-22T01:09:29.346486976Z`。
- 验收：三个应用容器均 `healthy`、重启次数 0，镜像 ID 为 `sha256:cf5245d274638b6b07c8b6bed89801d815e1d78f32b99479f28ee8ffe0cf68a1`，版本 `.395`、revision `6f56ae5e...`；三个回环端口与公网 `https://maolaoapi.com/api/status` 返回 `.395`、主题 `default`、系统名 `MaoLaoAPI`；首页 7 个静态 JS/CSS 资源均 200；未登录访问用户信息、数据库配置/状态与 `POST /api/database/compact` 均 401；启动日志无 fatal/panic/migration failure 标记；每个应用容器 `pg_repack --version` 为 1.5.3。
- 边界：`maolaoapi-postgres`、`maolaoapi-redis` 的容器 ID、镜像与启动时间未变；同主机其余 30 个容器未变。线上尚未配置 R2 凭据和恢复点，在线一键还原按钮在配置 R2 并生成快照前不可用；尚未执行真实 R2 在线还原。

## 生产在线压缩重试验收

- 部署后以与数据库管理页「在线压缩」相同的手动 `database_compact` 任务重试（任务 `systask_manual395compact_20261222011103`，2026-12-22 01:11 UTC）成功。
- 结果：`tables=["logs","tasks","quota_data"]`，释放 `7,585,087,488` 字节；`logs` 占用由约 12 GB 降至 5,061 MB；`compact_error` 清空，`last_compacted=7,585,087,488`；`user_ip_records` 小于 8 MiB 阈值，保留在待处理集合中。
- 回退应用镜像为上一版 `maolaoapi-local:v1.0.0-rc.10.1.10.394`（镜像 ID `sha256:9dc6c0e2bb894a001acc9d2fc494cfaed685dfeb40bfcb13df3c78d357d4064e`）；应用回滚不要求恢复数据库。
