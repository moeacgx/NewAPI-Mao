# 供货商申请与分组报价（#408）

## 目标与范围

让访客或登录用户填写站点资料和 1–20 个分组报价，平台统一比价后联系合作；申请人和有写权限的管理员可以在该申请下追加对话，记录议价、优惠和测试额度。访客可以浏览并填写公开表单，只有提交时才要求登录；登录后返回表单并由用户再次确认提交。收集阶段不要求、也不接受 API 密钥。

- 本期覆盖申请、报价展示、管理员处理，以及申请下的追加对话。处理状态和对话记录**不会**创建渠道、启用资源、增加余额、生成兑换码，或修改渠道、分组、计费配置；正式接入仍走渠道管理流程。
- 站点地址仅作为资料保存，服务端和前端都不会请求该地址。
- 两套模板都在浏览器本地保存申请草稿，包含站点资料、联系方式、备注、全部分组报价和模型标签；访客草稿与按用户 ID 隔离的登录草稿分开。自动保存和访客提交前保存会从持久化副本中过滤明显凭据，包括 URL 主机前的用户名或密码（也覆盖这些值的百分号编码），不改变当前表单和提交载荷。恢复时发现凭据的旧草稿会尝试删除原副本，只在表单中恢复安全字段，不自动回写或迁移到账号；页面提示检测范围有限，不能保证识别所有秘密。无效旧草稿会忽略并尝试清除，浏览器存储不可用时表单仍可使用。成功提交后清除当前草稿，提交失败时保留。
- Default（`web/src`）和 Classic（`web/classic`）都提供个人提交与管理入口。见[模板范围](#模板范围)。

## 数据与权限

- `SupplierApplication`（表 `supplier_applications`）：一次不可修改的提交。字段：`user_id`、`site_name`、`site_url`、`contact_type`、`contact`、`remark`、`status`、`admin_note`、`handled_by`、`handled_at`、`version`、`fingerprint`（不对外输出）、`created_at`、`updated_at`。
- `SupplierApplicationQuote`（表 `supplier_application_quotes`）：每个分组一行，`application_id`、`sort_order`、`group_name`、`platform`、`ratio`、`models`（JSON 文本数组，`TEXT` 兼容三种数据库）、`description`。创建申请与全部报价在同一事务内提交。
- `SupplierApplicationMessage`（表 `supplier_application_messages`）：申请下只追加、不可修改的对话。字段：`application_id`、`author_id`、`author_role`（`applicant`/`admin`）、`message_type`、`body`、`group_name`、`ratio`、`quantity`、`unit`、`quota_status`、`created_at`。
- `SupplierApplicationRead`（表 `supplier_application_reads`）：当前登录用户在某条申请上的已读位置。`(user_id, application_id)` 唯一。字段：`last_read_message_id`、`updated_at`。只在打开对话弹窗时推进，打开详情不写。游标只向前，不回退。
- 四个模型同时注册在 `migrateDB` 与 `migrateDBFast`，仅用 GORM 方法和显式转义的 `LIKE`，SQLite/MySQL/PostgreSQL 通用；没有新增外部依赖，也未触及现有表。已读写入对申请行使用 `lockForUpdate`（SQLite 跳过 `FOR UPDATE`），唯一冲突重试一次。
- 权限资源 `supplier_applications`（`service/authz/resources_supplier_applications.go`）：`read`、`write`，内置 admin 默认拥有，超级管理员始终拥有，可在现有“管理员权限”编辑器中单独撤销。
- 用户接口只读取会话用户自己的申请；管理接口要求 AdminAuth 加对应权限。管理范围只由路由构造，不能由请求参数或用户角色自动切换（管理员自己的申请同样走个人接口）。

## API 契约

统一返回 `{success, message, data}`。所有接口 `Cache-Control: no-store`。

个人接口（全部要求 UserAuth；公开申请页不开放这些 API）：

- `GET /api/supplier-applications`：本人列表。`p`、`page_size`（默认 20，最大 100）、`status`。搜索词和 `user_id` 被忽略。data 为 `{page,page_size,total,items}`。
- `POST /api/supplier-applications`：提交申请，写入按用户限流（`UserCriticalRateLimit("supplier-application-write")`）。请求体限 64 KiB，尾随第二段 JSON 返回 400，超限 413。
- `GET /api/supplier-applications/:id`：本人申请详情；他人或不存在均返回 404。
- `POST /api/supplier-applications/:id/messages`：申请人给自己的申请追加消息，限流与提交申请相同。他人申请返回 404。
- `POST /api/supplier-applications/:id/read`：只在打开对话弹窗时调用，限流键 `supplier-application-read`。把当前用户的已读位置推进到此刻最后一条对话，返回 `{unread_count}`。不改申请、余额或配置，也不写审计。他人申请返回 404。打开详情或列表不会调用它。
- 没有更新或删除申请的接口：提交后不可修改，更正需重新提交，历史记录保留。

个人视图字段（唯一形态）：`id,site_name,site_url,contact_type,contact,remark,status,created_at,groups[],messages[],message_count,unread_count`。**不含** `admin_note`、`handled_by`、`handled_at`、`handled_by_name`、`user_id`、`version`。分组项：`id,group_name,platform,ratio,models[],description`。消息按 `created_at,id` 升序，空列表也返回数组。`message_count` 仍是该申请的对话条数，四种对话类型都计入，**不计入内部备注**。`unread_count` 是当前用户还没看过、且不是自己发送的对话条数；自己的消息和内部备注都不算。列表和详情都直接返回这两个数字；前端标记只用 `unread_count`，不得再按申请逐条请求对话。

管理接口（`/api/supplier-application-admin`，AdminAuth）：

- `GET /`：需要 `supplier_applications:read`。支持 `p/page_size/status/keyword/user_id`。`keyword` 不区分大小写，匹配站点名称、站点地址、联系方式和分组名称；纯数字还匹配申请 ID 与用户 ID。`%`、`_` 按字面量搜索（`ESCAPE '!'`）。
- `GET /:id`：需要 `read`，返回完整资料。
- `PUT /:id`：需要 `write`，请求 `{status, admin_note, version}`，返回更新后的管理视图。
- `POST /:id/read`：需要 `read`，不需要 `write`。只读管理员可以标记已读，仍不能发送或修改处理状态。返回 `{unread_count}`，不写审计。
- `POST /:id/messages`：需要 `write`，限流与处理申请相同。只读管理员可以查看对话，不能发送。
- 管理视图额外字段：`user_id,username,admin_note,handled_by,handled_by_name,handled_at,version,updated_at`，以及与个人视图相同的 `message_count`、`unread_count`。未读按当前管理员计算，不把内部备注算进去。用户名在每页内批量解析，无逐行查询。

消息请求 `{type, body, group_name?, ratio?, quantity?, unit?, quota_status?}`。响应是单条消息：`id,author_id,author_role,author_name,type,body,group_name?,ratio?,quantity?,unit?,quota_status?,created_at`。类型只保留自己的字段；无关字段一律 400。

| 类型     | `type`        | 保留字段                                                                                                                              |
| -------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 普通消息 | `message`     | `body`，1–2000 字符                                                                                                                   |
| 议价     | `negotiation` | `group_name`（≤64）、`ratio`（0.0001–1000，至多 4 位小数）、`body`（1–1000）                                                          |
| 优惠     | `offer`       | `body`，1–2000 字符，只记录方案说明                                                                                                   |
| 测试额度 | `test_quota`  | `quantity`（0.0001–1000000000，至多 4 位小数）、`unit`（≤32）、`quota_status`（`pending` 未发放 / `issued` 已发放）、`body`（1–1000） |

这三类结构化消息只保存在对话里。服务端不增加用户余额、不生成兑换码、不创建渠道，也不修改分组或计费。`quota_status` 由人工选择，没有自动发放。

### 写入与校验（后端为准，前端同步）

| 字段                   | 规则                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `site_name`            | 必填，≤100 字符，单行                                                               |
| `site_url`             | 选填，≤500 字符；填写时必须是带主机名的 `http`/`https` 地址，禁止内嵌账号密码和空白 |
| `contact_type`         | `wechat/qq/telegram/email/phone/other`                                              |
| `contact`              | 必填，≤200 字符，单行                                                               |
| `remark`               | 选填，≤1000 字符                                                                    |
| `groups`               | 1–20 个                                                                             |
| `groups[].group_name`  | 必填，≤64 字符，单行                                                                |
| `groups[].platform`    | `openai/anthropic/gemini/grok/deepseek/other`                                       |
| `groups[].ratio`       | 必填，有限正数，0.0001–1000，至多 4 位小数；缺失（含显式缺字段）拒绝                |
| `groups[].models`      | 选填，≤20 个，每个 ≤100 字符，不可为空、不可重复                                    |
| `groups[].description` | 选填，≤500 字符                                                                     |
| `admin_note`           | 选填，≤2000 字符                                                                    |

- 所有文本按 UTF-8 校验、禁止零字符和控制字符（备注类多行字段允许换行/制表）。
- **不收集凭据**：除上述字段外，包含明显接入凭据形态的文本（`sk-` 长串、`Bearer` 令牌、`password/secret/api_key/access_token/authorization/密码/密钥` 后接 `=`、`:`）一律 400。这是尽力而为的提示，不是密钥扫描器。
- 校验错误返回 400，消息只带字段路径（如 `invalid supplier application input: groups[0].ratio`），不回显提交内容。
- 倍率保留供应商原始填写口径，不与本站分组倍率或计费换算；页面有文字解释。
- 状态：`pending`（默认）、`contacted`、`cooperating`、`rejected`。

### 防重复与限额

- 对规范化（去首尾空白）后的整份提交计算 SHA-256 指纹，`(user_id, fingerprint)` 唯一索引。相同用户相同内容再次提交（双击、网络重试、并发）返回 409，且不会留下孤立报价。
- 同一用户 24 小时内最多提交 20 次，超出返回 429。该限额按用户独立计算。
- 前端提交期间同步锁定并禁用按钮，失败后保留已填写内容。

### 管理处理与审计

- 处理使用 `version` 乐观并发：版本陈旧返回 409，前端刷新后重试。行锁走 `lockForUpdate`，SQLite 自动跳过。
- 状态与备注无变化时不写入、不产生审计。有变化时更新 `handled_by`（当前管理员）与 `handled_at`，递增版本。
- 审计复用 `recordManageAudit`，动作 `supplier_application.review`，参数为申请 ID、前后状态、备注长度和申请人 ID；**不写入内部备注和联系方式**。
- 追加消息的审计动作是 `supplier_application.message`。管理员走管理审计，申请人走用户安全审计。参数只有申请 ID、消息 ID、类型、作者角色、正文长度和申请人 ID，**不写消息正文、内部备注或联系方式**。
- 内部备注仍只出现在管理视图和处理表单，不会进入 `messages`。

## Default 前端

- 路由：个人 `/supplier-applications`，管理 `/supplier-application-management`（`beforeLoad` 校验角色与 `supplier_applications:read`，否则 `/403`）。
- 导航：顶部导航“供货商申请”（`HeaderNavModules.supplier_application`，默认开启，未登录时按现有“需要登录”逻辑提示）；个人侧栏 `personal.supplier_application`；管理侧栏 `admin.supplier_application_admin`（需 `read` 权限）。三个开关均出现在系统设置的导航与侧栏模块表单中，缺失的旧配置按默认开启补齐。
- 页面外框：已登录时使用 `AuthenticatedLayout`，侧栏、顶栏、内容宽度和移动端收起行为与相邻控制台页面一致；匿名时同样复用站点外壳（`SupplierApplicationsGuestLayout`：`SidebarProvider` + `Sidebar` + `NavGroup` + `Header` + `SystemBrand` + `TopNav` + `SidebarInset`），公开导航同时出现在顶栏与侧栏，右侧保留语言、主题和登录控件。访客导航解析目标 URL：`requiresAuth` 始终排除，同源目标按小写化的 `pathname` 排除控制台入口（`/dashboard`）、`/console`、`/admin`、`/system-settings`、`/affiliate-management` 等已知私有路径前缀，与实际路由一样不区分大小写；`external` 只是展示标记（内部链接勾选新标签也会为 true），不参与权限判断，内部相对路径与同源绝对 URL 走相同规则（自定义导航入口配置会拒绝 `//` 协议相对 URL），不同源公开链接保留。页面仍使用 `SectionPageLayout`。匿名只挂载申请表单，不渲染「我的提交」，也不请求 `/api/supplier-applications`、`/api/user/self`、`/api/extensions` 等账号数据。
- 申请页：流程说明、醒目提示“请勿在此填写 API 密钥”和“提交后无法修改”；表单含站点信息、1–20 个动态分组（数量/上限提示）、主要模型标签（回车添加、可移除，忽略输入法组合态）；“我的提交”展示时间、状态、站点与分组报价详情，空列表显示“暂无提交”。每一行站点名称旁都有带消息图标的「对话」按钮，沿用表格里的小号描边按钮，不另占一列。只有 `unread_count > 0` 时按钮上才显示数量，为 0 时不显示数字，按钮仍在，方便主动发起对话。点击按钮直接打开独立弹窗，不必先展开详情。展开详情只显示站点、联系方式和分组报价，不内嵌对话，底部不再放按钮。弹窗标题包含站点名称，桌面宽约 56rem，窄屏不超过视口。记录、消息类型、输入和发送都在弹窗里。消息列表单独滚动，发送区固定在弹窗底部。关闭弹窗回到仍打开的详情，未发送草稿保留；关掉详情后草稿可以丢掉。打开弹窗才标记已读，只打开详情不标记。申请人详情没有状态编辑或内部备注。
- 管理页：搜索、状态与用户 ID 筛选、分页表格。站点名称旁使用同一套图标按钮，有未读才显示数量，不显示消息总数，点击后直接打开弹窗，不先请求详情。详情抽屉最上方仍是处理块，默认只显示当前状态和「编辑」；点击编辑才展开状态下拉和内部备注。无 `write` 权限时不显示编辑，也不能发送，但可以打开对话并标记已读。申请人、网站和分组报价在处理块之后。对话不嵌在抽屉里。详情若保留入口，用同一套图标按钮放在标题旁，不再浮在内容底部。状态流转、权限和字段含义不变。
- 对话区域使用 `min-w-0` 与 `overflow-wrap:anywhere`，窄屏不把长分组名、说明或消息横向撑出页面。
- 长分组名、长模型名使用 `overflow-wrap:anywhere` 换行，桌面与 390px 手机宽度下无横向溢出。
- 七语翻译已写入 `web/src/i18n/locales/*.json` 的 `translation` 命名空间；写权限说明为 “Update supplier application status and internal notes, and record conversation messages.”。

## 模板范围

- **Default**：本变更完整覆盖（入口、表单、我的提交、管理页、导航与设置、国际化）。
- **Classic**（`web/classic`）：个人入口 `/console/supplier-applications`，管理入口 `/console/supplier-application-management`。详情使用 Semi `SideSheet`，窄屏宽度为 `100%`，桌面分别为 600 和 700。对话改到 Semi `Modal`：桌面宽 960，窄屏接近全屏；第一次打开后保留 DOM，关闭弹窗不清空输入。弹窗打开时详情的 Esc 不再关掉详情。未读标记与 Default 相同：列表和详情标题都用带图标的小号按钮，只有未读数大于 0 才显示数量。只有具备 `supplier_applications:write` 的管理员看到发送表单，处理状态也默认折叠，点击「编辑」才出现状态下拉和内部备注。内部备注仍不进入对话，也不计未读。文案写入 Classic 现有语言文件。侧栏设置合并仍保留未知配置键；该保留行为只做了源码核对，未在 Classic 浏览器中实测。公开申请路由的侧栏可见性由 `shouldRenderConsoleSidebar({ isConsoleRoute, isMobile, drawerOpen, hasUser, allowGuest })` 统一判断，`isPublicConsolePath` 只匹配 `/console/supplier-applications`（路径判断与实际路由一样不区分大小写）：匿名访问时 `PageLayout` 用 `GuestSiderBar` 渲染访客侧栏（只含公开导航，不挂载 `SiderBar`，因此不请求 `/api/user/self`、`/api/extensions`；导航项解析目标 URL 后按同源且小写化的 `pathname` 排除 `/console`、`/dashboard`、`/admin`、`/system-settings` 等已知私有前缀，`isExternal` 只用于展示、不作为公开凭据，供货商公开路径本身例外保留），移动端由控制台页头的侧栏开关展开。页头开关只在确实会渲染侧栏时出现（已登录，或匿名的公开路由），其它匿名控制台路由仍由 `PrivateRoute` 拦截并跳转登录。登录后恢复既有 `SiderBar`。容器宽度保持控制台默认值。

## 已知限制

- 平台与联系方式枚举由本功能确定，新增类型需同时改后端校验与前端选项。
- 不发送外部通知，不进入 MCP 目录，不提供导出。
- 凭据检测为模式匹配，无法识别任意字符串形式的密钥；页面提示与服务端拦截共同降低风险。
- 内部备注只存在于管理接口响应与审计之外的数据库字段，没有加密存储，也不能通过对话接口读出。
- 消息发出后不能修改或删除。测试额度的“已发放”只表示管理员手工标记，不触发任何余额或兑换码动作。

## 测试

- 后端（`router/supplier_application_router_test.go`，真实路由与 SQLite）：个人隔离与 404；注入的归属/状态/备注被忽略；重复与并发只保存一份；24 小时限额按用户独立；30 项非法输入（缺失、超长、控制字符、协议、内嵌密码、凭据形态、分组数、平台、倍率边界与精度、模型数/重复/长度）均 400 且不落库；边界合法值（20 组、20 模型、倍率 0.0001/1000）通过；管理员完整视图、搜索、筛选；处理记录处理人与时间、审计不含备注与联系方式；版本冲突 409；个人响应不含任何内部字段；单独撤销读/写权限；不创建渠道、不改动分组。
- 对话（`router/supplier_application_message_test.go`）：申请人只能写自己的申请；管理员写权限才能走管理接口；四类消息保存后按时间回读；明显凭据 400；内部备注不出现在对话；优惠和测试额度不改变用户 `quota`、`used_quota`、`aff_quota`，也不改分组。`TestSupplierApplicationListMessageCountIgnoresInternalNotes` 覆盖列表 `message_count`：只有内部备注时为 0，两条对话时为 2，个人列表和详情不含 `admin_note` 等管理字段。`TestSupplierApplicationUnreadFollowsReadCursor` 覆盖未读：自己的消息不计、对方的消息计、内部备注不计、只打开详情不改变未读、打开对话的已读接口把当前用户未读清零且不影响对方、之后对方新消息重新计入、他人申请标记已读返回 404、只读管理员可以标记已读但不能发消息，余额不变。
- 权限目录：`service/authz/authz_test.go` 的期望含新资源。
- 前端（`web/src/features/supplier-applications/__tests__`）：原有表单、权限和只读覆盖之外，增加议价发送载荷，以及无写权限时不出现发送按钮。未读标记测试确认列表和详情标题都有带图标的对话按钮；只在 `unread_count > 0` 时按钮上显示数字，消息总数即使更大也不显示，数量为 0 时按钮仍在且没有数字。点击列表按钮直接打开弹窗，不展开详情、也不额外请求详情。详情默认没有对话记录和发送区；打开「对话」后才能看到记录并发送。打开详情不调用已读接口，打开弹窗才调用，成功后数字消失。自己发出的消息不会变成新的未读。管理详情的对话按钮在标题旁、处理块之前，不在资料滚动区里，处理状态初始折叠。弹窗内发送区在滚动对话之外，对话槽 `minHeight` 为 0 且 `overflow` 为 `hidden`。Classic 对应覆盖在 `web/classic/src/components/supplier/__tests__/message-count.compat.test.jsx`。
- 管理列表网址列（2026-12）：Default `admin.tsx` 与 Classic `SupplierApplicationManagementTable.jsx` 在「站点」列后新增独立「网址」列，直接展示 `site_url`；不改后端契约，也不改公开申请表单的原有校验。展示边界使用独立的严格判定（Default 为 `schema.ts` 的 `getSafeSupplierSiteHref`，Classic 为列表组件内的 `getSafeSiteHref`）：去除首尾空白后，原始字符串必须以显式 `http://` 或 `https://` 开头，authority 非空且不含 `@`，不含空白、控制字符（含 NUL）和反斜杠，并且 URL 解析后的主机非空、以另一个 base 解析 href 的结果与直接解析一致。通过的值渲染为 `target="_blank"`、`rel="noopener noreferrer"` 的链接，带小型外链图标，单行截断并用 `title` 保留完整地址。`site_url` 在 DTO 中保证为字符串，空字符串显示 `-`；`https:host.example`、`https:///host.example`、`https://@host.example`、authority 内反斜杠、控制字符、`javascript:`、`ftp:` 等异常或历史值同样只显示 `-`，不生成链接。链接与站点名按钮、对话按钮互相独立，点击网址不会打开详情或对话。新增文案键 `Website URL`，已写入两套模板的全部语言文件。测试见 `supplier-applications.test.tsx` 与 `message-count.compat.test.jsx`。
- 公开表单与浏览器草稿（2026-11）：Default `/supplier-applications` 与 Classic `/console/supplier-applications` 均可匿名访问；顶栏导航不再将入口标记为需登录。访客提交时先保存草稿，再通过既有登录页及站内返回地址回到申请页，恢复后必须再次手动提交。草稿只保存在浏览器，不包含认证会话；接口个人查询与写入仍强制鉴权。默认与 Classic 的导航和表单验证记录见[公开申请表单与浏览器草稿](../workflows/2026-11/29_supplier_application_public_draft.md)。Classic 账号切换时的旧提交响应隔离见[工作记录](../workflows/2026-11/30_supplier_application_stale_submission.md)。
- 草稿凭据过滤只维护一份源码：`web/src/features/supplier-applications/draft-security.ts`。
  发布镜像的 `builder-classic` 阶段只复制 Classic 源码和显式共享文件；必须将过滤模块复制到
  `/build/src/features/supplier-applications/draft-security.ts`，以保留 Classic 表单的相对导入。
  共享模块新增依赖时须核对该阶段的文件布局。持续集成运行
  `docker build --target builder-classic .`，直接检查发布构建的隔离边界，不推送镜像。
- 本次调整的问题、范围和未覆盖项见[消息数量与处理块位置](../workflows/2026-11/28_supplier_application_message_count.md)、[发送区固定与处理状态折叠](../workflows/2026-11/28_supplier_application_composer_dock.md)、[对话弹窗与未读数](../workflows/2026-11/28_supplier_application_conversation_dialog.md)和[列表上的对话按钮](../workflows/2026-11/28_supplier_application_list_conversation.md)。
- 浏览器：隔离 SQLite 的真实服务加 Chromium，桌面 1280px 与手机 390px 走完 33 项真实路径检查，见[工作记录](../workflows/2026-11/26_supplier_applications.md)。
