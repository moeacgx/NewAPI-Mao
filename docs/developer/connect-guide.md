# 接入指南

登录用户可以从「聊天」下的「接入指南」选择客户端。Default 入口为 `/connect/$guide`，Classic 为 `/console/connect/:guide`。两套侧栏使用 `chat.connect` 开关，旧配置缺少该项时默认显示，管理员和个人都可以隐藏。侧栏设置控制显示，页面使用控制台原有登录鉴权，具体资源按用户身份检查。

## 入口与协议

| 页面路径末段       | 用途                                                   | CC Switch 应用标识         |
| ------------------ | ------------------------------------------------------ | -------------------------- |
| `cc-switch`        | 选定单个目标应用及其默认模型                           | 由目标决定                 |
| `magpie`           | 添加多个客户端可共用的服务商，可稍后填密钥             | 无                         |
| `claude-code`      | Claude Code 和 Claude Desktop，使用 Anthropic Messages | `claude`、`claude-desktop` |
| `codex`            | 配置 OpenAI Responses                                  | `codex`                    |
| `deepseek-harness` | 配置 dsh 的 OpenAI 兼容环境变量                        | `dsh`                      |
| `pi`               | 配置 pi 的自定义模型                                   | `pi`                       |

两套前端在 `web/shared/connect-guide` 共享客户端目录、配置格式和交互。各自的 `features/connect-guide/host` 提供站点状态、控件、创建表单和请求适配。Classic 独立打包时需包含共享目录，运行时依赖由当前模板提供。

## 数据与安全边界

- 使用 `GET /api/token/search?status=1&p=1&size=100` 分页加载本人的已启用令牌。列表只显示掩码，跳过过期、已耗尽的记录。创建沿用现有表单和 `POST /api/token/`，成功响应增加 `data.id`。旧调用方仍使用 `success` 和 `message`。
- 两套创建表单通过 `onCreated` 回传第一条成功记录的 ID。若新令牌已移出首页，指南通过 `GET /api/token/:id` 按 ID 获取掩码信息。旧服务端未返回 ID 时由用户手动选择，避免重名误选。
- 模型列表通过 `GET /pg/token/models` 传入 `X-Playground-Token-Id`，同一令牌的分组、模型限制和计费配置按正式令牌鉴权逻辑生效。查询按令牌独立取消，每次打开 CC Switch 导入框都重新确认可用模型。默认优先匹配客户端对应的模型名，匹配不到时使用返回的第一项，空列表时禁用导入。
- 只有主动解锁或带密钥导入时才请求 `POST /api/token/:id/key`。明文只在当前指南内存中使用，切换令牌、锁定或离开指南时丢弃。手动配置在锁定时使用 `YOUR_API_KEY`。导入前核对服务地址和令牌，确认后才构造外部协议链接。无密钥的 magpie 导入省略密钥字段。
- 接口地址沿用 `cc_switch_api_address`、`server_address`、当前站点来源的优先顺序。站点首页与接口地址分别解析，保留网关子路径。Claude 使用接口根地址，Codex、dsh 和 pi 使用单个 `/v1` 后缀。配置值按 Shell、PowerShell、JSON、TOML 的语法分别转义。
- magpie 使用 `magpie://import`，其中 `chat` 和 `responses` 使用 `/v1`，`anthropic` 使用接口根地址，`gemini` 使用 `/v1beta`。已安装客户端接管导入，用户也可按页面步骤手动配置。协议参考 [CC Switch 站点集成指南](https://github.com/farion1231/cc-switch/blob/main/docs/guides/deeplink-site-integration-guide-zh.md) 和 [magpie 导入说明](https://usemagpie.ai/docs/zh/import)。

## 验收与兼容

两套前端分别核对菜单展开、地址直达、两种 Claude 版本、导入前确认、空列表、切换令牌时的迟到响应和复制结果。通过模拟数据检查桌面和移动布局，避免验证过程触发真实导入和计费请求。创建响应只增加字段，无需数据库迁移。回退前端可继续使用原令牌管理入口。
