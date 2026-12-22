# .396 操练场默认关闭可选参数发布

## 版本范围

版本 `v1.0.0-rc.10.1.10.396` 基于 `custom-main`，包含：

- Default 与 Classic 操练场所有可选参数默认关闭，仅在用户主动开启对应开关时发送请求字段。
- Default 参数开关迁移到 `playground_parameter_enabled_v2` 并清理旧存储键；Classic 配置增加 `parameterDefaultsVersion = 2`，旧配置加载时一次性重置开关为默认值并保留输入配置。
- 两套模板新增回归测试和开发记录。

实现与验证细节见[操练场默认关闭可选参数](23_playground_default_params.md)。

## 正式发布记录

- PR [#466](https://github.com/moeacgx/NewAPI-Mao/pull/466) 合并到 `custom-main`，合并提交 `b80da2313952be7a7af4baa974b3478eb60e9967`；CI 的 Backend vet, build, and test 与 Frontend typecheck and test 均通过。
- 附注标签 `v1.0.0-rc.10.1.10.396` 指向该提交。GitHub Actions `Release (Linux)` run `51025208378`、`Publish Docker image (Multi-arch)` run `51025208238` 均成功。
- Linux Release 资产：
  - `new-api-v1.0.0-rc.10.1.10.396`（163,807,495 字节）SHA-256 `e3c0692dc5909acd934353753ed4fe00e2107a5ac33fd2702a428d004d933c7c`。
  - `new-api-arm64-v1.0.0-rc.10.1.10.396`（158,335,239 字节）SHA-256 `20aa9843d1ce91c604e2c38ffc5568c921445cc38fd90b13156549af91a8d461`。
  - `checksums-linux.txt`（198 字节）SHA-256 `5dd110700a5271c4d4b1b76daa3f0ea7fef7830477cd5768a4e48ffdcd0b342c`。
- GHCR 多架构镜像标签 `v1.0.0-rc.10.1.10.396` 固定摘要 `sha256:130d75bfd193a72966771eb13e93db939f750c6f1179aa7650f6bf01ab4e6c6b`；镜像标签 `version=v1.0.0-rc.10.1.10.396`、`revision=b80da2313952be7a7af4baa974b3478eb60e9967`，镜像 ID 与固定摘要一致。

## maolaoapi 生产更新记录（2026-12-22 UTC）

- 主机 `OVH | NEWAPI`（CloudSSH serverId 63），Compose 项目 `maolaoapi-ovh`，配置文件 `/apps/maolaoapi/docker-compose.json`。
- 更新前备份 `/apps/maolaoapi/backups/pre-maolaoapi-396-20261222T094520Z`（0700，共 1.1G）：包含 compose、全部容器 `containers-before.txt`、三个应用容器和 postgres/redis 的 inspect、`.395` 镜像 inspect、三个端口状态快照、`db.dump`（1,125,225,153 字节）、`db.toc`（1,212 项 TOC）、`SHA256SUMS` 与 `BACKUP_OK`；备份哈希校验通过。
- Compose 仅将三个应用服务镜像标签从 `maolaoapi-local:v1.0.0-rc.10.1.10.395` 改为 `maolaoapi-local:v1.0.0-rc.10.1.10.396`，JSON 差异 6 行；更新后 Compose SHA-256 为 `32dceb19d54215479db94c6c5557239b693a7b4b50e75ac6bd68aedd6049924a`。
- 按主节点优先顺序更新（同一镜像 ID `sha256:130d75bfd193a72966771eb13e93db939f750c6f1179aa7650f6bf01ab4e6c6b`）：
  - `maolaoapi`：容器 ID `e79a4d5ceda98c30ffa2849b3d1aacd40c483697f6bef6d8c153a3a7a9edb2df` → `6bcbdb99e80789005ec193234a375a99f761e2dcb2f3e1f09132181248b326df`，启动时间 `2026-12-22T09:55:52.209672279Z`。
  - `maolaoapi-slave-1`：容器 ID `2140520138cb65703ce8e4b0f76a979635345bac19591d5814dd6a7f3193fd47` → `28190e4885ae830bb0ff6fd1f6503012eed6d89eac0fad0b279a887011acae66`，启动时间 `2026-12-22T09:56:42.886835047Z`。
  - `maolaoapi-slave-2`：容器 ID `ccac13e242b242b06b9e0f36ddcf07685ccf08dbc9246b22afb06cf4fbbabd7f` → `210340f4f6bb451e655a2be2322c4b93405c5465ed12a13aae87b8643361882a`，启动时间 `2026-12-22T09:57:34.70602973Z`。
- 验收：三个应用容器均 `healthy`、重启次数 0，版本 `.396`、revision `b80da231...`；三个回环端口与公网 `https://maolaoapi.com/api/status` 返回 `.396`、主题 `default`、系统名 `MaoLaoAPI`；首页 7 个静态 JS/CSS 资源均 200；新镜像内已包含 `playground_parameter_enabled_v2`；未登录访问用户信息、数据库配置与 `POST /api/database/compact` 均 401；三个应用容器启动日志无 panic/fatal/migration 失败标记。
- 浏览器核验：在已登录的 Chrome 打开线上 Default `/playground`，参数按钮角标为 0，页面加载时已清除旧存储键 `playground_parameter_enabled`；未发送新的真实模型请求。Classic 以兼容测试与生产构建为验证依据。
- 边界：`maolaoapi-postgres`、`maolaoapi-redis` 的 ID、镜像、运行状态、启动时间与重启次数未变；同主机其余 30 个容器 ID 与镜像未变。本次未执行数据库迁移，也未修改后端、计费、鉴权或上游协议。
- 运维注意：更新时主机已有 GHCR 凭据（用户名 `Nu11x1`）拉取公共镜像返回 `denied`；使用空 `DOCKER_CONFIG` 进行匿名拉取成功。后续发布可复用该方式，不要输出或提交凭据内容。

## 回退方式

- 应用镜像可回退为 `maolaoapi-local:v1.0.0-rc.10.1.10.395`（镜像 ID `sha256:cf5245d274638b6b07c8b6bed89801d815e1d78f32b99479f28ee8ffe0cf68a1`）；将备份目录中的 `docker-compose.json` 恢复到 `/apps/maolaoapi/docker-compose.json`，再按 `maolaoapi`、`maolaoapi-slave-1`、`maolaoapi-slave-2` 顺序执行 `docker compose -p maolaoapi-ovh -f /apps/maolaoapi/docker-compose.json up -d --no-deps <service>`。
- 本版本无数据库结构与数据变更，应用回滚不要求恢复数据库备份。
