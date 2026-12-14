# 渠道可观测性 Default 原生 Hook SDK 缺项

日期：2026-12-14

## 症状与根因

MaoLaoAPI 中文后台渠道可观测性中，健康概览可用；进入「模型与渠道」「失败分析」或
「错误统计」时，原生扩展错误边界显示 `(void 0) is not a function`。

静态调用链已将症状定位到 Default 原生 React SDK 缺少 `useCallback`：

- `ModelsView` 在 `web/src/features/channel-observability/models-view.tsx:131` 调用 React 的
  `useCallback`。
- `IssuesView` 与 `ErrorsView` 分别在 `issues-view.tsx:121`、`errors-view.tsx:133` 调用
  共享 `useInsightWindow`；该 Hook 在 `insight-window.ts:52` 使用 React `useCallback`。
- `web/src/features/extensions/native-sdk.ts` 的 Default `react` 模块原先未导入/导出
  `useCallback`；`extension/native-source/channel-quality/build.mjs` 的 `DEFAULT_SDK.react`
  也未列出它。native page 会先注册该 SDK，再动态导入扩展，因此打包入口将缺失函数解析为
  `undefined`，用户切到这些页面时调用失败。入口只检查 `react` 模块对象存在，不检查单个
  Hook，故不会提前渲染“能力缺失”提示。
- `ChannelObservability` 默认挂载 Overview；Overview 走另一组调用路径，不触发这些
  `useCallback` 位置，因此可以成功加载。
- 目标为 Default：上述标签使用英文键，`classic` 原生入口沿用另一份 Classic/Semi UI
  SDK，且 Classic 的 React SDK 表已含 `useCallback`。本次不改 Classic。

代码和 SDK 入口的差异由 `9d3c06696` 引入：同一提交新增调用 Hook 的页面/共享 Hook，但
Default 宿主和 native build 映射没有同步新增该导出。该解释与错误文字和可用/失效标签的
挂载差异吻合；本次按任务边界未启动浏览器，不声称独立重现截图。

## 修改与产物边界

- 在 Default 宿主 `react` SDK 加入真实 React `useCallback` 导入与导出。
- 在 channel-quality native 构建入口的 `DEFAULT_SDK.react` 模块映射登记同一导出。
- Classic SDK 与页面代码未改。
- 获准后执行一次 `bun extension/native-source/channel-quality/build.mjs`，实际退出码为 `0`。
  生成的 `default.mjs` 更新；`classic.mjs` 与两份 CSS 无差异。没有手改压缩产物。
- 生成的 Default 入口现在从 React 宿主模块解构 `useCallback`，可读到两个对应调用点：
  共享 `useInsightWindow` 的回调与 `ModelsView` 分页回调。静态结果符合修复预期；不能代替
  页面运行时实测。

## 静态验证与后续手测

- 静态核对 React `useCallback` 来源、三页调用链、宿主注入时序、构建脚本的目标模块映射，
  并确认 Classic 已独立提供该 Hook。生成脚本运行成功，生成文件与改动边界已静态核对，
  `git diff --check` 无空白错误。
- 未运行项目测试、lint 或 typecheck，未启动服务/浏览器，未访问生产，未提交、推送或部署。
- 后续产物就绪后的最短手测：用 Default 管理员打开渠道可观测性；依次点「模型与渠道」、
  「失败分析」「错误统计」。预期三页不再出现原生扩展错误页，加载各自界面或正常空状态；
  同时确认健康概览仍可打开。当前没有此项浏览器实测证据。
