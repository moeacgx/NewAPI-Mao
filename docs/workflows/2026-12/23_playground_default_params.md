# 操练场默认关闭可选参数

## 背景

Default 与 Classic 操练场此前默认开启温度、Top P、频率惩罚和存在惩罚，
首次请求会把 `temperature=0.7`、`top_p=1` 等字段一并发给上游。
不支持 `top_p` 的模型（例如 `claude-sonnet-5-6`）因此直接返回 400。

目标：所有可选参数默认关闭；只有用户主动开启某个开关，才在请求中发送
对应字段。升级前浏览器已保存的旧默认开关状态需要自动失效一次，用户之后
仍可主动开启并持久化选择。

## 实现

### Default

- `web/src/features/playground/constants.ts`：`DEFAULT_PARAMETER_ENABLED`
  的温度、Top P、最大 Tokens、频率惩罚、存在惩罚、Seed 全部为 `false`。
- `STORAGE_KEYS.PARAMETER_ENABLED` 升级为
  `playground_parameter_enabled_v2`。
- `web/src/features/playground/lib/storage/storage.ts`：加载开关状态时清理
  旧键 `playground_parameter_enabled`，然后读取新键。旧浏览器里保存的
  `true` 不再生效；用户在升级后手动开启的状态写入新键并正常恢复。
- `payload-builder.ts` 保持“仅当对应开关为 true 时才写入请求字段”的
  现有逻辑，不涉及后端协议改动。

### Classic

- `web/classic/src/constants/playground.constants.js`：
  `DEFAULT_CONFIG.parameterEnabled` 全部为 `false`，并新增
  `PARAMETER_DEFAULTS_VERSION = 2`。
- `web/classic/src/components/playground/configStorage.js`：
  - `saveConfig` 写入当前 `parameterDefaultsVersion`。
  - `loadConfig` 仅在已保存配置的版本与当前版本一致时合并旧的
    `parameterEnabled`；旧配置没有版本或版本较旧时，回退为新的全关闭
    默认值，同时保留 `inputs`、调试面板和自定义请求配置。
- 用户主动开启参数后，自动保存会写入版本 2，后续重新加载继续保留该选择。
- 显式导入配置文件仍按原有逻辑应用导入文件中的开关状态，视为用户明确操作。

## 测试与验证

- Default 新增 Vitest：
  - `web/src/features/playground/lib/streaming/__tests__/payload-builder.test.ts`：
    默认请求不包含任何可选参数字段；手动开启 Top P 后才发送 `top_p`。
  - `web/src/features/playground/lib/storage/__tests__/parameter-storage.test.ts`：
    旧存储键中的已启用状态被忽略并清理；新键中的用户选择可恢复。
- Classic 新增兼容测试
  `web/classic/src/components/playground/__tests__/default-parameters.compat.test.jsx`：
  默认开关全关且默认请求不发送参数；旧配置迁移后开关重置并保留输入值；
  升级后主动开启的参数可保存并在重新加载时保留。
- 已验证：Default 聚焦 Vitest 3 个文件 6 项通过；Classic 聚焦测试 3 项通过；
  Default `bun run typecheck`、改动文件 oxlint、生产构建与 Classic 生产构建
  通过；Classic 改动文件 eslint、Prettier 检查通过。
- 未发送真实模型请求验证上游兼容性；线上 Default `/playground` 浏览器核验参数按钮角标为 0，旧存储键 `playground_parameter_enabled` 已清除。Classic 以兼容测试与生产构建为验证依据；正式发布与 maolaoapi 部署记录见 [.396 发布记录](23_release_396.md)。
