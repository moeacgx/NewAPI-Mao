# Default 发票管理侧栏名称恢复

## 目标与范围

恢复 Default 管理员侧栏 `/invoice-management` 入口的既有 `Invoice Management` 文案，使中文显示为“发票管理”。不改变路由、权限、页面、图标或业务行为；系统设置中的 `Billing & Payment` 仍用于计费与支付。

## 模板核对

- Default：`web/src/hooks/use-sidebar-data.ts` 的 `/invoice-management` 条目改用已有 `Invoice Management` 翻译键；已有七语翻译，无需改语言文件。
- Classic：`web/classic/src/components/layout/SiderBar.jsx` 已以“发票管理”显示 `invoice_admin` 入口，无需修改。

## 检查边界

本地静态检查确认侧栏入口映射、已有翻译及 Classic 同类入口；未运行测试、lint、类型检查、构建、服务或浏览器。手测预期：管理员侧栏显示“发票管理”，点击仍进入原发票管理页面。
