# .397 模型调用分析 404 修复发布

## 版本范围

版本 `v1.0.0-rc.10.1.10.397` 基于 `custom-main`，包含：

- Default 管理员「模型调用分析」配额数据请求改用后端注册的尾斜杠路径 `/api/data/`。
- 后端同时注册 `GET /api/data` 与 `GET /api/data/`，沿用 `AdminAuth` 和 `GetAllQuotaDates`，兼容旧页面与外部调用方。
- Default API 契约测试、后端路由回归测试及问题记录。

实现与验证细节见[Default 模型调用分析 404 修复](23_dashboard_data_root_404.md)。

## 正式发布记录

- PR [#467](https://github.com/moeacgx/NewAPI-Mao/pull/467) 合并到 `custom-main`，合并提交 `d747b2521630dd779700d64fbc19cf962ed50f07`；CI 的 Backend vet, build, and test 与 Frontend typecheck and test 均通过。
- 附注标签 `v1.0.0-rc.10.1.10.397` 指向该提交。GitHub Actions `Release (Linux)` run `51163309701`、`Publish Docker image (Multi-arch)` run `51163309722` 均成功。
- Linux Release 资产：
  - `new-api-v1.0.0-rc.10.1.10.397`（163,807,495 字节）SHA-256 `6c700af3b475a631de7f94520c709b3cb043ac29f454f20b882cbd743613ad47`。
  - `new-api-arm64-v1.0.0-rc.10.1.10.397`（158,335,239 字节）SHA-256 `34479ccbd9e612b46ba329fabf746dc0b30fa26dd9d9daed8e6fe40acbafc5ca`。
  - `checksums-linux.txt`（198 字节）SHA-256 `84e43438ec1a78c5369d6d1f79ce199beba454d5574b3894e8eceb897de7717f`。
- GHCR 多架构镜像标签 `v1.0.0-rc.10.1.10.397` 固定摘要 `sha256:1d65cc6e0017fdbedecc3803fe28c00792571f86fa380419ff72559b3b2fde61`；镜像标签 `version=v1.0.0-rc.10.1.10.397`、`revision=d747b2521630dd779700d64fbc19cf962ed50f07`，镜像 ID 与固定摘要一致。

## maolaoapi 生产更新记录（2026-12-22 UTC）

- 主机 `OVH | NEWAPI`（CloudSSH serverId 63），Compose 项目 `maolaoapi-ovh`，配置文件 `/apps/maolaoapi/docker-compose.json`。
- 更新前备份 `/apps/maolaoapi/backups/pre-maolaoapi-397-20261222T203555Z`（0700，共 933M）：包含 compose、容器快照、五个容器 inspect、`.396` 镜像 inspect、三个端口状态快照、`db.dump`（977,908,365 字节）、`db.toc`（1,212 项 TOC）、`SHA256SUMS` 与 `BACKUP_OK`；哈希校验通过，备份状态快照均记录 `.396`。
- Compose 仅将三个应用服务镜像标签从 `maolaoapi-local:v1.0.0-rc.10.1.10.396` 改为 `maolaoapi-local:v1.0.0-rc.10.1.10.397`，JSON 差异 6 行；更新后 Compose SHA-256 为 `48f41c5d5742978126441c5bfe033996a46ce4e2f8eaae759c3c5e76dc06be33`。
- 按主节点优先顺序更新（同一镜像 ID `sha256:1d65cc6e0017fdbedecc3803fe28c00792571f86fa380419ff72559b3b2fde61`）：
  - `maolaoapi`：容器 ID `6bcbdb99e80789005ec193234a375a99f761e2dcb2f3e1f09132181248b326df` → `34767fffb5cdc110496a11800f33cb731fd60442967417a3ee6ec7a982062eb7`，启动时间 `2026-12-22T20:47:11.446338827Z`。
  - `maolaoapi-slave-1`：容器 ID `28190e4885ae830bb0ff6fd1f6503012eed6d89eac0fad0b279a887011acae66` → `c138c97ee13fa721495f9cf0ffb6fd909231af7ace6deae8f358323dcd142921`，启动时间 `2026-12-22T20:47:53.891582251Z`。
  - `maolaoapi-slave-2`：容器 ID `210340f4f6bb451e655a2be2322c4b93405c5465ed12a13aae87b8643361882a` → `3b05bb850d81659acd63a15e50ad234ba0d9e87657f72d6f1fb485ffbae2ec5d`，启动时间 `2026-12-22T20:48:35.906903413Z`。
- 验收：三个应用容器均 `healthy`、重启次数 0，版本 `.397`、revision `d747b252...`；三个回环端口与公网 `https://maolaoapi.com/api/status` 返回 `.397`、主题 `default`、系统名 `MaoLaoAPI`；首页 7 个静态 JS/CSS 资源均 200；未登录访问 `/api/data`、`/api/data/`、用户信息、数据库配置与 `POST /api/database/compact` 均 401；三个应用容器启动日志无 panic/fatal/migration 失败标记。
- 浏览器验收：在已登录 Chrome 打开线上 Default `/dashboard/models`，统计卡片、消耗分布和模型调用分析图表均加载出数据；网络记录显示 `GET /api/data/?...` 返回 200，页面无 404 提示。
- 边界：`maolaoapi-postgres`、`maolaoapi-redis` 的 ID、镜像、运行状态、启动时间与重启次数未变；同主机其余 30 个容器 ID 与镜像未变。本次未执行数据库迁移，也未修改后端业务逻辑、计费、鉴权规则或 Classic 模板。
- 运维注意：继续使用空 `DOCKER_CONFIG` 匿名拉取公共 GHCR 镜像；既有主机 GHCR 凭据仍会返回 `denied`。

## 回退方式

- 应用镜像可回退为 `maolaoapi-local:v1.0.0-rc.10.1.10.396`（镜像 ID `sha256:130d75bfd193a72966771eb13e93db939f750c6f1179aa7650f6bf01ab4e6c6b`）；将备份目录中的 `docker-compose.json` 恢复到 `/apps/maolaoapi/docker-compose.json`，再按 `maolaoapi`、`maolaoapi-slave-1`、`maolaoapi-slave-2` 顺序执行 `docker compose -p maolaoapi-ovh -f /apps/maolaoapi/docker-compose.json up -d --no-deps <service>`。
- 本版本无数据库结构与数据变更，应用回滚不要求恢复数据库备份。
