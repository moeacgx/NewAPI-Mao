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
