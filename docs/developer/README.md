# NewAPI-Mao 开发文档

- [数据库管理与灾难恢复](database-management.md) 涵盖 R2 备份、在线一键还原、离线恢复、分类保留和占用分析。
- [.397 模型调用分析 404 修复发布](../workflows/2026-12/23_release_397.md)：管理员配额数据根路径修复、后端双路径兼容、GHCR 固定摘要及 maolaoapi 三节点验收。
- [Default 模型调用分析 404 修复](../workflows/2026-12/23_dashboard_data_root_404.md)：管理员配额数据改走尾斜杠路径，后端补齐 `/api/data` 与 `/api/data/` 兼容路由，保持管理员鉴权。
- [.396 操练场默认关闭可选参数发布](../workflows/2026-12/23_release_396.md)：双模板默认关闭可选参数与旧存储迁移、GHCR 固定摘要及 maolaoapi 三节点更新验收。
- [操练场默认关闭可选参数](../workflows/2026-12/23_playground_default_params.md)：Default 与 Classic 的温度、Top P、最大 Tokens、频率/存在惩罚、Seed 默认全关，旧浏览器已保存的旧默认状态自动失效一次。
- [数据库在线空间回收](../workflows/2026-12/22_database_online_compaction.md)：PostgreSQL 使用 pg_repack 在线压缩清理表，包含任务契约、界面、依赖与验证边界。
- [.394 数据库备份清理与在线压缩发布](../workflows/2026-12/22_release_394.md)：R2 分层备份、分类清理、pg_repack 在线压缩与发行边界。
- [数据库在线一键还原与压缩超时重试](../workflows/2026-12/22_database_online_restore.md)：Root 在备份历史点击还原、PostgreSQL 临时 Schema 切换与维护门禁，以及 pg_repack 超时重试修复。
- [.395 在线一键还原与压缩超时重试发布](../workflows/2026-12/22_release_395.md)：.395 合并、GHCR 固定摘要、maolaoapi 三节点更新和压缩重试验收。

- [接入指南](connect-guide.md) 涵盖两套控制台的客户端配置、密钥选择、模型权限和导入协议。

- [使用日志缓存 Token 百分比](../workflows/2026-12/14_usage_log_cache_token_percentage.md)：Default 使用日志 Token 列按总输入 Token 显示缓存读取比例，并记录字段语义、异常值与未知态边界。

- [Default 发票管理侧栏名称恢复](../workflows/2026-12/14_invoice_management_sidebar_label.md)：Default 管理员 `/invoice-management` 侧栏恢复“Invoice Management / 发票管理”；Classic 已正确，计费与支付设置名称不变。

- [渠道速度与首字等待持续监控](channel-observability-frontend.md)：配置持久化、稳定分组/模型/渠道范围、严格区分流式 TTFT 与生成速度，以及跨实例告警、恢复通知和多事件 Telegram 规则；Default / Classic 页面与原生扩展入口同步。
- [渠道速度监控实现与静态验收](../workflows/2026-12/14_channel_speed_monitoring.md)：实现范围、数据/API/通知契约、双模板覆盖和本地静态验收边界。
- [渠道可观测性 Default 原生 Hook SDK 缺项](../workflows/2026-12/14_channel_quality_native_hook_sdk.md)：模型、失败分析与错误统计首次渲染调用未从宿主 SDK 导出的 `useCallback`；修复宿主/构建映射并重建 Default 原生入口，构建成功，尚无浏览器实测。
- [概览页移除完成引导后的独立快捷操作栏](../workflows/2026-12/06_overview_quick_actions_removal.md)：Default `/dashboard/overview` 完成新手引导后不再渲染右上角四项快捷操作 nav，概览从用量模块开始；引导内部入口保留，Classic 无同类残留。
- [供货商申请管理列表网址列](../workflows/2026-12/02_supplier_application_admin_url_column.md)：Default 与 Classic 管理列表在站点列后直接展示站点网址，仅严格合规的 http(s) 地址可新标签点击，异常或空值显示 -。
- [供货商申请页接入站点侧栏与公共导航](../workflows/2026-12/01_supplier_application_public_layout.md)：Default 与 Classic 的访客也能看到与相邻页面一致的侧栏，只显示公开导航、不请求账号数据；登录后保持原侧栏；表单、草稿、提交与鉴权未改。
- [邮箱注册与绑定验证码 Redis 共享修复](../workflows/2026-11/30_signup_email_verification_shared_redis.md)：Redis 启用时验证码跨节点共享、绑定原子消费及滚动升级边界。
- [Classic 供货商申请旧提交响应竞态](../workflows/2026-11/30_supplier_application_stale_submission.md)：过期回包不再覆盖切换后账号的表单或新请求状态。

- [无限画布四类分组（#434）](../workflows/2026-11/28_issue434_canvas_modality_groups.md)：新版与经典版可分别预设文本、生图、音频、视频分组；留空跟随默认分组，打开链接使用相同查询参数。不改余额、渠道、计费；未做浏览器与部署验收。
- [日志导出功能](../LOG_EXPORT.md)：用户和管理员 CSV 下载、Skill/UserId 过滤、权限隔离、非 365 天限制支持。
- [供货商申请与分组报价（#408）](supplier-applications.md)：访客可访问 Default 与 Classic 申请表并保存完整浏览器草稿，提交时才要求登录并安全返回；成功提交清理草稿，失败保留，个人 API 仍强制鉴权。登录申请、管理权限、报价、处理记录与对话说明见专题文档。权限资源 `supplier_applications`；数据库对话隔离仅 SQLite 实测。
- [网关模型准入（#417）](model-admission.md)：模型广场和模型管理目录、路由前拒绝及日志契约。
- [令牌周期额度保存与总额度上限修复](../workflows/2026-11/26_token_quota_period_and_total.md)：周期额度补齐后端字段与原子账本，总额度上限改用 64 位令牌额度边界；Default 与 Classic 都拆分周期额度与总额度，总额度不限仍受周期限制；真实 MySQL/PostgreSQL、Redis 多实例与浏览器未验。
- [模型详情按分组定价显示分组倍率](../workflows/2026-11/21_pricing_detail_group_ratio.md)：Default 分档卡片标题右侧与常规定价「Multiplier」列显示 `getConfiguredGroupRatio` 倍率（0、1 照常显示，缺失为 1），折扣与价格不变；Classic 已有同等展示，只补回归测试；未做浏览器验证。
- [令牌分组标签大卡片与普通多选优先级列表](../workflows/2026-11/18_token_auto_group_cards.md)：Default 令牌创建/编辑在选择器上方显示分组标签大卡片（手机 2 列、`sm` 起 3 列，品牌图标、名称、可选分组数、选中态），两套模板在普通选择器选中 2 个及以上具体分组时显示“Custom Auto”有序优先级列表（序号、拖拽、上移/下移、移除，首项最先尝试）；线路格式保持显式 `group`/`group_ids`/`group_mode=explicit`，不转为 `auto`，不改后端、计费、鉴权；显式 Auto 的 `auto_groups` 行为不变；已跑 Default 32 项与 Classic 33 项聚焦测试、lint、typecheck，真实浏览器、构建与部署未验。
- [返佣规则内嵌与推广页提示](../workflows/2026-11/18_affiliate_promotion_notice.md)：Default `/affiliate-management` 新增 Root 可编辑“返佣规则”标签并复用同一规则表单；双模板新增推广页提示开关（默认关）、标题与纯文本正文，进入或刷新推广页时弹出一次（先提示后协议、一次一个弹窗、乱序响应保护）；保存走 `PUT /api/option/affiliate-batch` 原子批量写入，服务端校验开关与 100/2000 字限制；协议与结算不变；已用隔离 SQLite 与真实 Chromium 验证，未部署。
- [Default 令牌技能弹窗计数归零卸载修复](../workflows/2026-11/18_default_token_skill_dialog_count_zero.md)：已打开的技能安装弹窗不再因令牌列表快照 `prompt_count=0` 被卸载，关闭后徽标仍隐藏；另含刷新在途不重挂载单元格、Default 手机端入口与 Classic 手机端刷新保留卡片；并补充关闭后的键盘焦点（Default `finalFocus`、Classic 关闭后聚焦）；真实浏览器复验由独立验收负责，构建未验。
- [Issue #410 渠道可观测性原生样式泄漏到全局顶栏](../workflows/2026-11/18_issue410_observability_header_css.md)：Default 与 Classic 的 channel-quality 原生 CSS 改为 `:where(.channel-quality-native)` 作用域，不再覆盖宿主顶栏 `.w-full` 等；新增构建入口与 6 项源码级回归；真实浏览器未验。
- [Classic 令牌编辑关闭后快速重开竞态修复](../workflows/2026-11/18_classic_token_edit_reopen_race.md)：关闭动画窗口内重开令牌编辑不再被陈旧的 500ms 回调清空编辑身份，保存仍 PUT 原 ID；Default 无同类风险；真实浏览器与构建未验。
- [Classic 令牌编辑永不过期显示修复](../workflows/2026-11/18_classic_token_expiry_sentinel.md)：Classic 编辑弹窗不再把 `expired_time=-1` 渲染为 1970 日期，控件留空并显示“永不过期”占位，提交仍为 `-1`；Default 已按 `> 0` 判断无需修改。
- [Issue #403–#405 i18n 共享翻译集成](../workflows/2026-11/16_issue403_405_i18n_integration.md)：11 键（#404 倍率保护 9 键、#405 导航 2 键）七语写入 `translation` 命名空间并经 `bun run i18n:sync`，原键值与 MCP 条目保留，临时脚本已删；zh/zh-TW/ja 比例键术语已返修（比例→倍率，レート→倍率），r3 验证 77/77 值通过、7770 原键不变；最终文档独审已通过；不部署 zzapi。

- [Issue #403 用户分组名称（A）](../workflows/2026-11/16_issue403_user_group_names.md)：独立审查 22 项通过（Default 14 + Classic 8）；与 F 合计 32 项。
- [Issue #403 订阅分组名称（B）](../workflows/2026-11/16_issue403_subscription_group_names.md)：独立审查 13 项通过；六个生产文件格式修正已独审；手机夹具 E1 已关闭，仅限夹具口径；真机、全量构建、真实后端、支付与数据库未验证。
- [Issue #403 模型分组名称（C）](../workflows/2026-11/16_issue403_model_group_names.md)：15 文件范围独立审查通过，无新增 P1/P2；无全量构建与真实数据库验证。
- [Issue #403 画布与安全审计名称（D）](../workflows/2026-11/16_issue403_canvas_audit_names.md)：前端限定范围独立审查通过，三个 P2 已闭环；浏览器证据为本地 mock，生产与真实认证全链未验。
- [Issue #403 可观测性分组名称（E）](../workflows/2026-11/16_issue403_observability_group_names.md)：额外路由 P2 已通过删除路由关闭；12 个有效成功场景、15 份证据，v7 不作 groups 提交证据，v5 筛选与 Go 子集已独审，格式 P3 由 v9 关闭；未发布外仓，不称生产或真机通过。
- [Issue #403 渠道分组名称（F）](../workflows/2026-11/16_issue403_channel_group_names.md)：独立审查通过（Default 6 + Classic 4 共 10 项）；与 A 合计 32 项。
- [Issue #403 归档分组名称（G）](../workflows/2026-11/16_issue403_archive_group_names.md)：后端独立审查通过。
- [Issue #403 分组校验名称（H）](../workflows/2026-11/16_issue403_group_validation_names.md)：后端独立审查通过。
- [Issue #403 全局分组展示只读审计矩阵](../workflows/2026-11/16_issue403_group_display_audit.md)：无字母；记录问题发现与派发，只读审计，未验证边界保留，不等同于后端通过。
- [Issue #403 外置扩展分组名称](../workflows/2026-11/16_issue403_external_group_names.md)：无字母；外置与内嵌同源三入口修复及既有回归；额外路由 P2 已随路由文件删除而关闭，浏览器与安装仅以已独审的 E v5/v7 及 Go 三定向证据为限，外仓未发布，真实生产与整体验收未验证，不称整体通过。
- [Issue #403 订阅降级分组删除引用保护](../workflows/2026-11/16_subscription_downgrade_group_reference.md)：P2 已独立审查通过，验证仅限 SQLite；著作权头部恢复未提交推送、不部署 zzapi。
- [Issue #404 令牌倍率保护](../workflows/2026-11/16_issue404_token_ratio_protection.md)：源码独审 2+23+8+8 及额外 Auto28、仓外 drawer3，Classic 三例分别通过，不称整批通过；真实后端与数据库未验证。
- [Issue #405 顶栏布局与导航](../workflows/2026-11/16_issue405_header_layout.md)：当前代码独立审查无 P1/P2，两个导航翻译键已集成；作者原始证据已被覆盖，以独立当前代表场景为准，访客登录链路真实浏览器与真实后端未验。
- [格式化头部保护](../workflows/2026-11/16_formatter_header_safety.md)：实现与测试独审 56/56；安全契约仅候选输出、`--check` 只读、`--write` 拒绝；不执行该脚本任何模式。
- [Issue #398–#405 收口记录](../workflows/2026-11/17_issue398_405_release_closeout.md)：各专题最终独审结论汇总，待统一集成、冻结与构建；不部署 zzapi，不提交推送。

- [Issue #398–#402 dev 与 zzapi/Default 部署准备](../workflows/2026-11/16_issue401_dev_zzapi_deployment.md)：已获提交推送 dev、部署 zzapi 和切换 Default 授权；区分本轮提交与保留线上 money MCP overlay，实际冻结、构建与发布尚未执行，见收口记录。

- [Classic 多密钥策略立即提交修复（#401 追加）](../workflows/2026-11/16_issue401_classic_key_mode.md)：真实选择器退出动画前提交旧值已修复；组件、契约、mock 浏览器与 Classic 重建通过，独立审查已通过。

- [#401 / #398 / #399 / #400 / #402 双模板集成总交付记录](../workflows/2026-11/16_issue401_delivery.md)：汇总历史门禁及新一轮三项缺陷的返修独立复验；已获 dev/zzapi/Default 授权，尚未提交部署，不同步上游。
- [Classic → Default 历史迁移矩阵（#401）](../workflows/2026-11/16_issue401_migration_matrix.md)：对照本仓库两套模板的历史能力；24 个 Chromium/mock 代表场景已记录，真实后端、数据库和完整 E2E 边界仍保留。
- [供应商 Logo URL 补齐（#398）](../workflows/2026-11/16_issue398_logo.md)：Default 共享图标加载器对齐 Classic，独立复审已记录，保留图片失败占位与既有图标契约。
- [令牌状态与实时活动（#399／#400）](../workflows/2026-11/16_issue399_400_token_activity.md)：服务端状态筛选、本人活动摘要、稳定令牌 ID 徽标与 active_only；独立复审及 F3 分组名称边界已记录；新发现的首次请求在途活动刷新 P2 已独立复验通过。
- [令牌页 API 地址入口（#402）](../workflows/2026-11/16_issue402_api_addresses.md)：双模板地址回退契约、Default 复制与失败重试、独立审查和 Classic 动态回归证据；新发现的 HTTP 500 全页跳转 P2 已独立复验通过，不是生产验收。
- [普通日志分组名称选择（#401）](../workflows/2026-11/16_issue401_log_group_selection.md)：原两项 P2 及新发现的 `__proto__` 别名名称丢失 P3 均已独立复验通过；真实后端认证、数据库与生产权限仍未验收。
- [普通管理员返佣业务入口（#401）](../workflows/2026-11/16_issue401_affiliate_admin_access.md)：独立复审和统一构建门禁已记录，真实角色权限与交易链仍未验收。

- [MCP 管理接入](mcp-management.md)：本地客户端 HTTP MCP、按工具授权密钥、调用审计、写入去重，以及 Default / Classic 管理入口；含[模型接入与测试覆盖清单](mcp-management.md#添加模型与测试的实际范围)。

- [.369 Canvas 图片请求分组隔离发布](../workflows/2026-11/14_release_369.md)：内部参数过滤、分发前撤权复查、主分支累计范围与发布验收边界。

- [Canvas 分组参数与上游请求隔离](../workflows/2026-11/14_canvas_group_request_boundary.md)：正文内部 `group` 过滤、授权分组上下文保留及图片任务回归边界。

- [Default 正式基线集成交付](../workflows/2026-11/11_default_integration_delivery.md)：ALHE-113 P3，仅移植已审 P1/P2、保留目标索引并隔离无关快照；候选验证、可移植补丁及平台分支约束。
- [Default 分组标签独立验收](../workflows/2026-11/11_default_group_tags_qa.md)：固定 P2 head 的 P2/B5 与 P1 组合回归 pass，不代表新集成版本或生产验收。
- [Default 单密钥转换独立验收](../workflows/2026-11/11_default_multi_key_conversion_qa.md)：固定 P1 head 的 B2 pass，保留权限、工具版本与 E2E 边界。
- [Default 分组标签管理与筛选](../workflows/2026-11/11_default_group_tags.md)：ALHE-113 P2/B5，管理员 CRUD、分组表筛选与普通用户令牌本地筛选，沿用既有权限和稳定 ID/code。
- [Default 单密钥转多密钥渠道](../workflows/2026-11/11_default_multi_key_conversion.md)：ALHE-113 P1/B2 的编辑权限、转换资格、请求字段和验证状态；不含 P2 标签筛选。
- [官方新版模板溯源、历史漏项清单与切换计划](../workflows/2026-11/11_template_audit_switching_plan.md)：Default 对应固定上游审查树（非实时最新），代码默认 default、线上主题未验证；A 类静态覆盖 18 项，B 类确认缺口 2 项（B2 仅单 key 转多 key、B5 管理与用户标签选择分链），C2 双模板①–④已有、⑤共同移除入口，未决 3 项（Classic 来源、B4 Logo URL、C1 DeepSeek UI）不进入确定实施；先补齐并独立验收，最后复制独立命名及大改。文档分别记录本地快照→固定 custom-main 的 12 项隔离范围与共同祖先→固定 custom-main 的 53 项历史范围，两者不构成包含关系；另含 RootAuth 回滚契约。

- [图片任务跨域核验](../workflows/2026-11/10_image_task_cors_verification.md)：核验 #26 的四种请求、OPTIONS、Bearer 鉴权和图片内容读取边界。

- [.368 支付会话恢复与跨域等待提示发布](../workflows/2026-11/06_release_368.md)：静默支付认证处理、可信跨域响应头和双模板回归。

- [.367 充值限流隔离发布](../workflows/2026-11/06_release_367.md)：真实路由回归、双模板支付错误提示、PR 合并和发布资产验证。
- [Classic 支付限流提示](../workflows/2026-11/06_classic_payment_rate_limit.md)：充值、订阅及历史订单重新支付统一处理 429 和等待时间。
- [令牌查询与充值限流隔离](../workflows/2026-11/06_token_query_payment_rate_limit.md)：只读令牌余额/日志查询按用户独立限流，避免耗尽充值等关键操作的 IP 限额；同步记录双模板支付 429 提示修复。

- [maolaoapi .366 逐节点更新](../workflows/2026-11/06_maolaoapi_366_deployment.md)：生产备份、共享资源预置、串行更新与验收。

- [.366 令牌分组默认不限制发布](../workflows/2026-11/06_release_366.md)：默认值、双模板验收、发布产物与 zzapi 更新边界。

- [令牌分组默认不限制](../workflows/2026-11/06_unlimited_token_groups.md)：`MaxTokenAutoGroups=0` 表示不限制，双模板同步支持，保留已有正整数上限。

- [.365 令牌分组上限发布与 zzapi 更新](../workflows/2026-11/06_release_365.md)：双模板设置、真实 HTTP 冒烟、发布产物及 zzapi 逐节点部署验证。

- [令牌分组数量上限](../workflows/2026-11/05_token_group_limit.md)：后台可改 `MaxTokenAutoGroups`，创建和编辑拦截超限分组，历史超限令牌返回明确错误。

- [Cloud Agent 本地开发环境](../workflows/2026-11/05_cloud_agent_environment.md)：Linux 工具链、双模板嵌入占位、SQLite 与 Default 启动命令，以及平台自动启动边界。

- [.364 工单通知与格式编辑发布](../workflows/2026-11/02_release_364.md)：纳入 #375，发布 Linux 二进制与 GHCR 双架构镜像；三天跟踪清理及升级边界，不包含生产部署。

- [工单群通知自动标记已回复](../workflows/2026-11/02_ticket_notification_replied.md)：人工回复后编辑原 Telegram 通知，独立消息关联及异步重试。
- [Default Telegram 模板编辑器](../workflows/2026-11/02_notification_default_editor.md)：格式工具栏、样例实时预览与七语支持。
- [Classic Telegram 模板编辑器](../workflows/2026-11/02_notification_classic_editor.md)：选区/变量/表情插入、格式预览与窄屏布局。

- [.362 WorkBuddy Responses 缓存结算修复发布](../workflows/2026-10/30_release_362.md)：纳入 #372，发布 GitHub Release 与 GHCR 双架构镜像；不包含生产部署。

- [WorkBuddy 强制 Responses 缓存结算与参数修复](../workflows/2026-10/30_workbuddy_responses_cache_billing.md)：原生缓存快照进入实际结算，双向协议转换保留缓存策略参数。

- [.361 工单设置布局发布](../workflows/2026-10/30_release_361.md)：纳入 #370，记录双模板设置折叠、旧工作区备份与发布门禁；不包含生产部署。

- [工单列表优先与设置折叠](../workflows/2026-10/28_ticket_management_settings_layout.md)：Default 与 Classic 管理页优先展示工单列表，自动回复与超时归档集中到默认折叠的设置区。

- [.360 分组回退、工单正文与提示词选择发布](../workflows/2026-10/28_release_360.md)：纳入 #366、#367、#368，说明发布产物、通知模板升级及回滚边界；不包含生产部署。

- [工单通知显示用户正文](../workflows/2026-10/28_ticket_notification_content.md)：当次正文快照、长内容摘要、默认模板升级与历史事件兼容，覆盖 Default、Classic。

- [多分组并发满时继续回退](../workflows/2026-10/28_multigroup_concurrency_fallback.md)：仅在渠道并发不足时继续后续授权分组，保留全组耗尽错误及实际分组上下文。

- [提示词中心分组白名单标签选择](../workflows/2026-10/27_prompt_center_group_tag_picker.md)：管理员按分组标签筛选并多选白名单分组，技能卡片按需展开支持分组。
- [技能商店预设替换为通用编程开发安全助手](../workflows/2026-10/27_skill_store_general_development_safety.md)：移除三项旧商店预设并加入递归强制删除前的明确授权与范围核验技能。
- [.359 Skills 私有 Chat SSE 修复发布与部署](../workflows/2026-10/27_release_359.md)：修复范围、发行验证、生产备份、逐节点验收与回滚。

- [网关 Skills Chat 私有流式响应兼容修复](../workflows/2026-10/27_gateway_skill_multiple_choices.md)：聚合上游意外返回的私有 SSE，保留严格候选校验及逐轮计费。

- [.358 模型守卫正文来源发布](../workflows/2026-10/26_release_358.md)：纳入 #359，发行校验与历史兼容边界。
- [maolaoapi .358 逐节点更新](../workflows/2026-10/26_maolaoapi_358_deployment.md)：现场确认、备份、固定镜像、静态资源与逐节点验收。
- [.357 Classic 提示词界面与充值客户端 IP 发布](../workflows/2026-10/26_release_357.md)：发布范围、串行合并、资产和镜像检查、数据兼容与回滚边界。
- [充值日志恢复订单客户端 IP](../workflows/2026-10/26_topup_client_ip.md)：新订单日志使用可信代理链解析的下单地址，遵守用户／强制记录开关，保留历史日志脱敏。
- [Classic 已安装提示词弹窗与筛选优化](../workflows/2026-10/26_classic_prompt_installation_ui.md)：令牌徽标与提示词中心共用安装弹窗外壳，列表按技能类型区分图标、标注下架与待保存，支持放弃修改；分类筛选和技能类型分段控件可用键盘操作，筛选值不变。仅 Classic。
- [上游模型检测旧响应头路径清理](../workflows/2026-10/26_model_guard_header_cleanup.md)：正文模型检测继续生效，faster-model 头不再触发关渠，保留历史来源字段。
- [.356 近期 PR 复核与发布](../workflows/2026-10/26_release_356.md)：双模板控制台、Jev 任务记录和发票关闭释放；发布门禁、快照字段及回滚注意事项。
- [双模板工单状态概览](../workflows/2026-10/26_ticket_status_overview.md)：待处理、进行中、已解决、已关闭统计与筛选入口，管理员聚合接口及浮窗边界。
- [发票关闭后释放来源订单](../workflows/2026-10/26_invoice_closed_order_release.md)：关闭终态、历史占用修复、订单明细快照及双模板状态限制。
- [TypeSafe Jev 不写入任务记录](../workflows/2026-10/26_jev_no_task_history.md)：同步成功不落 `model.Task` 行，保留实际结算、消费日志与统计链路。
- [待处理工单卡片操作区视觉优化](../workflows/2026-10/26_pending_ticket_card_polish.md)：Default 与 Classic 的刷新、重试和查看待处理操作统一图标与点击层级。
- [Default 与 Classic 使用日志技能筛选与角标统一](../workflows/2026-10/26_default_skill_logs.md)：两套模板日志类型菜单增加「技能」选项（不设独立筛选框），Default 角标移到令牌列分组右上角，参数语义与旧链接兼容。
- [Classic 待处理工单看板与浮动提醒](../workflows/2026-10/26_classic_pending_tickets.md)：管理员待处理数量、非阻塞提醒、权限隔离与列表筛选。
- [Default 待处理工单看板与浮动提醒](../workflows/2026-10/26_default_pending_tickets.md)：管理员待处理数量、非阻塞提醒、权限隔离、轮询与 7 语言文案。
- [Classic 使用日志分组角标](../workflows/2026-10/26_classic_skill_group_badge.md)：技能提示移到分组右上角，悬停查看详情，避免表格横向拥挤。
- [使用日志技能筛选](../workflows/2026-10/26_usage_log_skill_filter.md)：后端支持已使用技能筛选（`skill=used`），列表、跨页总数和统计统一过滤，保留用户隔离；[后端验证记录](../workflows/2026-10/26_usage_log_skill_filter_backend.md)。
- [Classic 当前连接轮询布局稳定性修复](../workflows/2026-10/26_classic_active_connection_stable_layout.md)：去除当前连接、令牌活动栏和详情抽屉正常轮询时反复插入的加载提示，保留异常与过期信息。
- [Default 当前连接轮询布局稳定性修复](../workflows/2026-10/26_default_active_stable.md)：Default 当前连接面板与详情抽屉在新鲜快照正常轮询时不再插入加载提示行，保留首次加载、延迟、错误与实例范围提示。

- [.355 网关 Skills 与提示词中心整合发布](../workflows/2026-10/26_gateway_skills_355_release.md)：整合 PR #328、#336–#342，记录 CI、Release、双架构固定镜像及跨项目评估。
- [maolaoapi .355 逐节点生产部署](../workflows/2026-10/26_maolaoapi_355_deployment.md)：记录生产备份、可空字段迁移、静态资源预置、三节点滚动更新与公网验收。
- [Default 任务日志请求 404 修复](../workflows/2026-10/24_default_task_log_404.md)：Default 管理员列表路径、后端兼容路由及鉴权边界。
- [使用日志技能徽标](../workflows/2026-10/25_usage_log_skill_badge.md)：Default 与 Classic 使用日志显示已使用技能、未用技能和技能发现轮次，读取现有日志字段，不改后端。
- [工单通知合并](../workflows/2026-10/25_ticket_notification_merge.md)：新工单与用户追加回复合并为 `ticket_user_message`，管理员回复与状态变更不再通知，主节点迁移旧通知任务。
- [前端测试稳定性修复](../workflows/2026-10/25_frontend_test_stability.md)：上游模型校验测试在加载中点击禁用按钮导致 CI 间歇失败；Classic 使用日志筛选测试未随分组下拉框更新。仅改测试。
- [Classic 译文显示为问号](../workflows/2026-10/25_classic_locale_question_marks.md)：恢复工单自动化（6 语言）与计费公式（ja、ru）共 43 个键、137 条被非 UTF-8 写入替换成问号的译文，两套模板增加语言包编码检查。
- [技能白名单不限分组](../workflows/2026-10/26_prompt_skills_all_groups.md)：允许任一启用的实际分组安装和装载技能，同时保留现有白名单授权。
- [技能分类删除](../workflows/2026-10/26_prompt_skill_category_delete.md)：管理员按分类版本删除技能分类，并将其下模板移到“未分类”；Default 与 Classic。
- [.354 技能更新、删除与大仓库导入发布](../workflows/2026-10/25_skill_updates_354_release.md)：合入 #329、#331、#333，唯一表结构变更为可空 TEXT 来源列，已逐节点更新正式站；[maolaoapi 逐节点部署](../workflows/2026-10/25_maolaoapi_354_deployment.md)。
- [技能编辑弹窗引用正文折叠与横向溢出](../workflows/2026-10/25_skill_editor_reference_collapse.md)：Default 引用正文默认折叠、新增与校验失败时展开，修复长行撑开弹窗，保存栏固定在弹窗底部。
- [GitHub 大仓库技能导入超时](../workflows/2026-10/25_github_skill_import_concurrency.md)：原始文件改为 8 路并发、瞬时错误有限重试、NUL 字节转写，导入期限 90 秒；真实 506 文件仓库导入保存通过，已更新 zzapi。
- [GitHub 技能来源、一键更新与删除](../workflows/2026-10/25_github_skill_updates.md)：来源记录与站内修改识别、按版本更新、删除自动卸载、用途说明取消 512 字符限制，已更新 zzapi；[Default 前端](../workflows/2026-10/25_github_skill_update_default.md)、[Classic 前端](../workflows/2026-10/25_github_skill_update_classic.md)、[导入元数据兼容](../workflows/2026-10/25_skill_import_metadata.md)。

- [.353 云端 Skills、令牌限制与工单中心发布](../workflows/2026-10/25_gateway_skills_353_release.md)：合并范围、升级边界、组合验证与发布产物验收；发布不包含线上容器更新。

- [云端 Skills 资源控制与性能优化](../workflows/2026-10/24_gateway_skill_performance.md)：长历史复用、版本化正文缓存、共享读锁与每实例准入、私有读取期限和输出预算。

- [云端技能读取与 Agent 工具交接](../workflows/2026-10/24_gateway_skill_client_tool_handoff.md)：私有阶段客户端工具纠偏、已读正文交接、未知工具拒绝与逐轮计费。
- [Responses 网关 Skills 未识别 Agent 工具 502 修复](../workflows/2026-10/25_gateway_skills_responses_runtime_tools.md)：Responses 指令优先级、custom 工具隔离、重试后安全回退与审计。

- [网关云端 Skills 回复标识](../workflows/2026-10/24_gateway_skill_response_indicator.md)：双模板回复徽标、外部 API 文本标识及实际读取元数据契约。
- [云端技能目录查询结果传递](../workflows/2026-10/24_gateway_skill_catalogue_visibility.md)：用户询问已安装 Skills 时的目录查询、正式生成回填、授权重检与徽标边界。
- [云端技能正文读取与激活核验](../workflows/2026-10/24_gateway_skill_read_body_handoff.md)：真实正文读取审计、激活的自然语言语义及单次请求上下文边界。
- [本地 Agent 接入与模型发现核验](../workflows/2026-10/24_local_agent_api_connectivity.md)：真实模型列表、普通与流式调用结果、Base URL 拼接边界及未复现客户端问题的限制。

- [技能模板保存校验与反馈修复](../workflows/2026-10/23_skill_template_save_feedback.md)：Classic 长表单反馈、渐进式合集校验与 Default 旧单技能模式切换。

- [zzapi 渐进式技能测试部署](../workflows/2026-10/23_skill_progressive_zzapi.md)：专用测试镜像、隔离验收、备份迁移与三节点更新完成，公网版本及资源验证通过。

- [技能渐进式披露](../workflows/2026-10/23_skill_progressive_disclosure.md)：网关私有目录发现与文本按需读取、逐轮计费、四协议和状态组合边界；本地及隔离模拟验收通过，已更新 zzapi，正式站未更新。
- [渐进式技能存储与导入](../workflows/2026-10/23_skill_progressive_storage.md)：技能元数据、UTF-8 正文分块、稳定身份、引用资料及 ZIP/仓库/商店导入，保留旧全文限制。
- [Default 渐进式技能编辑](../workflows/2026-10/23_skill_progressive_default.md)：装载模式、用途说明、引用文本编辑与前端校验、构建验证。
- [Classic 渐进式技能编辑](../workflows/2026-10/23_skill_progressive_classic.md)：与 Default 对齐的模式及资源编辑、国际化与协议模拟回归。
- [渐进式轮次与渠道指标](../workflows/2026-10/23_skill_progressive_metrics.md)：内部读取独立计量且不计渠道重试，auto 跨组撤权、已结算费用与原始请求恢复。

- [技能导入正文错误定位](../workflows/2026-10/23_skill_import_diagnostics.md)：递归目录读取、具体文件路径和 UTF-8 字节大小诊断。
- [当前连接慢刷新过期提示修复](../workflows/2026-10/24_active_connections_freshness.md)：识别轮询中的旧快照，超过 5 秒标记过期，并覆盖两套主题。

- [工单中心 .353 合并验证](../workflows/2026-10/25_ticket_center_353_integration.md)：对齐已合并令牌渠道限定与当前连接改动，保留双模板翻译及工单权限、事务和归档回归。

- [工单中心与工单管理](tickets.md)：双模板个人/管理员入口、控制台创建浮窗、会话权限及通知事件；[实施与验证记录](../workflows/2026-10/22_ticket_center.md)。
- [工单批量操作与超时归档](../workflows/2026-10/24_ticket_bulk_archive.md)：批量状态/软删除、版本与事务保护、可配置自动归档、系统任务与操作审计。
- [Default 工单实现](../workflows/2026-10/22_ticket_default.md)：个人和管理员页面、浮窗、消息历史、权限及账号切换回调隔离。
- [Classic 工单实现](../workflows/2026-10/22_ticket_classic.md)：独立 UI、侧栏配置、通知编辑器与账号切换回归。
- [后台工单首次加载复核修复](../workflows/2026-12/03_ticket_initial_load.md)：缓存权限快照落后时的单次复核、会话与快照绑定、整次复核截止及真实内存路由回归；线上“页内刷新恢复”根因仍未确认。

- [令牌按分组限定渠道](../workflows/2026-10/23_token_group_channel_restriction.md)：双模板管理员逐组配置渠道 ID、正式路由约束、迁移保护与本地验证边界。

- [maolaoapi .352 逐节点生产部署](../workflows/2026-10/22_maolaoapi_352_deployment.md)：生产备份、迁移、静态资源预置与逐节点验收。

- [.352 技能中心与 Claude 结算整合发布](../workflows/2026-10/22_skills_claude_352_release.md)：最终组合、兼容边界、发布门禁与产物验收。

- [Claude 流式计费对账修复](../workflows/2026-10/21_claude_billing_reconciliation_fix.md)：限制空流估算收费，并补齐 Responses 转换流客户端取消后的限时用量读取、结算与退款验证。

- [双主题管理员查询用户联动当前连接](../workflows/2026-10/22_admin_user_active_connections.md)：按已提交的用户 ID/用户名切换、管理员权限、空状态与旧请求隔离。

- [静态资源 404 缓存与 .350 白屏](../workflows/2026-10/22_static_asset_negative_cache.md)：恢复、缺失资源缓存边界及生产浏览器验收。

- [Classic 连接结束保留 5 秒](../workflows/2026-10/22_active_connections_finished_retention.md)：结束状态、耗时冻结、活动统计与 Redis 到期边界。

- [Classic 当前连接 zzapi 试用部署](../workflows/2026-10/22_classic_active_connections_zzapi.md)：PR、保留现有 dev 功能的组合源码、备份、测试镜像与逐节点验收。

- [双主题当前连接与令牌使用状态](active-requests.md)：当前用户活动请求、日志预览/抽屉与多节点租约；含本轮 Default 令牌摘要、稳定 ID 徽标、状态/活动 URL 组合筛选、最终门禁结果及生产验收边界，Classic 原有令牌抽屉契约保留。

- [maolaoapi .349 当前连接发布](../workflows/2026-10/22_active_connections_349_maolaoapi_release.md)：保留现有 dev 功能的正式发布、固定镜像、生产备份与三节点验收。

- [技能合集、分类与导入](../workflows/2026-10/22_skill_bundles_categories.md)：双模板合集编辑、分类维护、ZIP/公开仓库链接导入和仓库技能商店；已更新 zzapi 三节点；在线商店已发布，真实列表和导入验证见 [.352 记录](../workflows/2026-10/22_skills_claude_352_release.md)。

- [Classic 操练场与新版布局对齐](../workflows/2026-10/22_classic_playground_alignment.md)：居中对话、底部输入与令牌切换、参数/调试侧面板，保留原请求能力。

- [操练场 API 令牌切换](../workflows/2026-10/22_playground_token_switch.md)：双模板本人令牌搜索选择、正式权限与提示词装载、模型发现及额度结算。

- [提示词中心本地 UI 演示](../workflows/2026-10/22_prompt_center_local_ui_demo.md)：双模板浅蓝卡片定稿、用户端仅安装卸载与正文访问边界；已更新 zzapi，见下方部署记录。

- [提示词中心 zzapi 测试部署](../workflows/2026-10/22_token_prompt_center_zzapi.md)：现场基线、备份、迁移、回滚和验收记录。

- [令牌提示词中心](token-prompt-center.md)：双模板模板管理、按实际分组装载与令牌技能徽标；[实现计划](../workflows/2026-10/22_token_prompt_center_plan.md)；[Default 前端验证](../workflows/2026-10/22_token_prompt_center_default.md)。
- [Classic 提示词中心与技能徽标](../workflows/2026-10/22_token_prompt_center_classic.md)：模板管理、令牌安装、双布局徽标与前端验收边界。

- [dev 整合与 zzapi 验证部署](../workflows/2026-10/18_dev_integration_zzapi.md)：本轮九项改动、组合回归、固定开发镜像和逐节点部署验收。

- [通知类型独立开关](../workflows/2026-10/07_notification_switches.md)：钱包和订阅低余额提醒候选沿用通知频控，个人全渠道测试开关与通知中心自动启停事件分开管理。

- [自定义上游地址错误脱敏](../workflows/2026-10/08_custom_upstream_error_masking.md)：错误响应保留公共链接可读性，并脱敏自定义上游、代理和凭据。

- [Sub2API 渠道余额查询](../workflows/2026-10/07_sub2api_balance_query.md)：复用 `/v1/usage` 查询订阅和钱包余额，并识别无效密钥与无限制订阅。

- [渠道可观测性中心模块与渲染排查](../workflows/2026-10/18_channel_observability_admin_render.md)：核对 `channel-quality` 模块版本、双模板原生资源、宿主兼容门禁与 Default 管理员路由。
- [扩展宿主版本门禁移除](../workflows/2026-10/18_extension_host_version_gate_removal.md)：移除 `host.min/max` 运行时门禁，保留清单格式、权限、能力与 Native SDK 校验，支持 `dev-*` 宿主。

- [流式性能统计与上游响应头等待优化](../workflows/2026-10/06_stream_metrics_response_header_timeout.md)：正常完成流的取消收尾统计，以及可配置的上游响应头等待上限。

- [容器资源过载保护](../workflows/2026-10/07_container_overload_guard.md)：按 cgroup 容器口径采样 CPU/内存，并要求连续约 15 秒超阈值后才拒绝请求。

- [请求体读取错误与 413 响应优化](../workflows/2026-10/07_request_body_413.md)：保留首次读取失败原因，并将超出请求体上限的请求统一返回 413。

- [Claude 显式零用量与缓存计费修正](../workflows/2026-10/07_claude_cache_billing.md)：保留缓存-only 用量、显式零值和流中断估算边界，确保结算快照一致。

- [DeepSeek V4.1 与 Search/Fetch 接入](../workflows/2026-10/07_deepseek_v41_search_fetch.md)：V4.1 模型思考后缀、Search/Fetch 路由、独立按次价与聊天工具附加费边界，以及免费调用审计统计。

- [渠道优先级拖拽排序](../workflows/2026-10/07_channel_priority_drag.md)：Default 渠道表格/卡片拖拽、revision 并发冲突、权限边界和多数据库重排契约。

- [通知中心与个人通知设置](notifications.md)：站点和用户余额提醒、全渠道测试与模型更新开关，以及独立的 Telegram 自动启停事件。

- [Classic 令牌搜索与 Default 页面移植](../workflows/2026-10/02_classic_token_search_api_info.md)：名称/密钥部分匹配、Default 桌面表格与手机卡片、API 地址回退及布局验收。

- [兑换码多人兑换修复](../workflows/2026-10/01_redemption_multi_user_limit.md)：每码兑换上限持久化、唯一用户记录、限额并发保护与历史一次性码兼容。

- [MAO-6 令牌标签直接选组](../workflows/2026-10/01_token_tag_picker_flow.md)：标签点击浮窗、草稿自由追加、保存时独立分组冲突校验。

- [maolaoapi .345 分组标签自动匹配部署](../workflows/2026-10/01_maolaoapi_group_tag_keywords_345_deployment.md)：PR、构建、备份、固定镜像与逐节点验收。

- [MAO-6 标签易用性修正](../workflows/2026-10/01_group_tag_usability.md)：令牌隐藏空标签和未分类、多个显示名称关键词自动绑定、后台紧凑筛选。

- [maolaoapi .344 分组标签部署](../workflows/2026-10/01_maolaoapi_group_tags_344_deployment.md)：固定镜像、备份、三应用逐节点更新及生产验收边界。

- [CI 中 Bun 截断下载重试修复](../workflows/2026-09/29_ci_bun_tarball_retry.md)：固定 Bun 1.4.1，使冻结锁文件安装在 tarball 响应中途断开时执行内建有限重试，并保留依赖版本与检查强度。
- [Gemini 原生图片回包载体归一化](../workflows/2026-09/28_gemini_native_image_response_carriers.md)：OpenAI Images/Canvas 通过 Gemini 原生生图时的 inline/file 媒体与 Markdown 图片载体、安全解析、诊断和证据边界。

- [OpenAI 上游 Gemini 图片响应转换修复](../workflows/2026-09/27_openai_gemini_image_response_conversion.md)：非流式 OpenAI Chat 到 Gemini 回包的图片 part、校验、计费保持与协议边界。

- [分组标签](group-tags.md)：Classic 标签管理、多 Logo 与令牌选组过滤，按稳定分组 ID 绑定且保留权限和计费契约。
- [MAO-6 分组标签验收](../workflows/2026-09/27_group_tags.md)：数据生命周期、权限、跨标签选组、移动端与本地验证边界。

- [令牌分组迁移保留历史独立分组绑定](../workflows/2026-09/25_token_group_migration_existing_exclusive_conflict.md)：预览和执行区分历史冲突与迁移新增冲突，保留去重和倍率保护规则。

- [本地待交付修复 .338 整合与 maolaoapi 发布](../workflows/2026-09/25_pending_fixes_338_release.md)：零价、缓存恢复、用量与思考日志、管理员限流、插件探测及逐节点部署。

- [管理员管理请求豁免](../workflows/2026-09/19_token_key_read_rate_limit.md)：后台管理员限流豁免及个人安全流程边界。
- [任务插件渠道测试能力判断](../workflows/2026-09/24_task_plugin_channel_test_guard.md)：通用测试返回不支持，Jev 使用 `/v1/systemone`。

- [充值日志不记录或返回 IP](../workflows/2026-09/25_topup_logs_without_ip.md)：停止新充值日志 IP 写入，并在共用查询出口清理历史充值 IP，保留金额审计。

- [Claude 思考参数日志恢复](../workflows/2026-09/24_claude_thinking_usage_logs.md)：独立日志快照、最终出站参数与入站计费条件隔离。

- [任务插件性能失败过滤钩子](../workflows/2026-09/24_task_plugin_performance_hook.md)：保留日志与账务，通过可选钩子排除模型广场失败样本。

- [zzapi 同步任务性能 .337 发布](../workflows/2026-09/24_zzapi_337_release.md)：同步任务性能采样修复、固定版本发布和三应用逐节点更新。

- [Jev .336 发布与主站滚动更新](../workflows/2026-09/24_jev_336_release.md)：插件0.2.3与实际Token日志修复的发布、逐节点验证和回退。

- [任务插件开发与验收技能](../../.agents/skills/task-plugin-development/SKILL.md)：官方模式参考、宿主合同检查、计费与统计验收；[提炼及验证记录](../workflows/2026-09/24_task_plugin_development_skill.md)。
- [原生同步任务 Token 统计修复](../workflows/2026-09/24_task_token_usage.md)：实际输入输出用量进入消费日志与渠道指标，保持计费规则。
- [同步任务模型广场性能采样与结果留存](../workflows/2026-09/24_sync_task_performance.md)：同步插件接入独立性能统计、失败隔离、耗时及 Classic 结果说明。
- [Classic 零价格编辑与回填](../workflows/2026-09/24_classic_zero_price.md)：零价格保存、同名模型刷新与编辑草稿保留。

- [maolaoapi .335 逐节点更新](../workflows/2026-09/24_maolaoapi_335_deployment.md)：固定镜像、备份、主节点优先逐节点健康门禁与独立插件边界。

- [zzapi 原生任务插件 .335 发布](../workflows/2026-09/24_zzapi_335_release.md)：版本、固定镜像、逐节点部署与回滚边界。

- [Classic 供应商自定义 Logo URL](../workflows/2026-09/23_classic_vendor_logo_url.md)：复用图标字段支持图片直链，保留内置图标兼容与加载失败兜底。
- [官方任务插件原生同步链路对齐](../workflows/2026-09/23_task_plugin_native_sync.md)：固定上游来源、历史阶段边界、Jev 同步端点及验证范围。
- [原生同步任务用量计费](../workflows/2026-09/23_task_plugin_usage_billing.md)：官方 `u()`、任务美元单位、预扣及实际输入用量结算。

- [网站 SEO 设置](site-seo-settings.md)：浏览器标题、网站描述与分享元数据的配置、公开读取和 HTML 输出安全边界。

- [zzapi 使用日志筛选 .334 发布](../workflows/2026-09/23_zzapi_334_usage_log_release.md)：记录 MAO-4 发布、zzapi 三节点串行更新、备份与验收边界。
- [xAI 分段缓存用量一致性](../workflows/2026-09/21_xai_cache_usage_merge.md)：字段来源、分片合并和 Claude 回包与结算一致性，含低缓存现场证据边界。

- [maolaoapi Grok Messages .332 发布](../workflows/2026-09/21_maolaoapi_grok_332_deployment.md)：固定发布、镜像路径切换、备份和三节点逐个更新验收。

- [项目身份与发布兼容](project-identity.md)：项目名、镜像小写归一、自更新兼容、上游归属、配套仓库与功能分享规则。
- [源码身份更名记录](../workflows/2026-09/21_newapi_mao_identity.md)：全仓盘点、修改范围和实际验证。

- [xAI 渠道兼容 Anthropic Messages](../workflows/2026-09/21_xai_messages_compat.md)：Grok 请求与返回协议转换、缓存用量及强制 Responses 边界。

- [maolaoapi 复制密钥与账号绑定 .331 发布](../workflows/2026-09/21_maolaoapi_account_binding_331_deployment.md)：修复版本发布、备份、三应用逐节点更新和线上验收。

- [账号绑定身份与邮箱更新检查](../workflows/2026-09/21_account_binding_identity.md)：邮箱原位更新及验证码消费、Classic 社交绑定意图和会话保留、双模板邮箱验证码流程。

- [复制令牌密钥的共享限流修复](../workflows/2026-09/21_token_key_copy_shared_limit.md)：首次复制被登录等 CT 流量误伤，按认证用户独立计数，保留密钥归属与全局防护。

- [maolaoapi Codex 响应头校验 .330 发布](../workflows/2026-09/21_maolaoapi_codex_header_330_deployment.md)：固定版本发布、数据库备份和加列迁移、maolaoapi 三应用逐节点更新与验收。

- [主程序模型校验接入 Codex 响应头（历史实现）](../workflows/2026-09/21_model_guard_codex_header_evidence.md)：头部采集现已停用，历史来源记录保留；当前正文检测契约见[清理记录](../workflows/2026-10/26_model_guard_header_cleanup.md)。

- [模型校验白名单直接填写渠道 ID](../workflows/2026-09/21_model_guard_allowlist_ids.md)：双模板文本输入、校验与勾选同步、模块版本和安装边界。

- [maolaoapi 强制 Responses .329 逐节点更新](../workflows/2026-09/21_maolaoapi_force_responses_329_deployment.md)：生产三节点固定镜像升级、备份、配置保留和验收边界。

- [zzapi 渠道强制 Responses .329 发布](../workflows/2026-09/21_channel_force_responses_329_release.md)：双模板渠道开关、版本产物、三节点滚动更新与回滚边界。

- [渠道强制使用 Responses 上游](channel-force-responses.md)：渠道级开关、双模板配置、对话协议转换与透传优先级。

- [Classic 模型广场成功率配色对齐官方](../workflows/2026-09/20_classic_performance_upstream_colors.md)：统一详情数字、成功率柱和趋势点的 90% / 70% 颜色阈值，保留统计与卡片可用性口径。

- [zzapi 会话刷新修复 .328 发布](../workflows/2026-09/19_zzapi_328_auth_refresh_release.md)：Classic 临时刷新故障保留登录态、刷新计数隔离、发布产物与三节点滚动更新。

- [Classic 会话刷新限流与误退登修复](../workflows/2026-09/19_classic_refresh_rate_limit.md)：刷新独立限流桶、临时刷新错误保留登录态与真实请求回归。

- [zzapi 扩展在线安装 .327 发布](../workflows/2026-09/19_zzapi_327_extension_release.md)：双模板在线模块弹窗、模型校验容错、发布产物和三节点滚动更新。

- [扩展模块与任务插件配套仓库](extension-repositories.md)：两个独立仓库的职责、根目录子模块入口、初始化与指针更新、发布入口和宿主兼容边界。

- [扩展仓库与在线安装](../workflows/2026-09/18_extension_repository_marketplace.md)：独立公开模块仓库、固定目录、浏览器下载、宿主校验及双模板在线模块弹窗。

- [模型校验白名单与连续容错](../workflows/2026-09/18_upstream_model_guard_tolerance.md)：渠道跳过策略、默认连续两次关渠、跨节点计数和双模板验证。

- [全局分组显示名称规则](../../AGENTS.md#分组显示名称全局规则)：页面、通知、错误与导出使用显示名称，业务标识保持稳定；回归必须使用名称与 code 不同的数据。

- [maolaoapi 模型校验插件部署](../workflows/2026-09/18_maolaoapi_model_guard_deployment.md)：正式实例备份、逐节点更新与外置 ZIP 安装验证。

- [上游模型校验外置扩展](upstream-model-guard.md)：独立 ZIP 安装，按指定分组校验请求模型与响应模型，不匹配时关闭整条渠道并联动通知中心 Bot。
- [上游模型校验实施记录](../workflows/2026-09/18_upstream_model_guard.md)：双模板页面、实时渠道禁用和通知任务的实现与验证。

- [zzapi 多分组模型列表修复 .326](../workflows/2026-09/16_zzapi_multigroup_models_326_release.md)：模型列表修复、发布检查、备份和三节点滚动更新。

- [多分组令牌模型列表回归](../workflows/2026-09/16_token_multigroup_model_list.md)：显式绑定分组的模型并集、模型限制与真实鉴权路由验证。

- [zzapi 插件多源版本 .325](../workflows/2026-09/16_zzapi_plugin_sources_325_release.md)：独立公开插件源、自定义上传、双模板市场及部署验收。

- [Classic 任务插件多源管理](../workflows/2026-09/16_classic_task_plugin_marketplace.md)：多源索引读取、来源配置与 Root 哈希校验安装，保留临时源码上传。

- [zzapi 官方任务插件阶段 .324 发布](../workflows/2026-09/15_zzapi_official_task_plugin_324_release.md)：默认关闭的内置插件阶段版本、三节点滚动更新、回滚与验收记录。

- [Default 官方任务插件管理](../workflows/2026-09/15_official_task_plugin_default.md)：内置管理、Admin 只读与 Root 操作、渠道绑定和真实语言资源验证。
- [官方 Task Plugin 接入计划](../workflows/2026-09/15_official_task_plugin_integration_plan.md)：在保留二开扩展和原生任务的前提下接入官方 JS 插件、Default/Classic 管理入口、并存契约与上线门禁。
- [自定义 Task Plugin 第一阶段](../workflows/2026-09/16_custom_task_plugin_phase.md)：Root 源码上传、版本删除、双前端管理和内置/自定义并存边界。
- [任务插件多源与独立仓库发布](../workflows/2026-09/16_task_plugin_sources_plan.md)：官方源与独立公开 MaoLao 源、安装来源校验、双模板接线和稳定版本发布流程。
- [Default 多插件源](../workflows/2026-09/16_task_plugin_marketplace_default.md)：源配置、指定版本预览安装、字节 hash 与七语验证。
- [多插件源后端](../workflows/2026-09/16_plugin_sources_backend.md)：来源持久化、Root 权限、安装身份和历史版本边界。
- [zzapi 上游兼容第一阶段 .323 发布](../workflows/2026-09/15_zzapi_upstream_phase_one_323_release.md)：发布第一阶段七项兼容补丁，备份并滚动更新 zzapi 三应用，核验 PostgreSQL 预填分组索引迁移。

- [NewAPI 官方上游更新集成计划](../workflows/2026-09/14_newapi_upstream_update_plan.md)：官方差异、Paseo 分发、阶段 PR、合并验证及未完成迁移清单。

- [Classic 第一阶段上游兼容](../workflows/2026-09/15_classic_upstream_compatibility.md)：多 Key、供应商、时间价格规则、日志、额度、兑换码导出及 Passkey 的独立适配与验证。
- [Responses HTTP/SSE 计费详情归一化](../workflows/2026-09/15_responses_http_usage_details.md)：保留原生 usage 的图片、音频和缓存详情，区分原生归一与协议转换计费快照。
- [数据库上游兼容阶段](../workflows/2026-09/15_database_upstream_compatibility.md)：SQLite WAL/忙等待/立即事务、PostgreSQL 预填分组旧唯一约束迁移及三库验收边界。

- [Default 前端上游集成评估与实现](../workflows/2026-09/15_default_upstream_integration.md)：逐域移植兼容修复，保留本地渠道、日志、分组、定价与通知契约，并列出尚需后端协同的冲突。
- [Default 渠道多 Key 策略编辑](../workflows/2026-09/15_default_channels_upstream.md)：敏感权限控制下修改策略，保留现有密钥与追加、替换行为。
- [Default 价格时间规则与日志筛选修复](../workflows/2026-09/15_default_pricing_upstream.md)：同日和跨午夜条件、价格货币单位及避免密码自动填充。
- [Default 价格编辑器历史规则保留](../workflows/2026-09/15_default_pricing_editor_preservation.md)：模式切换保留原始计费规则，增删行保留编辑草稿与焦点。
- [Default Passkey 与兑换码导出](../workflows/2026-09/15_default_security_upstream.md)：外置认证器能力检测和可选 TXT、Markdown 文件导出。

- [Responses WebSocket 专项集成审查](responses-websocket-integration.md)：`9fe0457ee` 的协议、计费与本地扩展契约审查；仅 DTO 准备，默认关闭，运行时禁止直接合入。

- [上游认证差异与安全兼容补丁](../workflows/2026-09/15_auth_upstream_compatibility.md)：Telegram OAuth 迁移门槛、登录快照版本、Passkey 会话绑定、Argon2id 双格式读取、PAT 撤销及前后端兼容矩阵。
- [maolaoapi 渠道余额不足前缀去重与 .322 发布](../workflows/2026-09/13_maolaoapi_channel_prefix_dedup_322_release.md)：发布 `v1.0.0-rc.10.1.10.322` 的 GitHub/GHCR 产物，不合入线上容器。
- [zhishiapi 三节点负载均衡与 .321 发布](../workflows/2026-09/12_zhishiapi_cluster_321_release.md)：将 `zhishiapi.com` 扩成三应用容器并切 Nginx 分流，应用镜像更新到 `v1.0.0-rc.10.1.10.321`。
- [maolaoapi 直登会话寿命与 .321 发布](../workflows/2026-09/12_maolaoapi_direct_login_321_release.md)：发布 `v1.0.0-rc.10.1.10.321`，将直登会话票 30 天寿命与 Authorization 回落修复滚动更新到 maolaoapi 三应用。
- [maolaoapi Gemini OpenAI 协议与 .320 发布](../workflows/2026-09/11_maolaoapi_gemini_openai_320_release.md)：发布 `v1.0.0-rc.10.1.10.320`，将 Gemini Images/Chat 转换修复滚动更新到 maolaoapi 三应用。
- [TokensPro overview 渠道并发对齐](tokenspro-overview-concurrency.md)：渠道可轮询 TokensPro overview，把并发上限写成 `concurrency.allowed`。
- [TokensPro overview 渠道并发对齐实现](../workflows/2026-09/11_tokenspro_overview_concurrency.md)：Issue #195 的开关、调度、`allowed=0` 自动禁用和双模板编辑入口。

- [zzapi 密钥聚合编辑与定价标签发布](../workflows/2026-09/11_zzapi_multikey_319_release.md)：合入测试中的定价样式修复，发布 `.319` 并滚动更新 zzapi。

- [Classic 编辑渠道启用密钥聚合](../workflows/2026-09/09_classic_channel_multikey_conversion.md)：允许已有单密钥渠道原位转换，保留旧密钥并支持追加、覆盖和随机/轮询策略。

- [Classic 模型详情动态计费分组价格与对比度](../workflows/2026-09/08_classic_pricing_detail_dynamic_group_prices.md)：Classic 模型详情按分组倍率展开动态计费单价，并提高定价卡片对比度。
- [maolaoapi Classic 模型详情动态计费发布记录](../workflows/2026-09/08_maolaoapi_classic_pricing_release.md)：将 `v1.0.0-rc.10.1.10.318` 按三应用节点滚动更新到 maolaoapi 生产。
- [xAI 分组权限、操练场 400 与错误日志修复](../workflows/2026-09/07_xai_group_access_and_playground_errors.md)：修复多实例配置同步死锁、提前鉴权错误落库，并支持通过显式策略为 OpenAI 协议接入的 Grok 操练场请求启用 Chat→Responses 兼容转换。

- [Classic 使用日志分组下拉筛选](../workflows/2026-09/22_classic_usage_log_group_selector.md)：按权限加载分组名称，支持搜索、选择和清空，查询保持内部分组标识契约。
- [Classic 使用日志用户名 / 用户 ID 筛选](../workflows/2026-09/22_classic_usage_log_user_filter.md)：管理员可切换用户名或用户 ID 查询日志及统计，普通用户统计保持当前会话边界。

- [管理端错误日志显示客户端替换结果](../workflows/2026-09/05_admin_error_log_client_replacement.md)：错误日志正文记录客户端最终文案，管理员可对照脱敏的上游原始错误。

- [Responses 工具输出 call_id 兼容](../workflows/2026-09/05_responses_function_call_output_id.md)：HTTP Responses 输入中的非法 `*_call_output` 会在转发前补齐或降级，避免 Codex 上游 400。

- [HTTP Responses 清理 previous_response_id](../workflows/2026-09/04_responses_http_previous_response_id.md)：HTTP/SSE 转发不再向上游发送仅 Responses WebSocket v2 支持的续传字段。
- [使用日志与渠道测试显示上游响应模型](../workflows/2026-09/04_upstream_response_model_usage_logs.md)：记录上游响应模型采集、管理员可见与普通用户脱敏契约。

- [未保存渠道模型获取尾部斜杠兼容](../workflows/2026-09/03_channel_unsaved_model_fetch_trailing_slash.md)：Classic 新建渠道可直接用临时令牌探测模型，API 地址末尾 `/` 不再生成错误的双斜杠模型路径。
- [任务插件迁移](task-plugin-migration.md)：上游 JS 系统与原生任务适配器映射、AtlasCloud 保留、源任务授权及上线阻断。
- [任务插件迁移实施记录](../workflows/2026-09/15_task_plugin_migration.md)：最新基线同步、Remix 倍率恢复、AtlasCloud 时长预扣校验与阶段交付边界。

- [Default 渠道供应商选择与保存恢复](../workflows/2026-09/03_channel_vendor_selection_restore.md)：恢复渠道抽屉供应商选择、`vendor_id` 保存和按供应商筛选的 Default 前端回归。

- [无限画布默认分组](../workflows/2026-09/03_canvas_default_group.md)：管理员预设无限画布首次打开时的默认分组，以及文本、生图、音频、视频分组。分类留空表示不预设，打开时跟随默认分组；用户仍可手动切换，并按权限安全回退。
- [内置扩展同版本资源刷新修复](../workflows/2026-09/03_builtin_extension_asset_refresh.md)：内置模块同版本时也校验嵌入资源，避免持久化旧原生入口与当前宿主 SDK 不匹配。
- [上游错误内容状态码参与自动重试](../workflows/2026-09/03_upstream_embedded_status_retry.md)：窄匹配可信的 `Upstream returned HTTP NNN` 错误内容，恢复被中继改写为 200/400 的真实上游状态码并参与重试判断。
- [使用日志 WebSocket 徽标](../workflows/2026-09/02_usage_log_ws_badge.md)：Default 与 Classic 使用日志依据 `other.ws` 显示明确的 `WS` 徽标，并保持普通流式请求不误标。
- [Default 操练场分组权限回归修复](../workflows/2026-09/02_default_playground_group_permission.md)：区分面板用户选组与 API 令牌绑定上下文，恢复普通分组和已配置自动分组的操练场请求，并让无可用渠道错误显示分组名称，同时保留 `/v1` 令牌门禁。
- [营销福利重构 zzapi 发布记录](../workflows/2026-09/02_marketing_benefits_zzapi_release.md)：记录 `.294` 版本、GHCR 构建、zzapi 三应用容器更新边界及验证与回滚方法。
- [营销福利重构 Task 10 验收工作流](../workflows/2026-09/05_marketing_benefits_redesign.md)：记录两套 i18n、文档同步、全量验证与真实页面视觉验收证据；本次不部署。
- [营销福利额度、删除能力与双模板重设计](../superpowers/specs/2026-09-01-marketing-benefits-redesign-design.md)：定义真实额度展示、活动/兑换码/优惠码删除契约，以及券列表、流水和用户福利页的双模板设计。
- [营销福利额度、删除能力与双模板重设计实施计划](../superpowers/plans/2026-09-01-marketing-benefits-redesign.md)：按后端金额与删除合同、Default、Classic、i18n 和视觉验收拆分可执行任务。
- [充值账单用户名显示修复](../workflows/2026-09/01_topup_username_display.md)：管理员充值账单从用户表补充当前用户名，并支持按用户名和用户 ID 搜索。
- [Classic 时效额度券绑定分组选择器](../workflows/2026-09/01_classic_benefit_group_selector.md)：活动表单复用分组名称选择体验并保持 `group_id` 后端契约。
- [Classic 安全审计与对话归档运行时加载修复](../workflows/2026-09/03_security_audit_archive_runtime_load.md)：原生扩展请求跟随会话刷新，并将安全审计和对话归档的非核心加载隔离，避免页面主体被分组或运行状态接口阻塞。
- [对话归档容量控制与本地化](../workflows/2026-09/03_conversation_archive_retention_controls.md)：对话归档按最新会话数自动覆盖旧数据，Root 可确认清空，并补齐 Default 与 Classic 原生页本地化。
- [福利活动金额元单位与 quota 自动换算](../workflows/2026-09/01_benefit_amount_yuan_contract.md)：金额统一按人民币元输入并限制两位小数，服务端自动换算内部 quota。
- [福利活动个人券有效期改用小时](../workflows/2026-09/01_benefit_validity_hours.md)：管理接口和 Default/Classic 表单统一使用小时，数据库秒字段保持兼容。
- [福利活动表单字段收敛](../workflows/2026-09/01_benefit_form_simplification.md)：固定/随机面额分开显示必要字段，自动计算固定总预算并简化分组选项展示。
- [Default/Classic 随机福利额度边界提示](../workflows/2026-09/02_classic_random_benefit_amount_hint.md)：解释预算越接近可分配上限时随机空间越小的既有行为。
- [Classic 福利活动报表可读化](../workflows/2026-09/02_classic_benefit_report_ui.md)：用人民币金额、进度和发放状态替代原始 quota 列表，并聚合活动操作菜单。
- [Classic 福利活动模块容器边界](../workflows/2026-09/03_classic_benefit_ui_containers.md)：为活动福利与营销福利模块补齐统一面板边框、背景、圆角和标题分隔，并将后台模块容器规范固化到项目规则。
- [福利营销批量删除契约](../workflows/2026-09/04_benefit_batch_delete_contract.md)：补齐历史福利活动、兑换码和优惠码的管理员批量软删除接口，并保留关联账务。
- [福利券页面移除流水入口与表格右侧操作列修复](../workflows/2026-09/02_benefit_ledger_ui_removal.md)：Default/Classic 页面移除查看流水入口，并修复 Classic 管理表格操作列铺满并固定在右侧。
- [Classic 福利活动创建入口与抽屉重开修复](../workflows/2026-09/01_classic_benefit_activity_create_reopen.md)：移除失效的左侧静态创建入口，并隔离活动编辑抽屉的重复打开状态。
- [Classic 退出登录接口契约修复](../workflows/2026-09/01_classic_logout_endpoint_contract.md)：将顶栏退出登录从已退役的 GET 路径切换到统一会话撤销 POST 接口。
- [Classic 手机端右侧菜单账号工具](../workflows/2026-09/01_classic_mobile_account_tools.md)：在移动右侧菜单复用个人中心、通知、语言和主题切换，并移除顶栏重复入口。
- [发票待开票通知兼容合并订单](../workflows/2026-08/31_invoice_pending_notification_merged_orders.md)：恢复单笔、合并余额和外部支付成功后的 `invoice_pending` 入队，并明确未支付外部申请不提前通知。
- [发票中心易支付微信/支付宝手续费支付契约](../workflows/2026-08/31_invoice_epay_fee_payment.md)：登记发票服务费复用 `PayMethods` 的易支付微信/支付宝支付链路，并覆盖 Default 与 Classic 两套模板。
- [发票中心关闭余额支付](../workflows/2026-08/31_invoice_balance_payment_disabled.md)：发票正服务费仅允许外部支付，零服务费仍可正常提交，其他余额流程不受影响。
- [Classic 发票中心玻璃卡片与全宽表格](../workflows/2026-09/02_classic_invoice_glass_flat_layout.md)：恢复发票业务模块的透明玻璃卡片边界，并让表格与操作列随页面宽度铺开。
- [zzapi 福利与发票 UI 修复发布](../workflows/2026-09/02_zzapi_benefits_invoice_ui_release.md)：发布移除福利券流水入口、固定 Classic 操作列并恢复发票玻璃卡片的 `.295` 版本。
- [maolaoapi 福利与发票 UI 修复发布](../workflows/2026-09/02_maolaoapi_benefits_invoice_ui_release.md)：将同一 `.295` 版本按单实例顺序更新到 maolaoapi 生产集群。
- [充值日志订单请求 IP 历史规则](../workflows/2026-08/30_topup_request_ip_preservation.md)：记录旧版回调 IP 隔离方案；充值日志 IP 保留规则已由 2026-09-25 的不记录、不返回契约替代。
- [福利营销时效额度券设计](../plans/2026-08-31-benefit-voucher-design.md)：定义绑定稳定分组的一次性福利券、组合计费、分组单用户并发、双前端和跨数据库契约。
- [福利营销时效额度券实现](benefit-vouchers.md)：记录实际 API、状态机、数据迁移、组合扣费、日志、前端入口、软关闭和回滚边界。
- [福利券个人有效期与活动窗口分离](../workflows/2026-09/25_benefit_personal_validity_independent.md)：记录领取时到期时间修正、历史券补正边界和跨数据库验证。
- [福利券提前结束与随机拆分修复](../workflows/2026-09/25_benefit_voucher_lifecycle_random_fix.md)：记录有效期快照、提前结束过期同步和随机金额偏置修复。
- [福利领取卡片 locale 审查修复](../workflows/2026-09/25_benefit_claim_locale_review.md)：修复 zh-TW 重复 key 覆盖、补齐 fr/ru/ja/vi 与 Classic 缺失语言、提示隐藏的注册时长门槛、按活动自身 `amount_display_type` 展示金额，并补充真实 zh/zh-TW 渲染测试。
- [Classic 登录审计日志类型展示修复](../workflows/2026-08/30_classic_login_log_type_display.md)：补齐 Classic 使用日志 `LogTypeLogin=7` 的类型标签、筛选项、登录详情摘要和展开信息。
- [Classic 控制台全局顶栏统一与营销福利 404 修复](../workflows/2026-08/30_classic_console_global_header_and_promo_code_fix.md)：将所有 Classic `/console` 页面切到数据看板同款模板顶栏，并修正营销福利页优惠码接口路径。
- [反代 IP 登记与多实例接入](trusted-proxy-instance-registration.md)：登记反代节点地址，并在新增网关实例时同步 `TRUSTED_PROXIES` 和逐实例验证。
- [可信代理 IP 多实例登记与真实 IP 排障](../workflows/2026-08/30_trusted_proxy_multi_instance_registration.md)：记录 v244 后的真实 IP 排障证据、根因和生产变更边界。
- [Classic 控制台全局全宽平铺修复](../workflows/2026-08/30_classic_console_global_full_width_flat_layout.md)：取消共享控制台容器的 1440px 居中限制，并将渠道可观测性中心接入同一全宽外壳。
- [zzapi 全局平铺修复版本号更新](../workflows/2026-08/30_zzapi_global_flat_layout_version_bump_release.md)：将根目录 `VERSION` 提升到 `v1.0.0-rc.10.1.10.280`，用于发布 Classic 控制台全局全宽平铺修复。
- [Classic 数据看板全宽平铺修复](../workflows/2026-08/30_classic_dashboard_full_width_flat_layout.md)：取消 Classic 数据看板的 1440px 居中收窄，让主内容按主区域全宽铺开。
- [zzapi 版本号更新与发版](../workflows/2026-08/30_zzapi_version_bump_release.md)：将根目录 `VERSION` 提升到 `v1.0.0-rc.10.1.10.279`，作为 zzapi 的下一版发版号。
- [Classic 控制台页面视觉平铺](../workflows/2026-08/30_classic_console_flat_pages_visual.md)：移除通知中心、发票中心和安全审计页面级大卡片的视觉盒子，同时保留内部业务卡片、Tabs、表格、Banner 与 Modal。
- [Classic Semi UI 样式恢复](../workflows/2026-08/31_classic_semi_styles_restore.md)：恢复完整 Semi UI 样式入口，保留设置页及其他 Classic 页面原有的 Card、分隔线和按钮视觉。
- [OKX 支付宝汇率模块鉴权、OKPay 汇率源与模型广场折扣修复](../workflows/2026-08/30_okx_alipay_rate_module_auth_and_source.md)：扩展资源使用 scoped HttpOnly cookie 桥接后台会话，OKPay 识别 `okx-alipay-rate-module` 并读取模块配置；模型广场恢复 v243 的 `price / usd_exchange_rate` 综合折扣链路。
- [渠道分组绑定部分更新保留修复](../workflows/2026-08/29_channel_group_binding_partial_update.md)：修复省略分组字段的渠道部分 PUT 清空 `channel_groups` 与 abilities 的回归，保留显式替换和空分组拒绝契约。
- [Classic 模型广场卡片计费类型布局修复](../workflows/2026-08/29_model_plaza_card_billing_layout.md)：卡片页脚不再展示分组，只保留计费类型并向左收拢，与性能摘要共享底部基线。
- [Classic 控制台独立页面主内容平铺修复](../workflows/2026-08/29_classic_console_flat_layout.md)：统一七个 Classic 控制台页面的顶部占位、最大宽度、居中和水平内边距，保留通知、发票与安全审计的内部业务 Card/Tabs。
- [Default 模型详情分组折扣与供应商信息收敛](../workflows/2026-08/29_default_model_details_discount_supplier_cleanup.md)：分组定价统一展示 v243 语义的综合折扣并移除重复倍率，供应商信息保持灰色分组 pill 并隐藏模型标签。
- [Classic 模型详情分组与标签展示收敛](../workflows/2026-08/30_classic_model_details_group_tags_cleanup.md)：修复 v276 后 Classic 供应商分组仍彩色、模型标签仍展示的问题。

- [用户搜索类型契约恢复](../workflows/2026-08/29_user_search_type_contract.md)：恢复 `/api/user/search` 的 ID 精确、用户名模糊及 all 综合搜索行为，并记录输入边界与回归测试。

- [Classic 登录会话上限恢复路径修复](../workflows/2026-08/29_classic_login_session_limit_recovery.md)：2026-08-29 历史阶段记录，保留当时 v244 `AUTH_SESSION_LIMIT` 409 的恢复提示并修复 Classic 重复通用错误；普通满员当前行为已由[登录会话满员自动撤销最早会话](../workflows/2026-08/30_auth_session_auto_evict_oldest.md)工作流取代。
- [Classic 启动用户缓存损坏容错](../workflows/2026-09/23_classic_startup_user_cache_recovery.md)：安全读取 Classic `localStorage.user`，清理损坏或非对象缓存并按未登录处理；429、503 和网络错误不触发清理。
- [登录会话满员自动撤销最早会话](../workflows/2026-08/30_auth_session_auto_evict_oldest.md)：活跃会话达到上限时，按创建时间稳定选择并撤销同用户最早旧会话后继续签发；签发窗口限流默认关闭，同时保持 Redis deny fence 的 fail-closed 语义。
- [登录签发次数恢复 v243 兼容默认](../workflows/2026-08/31_auth_session_v243_issuance_compat.md)：默认关闭签发窗口限流，保留正数配置的可选防护和当前服务端 Session 安全机制。
- [密码重置会话撤销缓存故障修复](../workflows/2026-08/29_auth_session_revoke_cache_failure.md)：Redis deny fence 写入失败时仍完成数据库会话撤销，返回可审计错误并保持批量累计进度。
- [登录会话上限原子准入](../workflows/2026-08/29_auth_session_atomic_admission.md)：将活动会话与签发窗口检查和新会话写入置于用户级事务锁内，防止并发登录突破硬上限。
- [Classic 计费说明折扣优先展示](../workflows/2026-09/04_billing_guide_recharge_formula.md)：首屏直接解释“充值优惠 × 分组倍率 = 综合折扣”，完整汇率换算收进详情，实际 token 花费改为次级入口。
- [Classic 渠道关闭通知筛选恢复](../workflows/2026-08/29_classic_channel_notification_filter_restore.md)：为 Classic 通知任务补回状态码筛选和多个报错关键词白名单编辑，并与既有后端 OR 匹配契约对齐。
- [渠道同步审计日志过滤](../workflows/2026-08/29_channel_update_audit_log_filter.md)：ApiPanelWatch 的周期性渠道同步不再写入 `channel.update` 管理审计，模型消费 RPM/TPM 统计口径保持不变。
- [渠道亲和性上游缓存命中弹窗空态修复](../workflows/2026-08/28_channel_affinity_cache_dialog_empty_state.md)：恢复正常亲和性命中日志的 `key_fp`/`key_hint` 索引字段，修复 Classic/Default 弹窗详情映射、usage 字段 presence 与短 key 脱敏，并保留真实空态。
- [渠道亲和性缓存命中率排除失败尝试](../workflows/2026-08/30_channel_affinity_usage_cache_failed_attempts.md)：零用量、客户端取消和异常流不再进入命中率分母；成功且存在有效 token usage 的请求继续统计，并以独立 `v2` 命名空间隔离旧口径。
- [客户端取消与零用量错误分类](../workflows/2026-08/31_client_cancel_zero_usage_classification.md)：已识别的 `client_gone/context canceled` 走退款和客户端取消审计，不再伪装成上游缺少计费信息或性能失败；正常结束但无 usage 仍保留 `empty_response`。
- [Responses 缺失 usage 的本地计费、空流重试与错误日志收敛](../workflows/2026-08/31_responses_missing_usage_local_billing.md)：Responses 有实际输出但上游缺失 usage 时按文本、推理和工具参数本地估算并正常计费；缓冲边界内的纯生命周期空流保持未提交以允许 502 换渠，结算错误只保留一条计费审计日志。
- [v1.0.0-rc.10.1.10.287 生产发版与滚动更新](../workflows/2026-08/31_maolaonewapi_287_release.md)：合并 #132、#137、#138 后发布 `.287`，并按 `maolaoapi`、`maolaoapi-slave-1`、`maolaoapi-slave-2` 顺序逐实例更新。

- [Classic 操练场聊天认证修复](../workflows/2026-08/28_classic_playground_auth.md)：操练场的非流式和 SSE 请求在创建时动态读取当前登录态并发送 Bearer 令牌，保持 `/pg/chat/completions` 的既有后端鉴权边界。
- [流式客户端断开归因回归修复](../workflows/2026-08/28_stream_client_gone_regression.md)：恢复 v243 的上游请求上下文绑定、客户端断开归因、ping/扫描器终止竞态保护，并记录 `.267` 线上只读诊断与滚动发布验收指标。

- [异步图片任务与普通模型限流隔离](../workflows/2026-08/29_async_image_rate_limit_isolation.md)：恢复异步任务提交的历史限流边界，保留专用用户/令牌任务准入，并说明当前尚无通用令牌 RPM 配置。
- [异步图片任务拒绝错误双语提示](../workflows/2026-08/30_async_image_rejection_bilingual_error.md)：异步图片与 Canvas 图片任务的安全拒绝提示同时提供中英文，避免任务日志只显示英文。
- [OpenAI/Codex 流式末块工具调用保留](../workflows/2026-08/28_openai_codex_stream_terminal_tool_calls.md)：修复未请求 usage 时，末尾携带 usage 的工具调用块被错误过滤的问题。
- [渠道并发上限后端能力恢复](../workflows/2026-08/29_channel_concurrency_backend_restore.md)：恢复渠道并发字段、选择器过滤、请求生命周期释放和标签批量更新；明确 d182efadc 合并丢失根因、数据库列兼容性及多实例限制。
- [三容器渠道并发统一计数](../workflows/2026-08/30_channel_concurrency_multi_instance.md)：使用共享 Redis 租约按渠道合计三个容器的占用，覆盖原子抢占、精确释放、续期、故障关闭和串行发布验收。
- [空用量日志与渠道并发槽位泄漏修复](../workflows/2026-08/30_zero_usage_and_channel_concurrency_leak.md)：修复自动渠道测试和 Remix 入口未释放并发槽位，并将无实际 usage 的结算记录标记为错误、排除性能成功率。
- [多实例认证、用户创建与 Classic 令牌限流回归](../workflows/2026-08/28_auth_user_create_and_token_rate_limit_regression.md)：统一多实例会话刷新使用的 `sid`，批量读取 Classic 令牌 key，且为注册与后台创建用户补齐默认分组。
- [Classic 控制台首页顶栏视觉对齐](../workflows/2026-08/26_classic_console_header_visual_parity.md)：`/console` 复用模型广场模板顶栏外壳，同时保持控制台侧栏入口与导航状态隔离。
- [Classic 负载均衡多节点实例展示](../workflows/2026-08/28_classic_load_balance_system_instances.md)：Classic 性能设置页复用系统实例心跳接口，展示多节点负载均衡部署下各实例的 CPU、内存、磁盘、角色和心跳。
- [Classic 模型广场概览视觉对齐](../workflows/2026-08/26_classic_model_plaza_visual_parity.md)：对齐新版模型广场的分组稳定色、成功率语义色和低噪声折扣 badge。
- [Classic 模型广场卡片高度统一](../workflows/2026-08/26_classic_model_plaza_card_height_alignment.md)：移除会随模型能力变化的卡片标签，仅保留分组、计费和性能摘要。
- [模型广场顶栏与渠道分组显示名回归修复](../workflows/2026-08/25_marketplace_header_channel_group_display.md)：核验 #68/#72/#76/#78 历史后，只提取非动态路由的 Classic 顶栏布局与渠道分组显示名修复。
- [单渠道监控开关定时测试修复](../workflows/2026-08/24_channel_monitor_override.md)：定时渠道测试尊重 `settings.monitor_enabled=false`，同时保留手动批量测试的全量语义。
- [渠道启停旧版 PUT 请求兼容](../workflows/2026-08/21_channel_status_legacy_put_compat.md)：兼容旧前端 `PUT /api/channel/` 的 `id + status` 启停请求，同时继续拒绝混合状态字段的普通渠道编辑。
- [渠道管理 API 限流隔离](../workflows/2026-08/29_channel_admin_rate_limit_isolation.md)：已确认的管理员/Root 管理凭证不再与普通 API 共享渠道写请求的全局 GA 桶，鉴权和权限边界保持不变。
- [客户端错误替换仅作用于上游错误](../workflows/2026-08/21_client_error_replacement_upstream_only.md)：客户端错误消息替换只处理上游响应错误，本地预扣费和余额不足不再被替换成通用异常文案。
- [渠道启停通知改用通知中心 Telegram](../workflows/2026-08/21_channel_notification_telegram.md)：自动禁用和自动恢复渠道改由通知中心配置的 Telegram Bot 任务发送，并提供多语言事件标签与模板变量编辑说明。
- [Classic 通知任务弹窗移动端适配与关键词输入优化](../workflows/2026-08/29_classic_notification_mobile_filters.md)：报错关键词改为一行一个的 TextArea（兼容 LF/CRLF），并为 Semi 实际对话框及内容层补齐专用窄屏几何边界，内容区可滚动且 footer 保持可达。
- [令牌周期额度限制](../workflows/2026-08/21_token_period_quota.md)：为令牌提供可选的 1 天或 7 天额度上限，并覆盖并发预扣、结算、退款与兼容性约束。
- [钱包额度 BIGINT 迁移](../workflows/2026-08/22_wallet_quota_bigint_migration.md)：将钱包、充值、订阅返佣和返佣账本额度迁移到有符号 64 位存储，同时保留单次请求计费边界。
- [充值成功日志余额快照审计恢复](../workflows/2026-08/29_topup_balance_audit.md)：在同一充值事务内恢复余额前后、到账额度、订单号和实付金额审计，并覆盖重复回调与管理员补单幂等语义。
- [返佣记录冲突目标一致性修复](../workflows/2026-08/29_affiliate_record_conflict_target.md)：统一返佣记录四字段幂等键，修复 PostgreSQL `ON CONFLICT` 与历史唯一索引不一致导致的充值事务回滚。
- [返佣异常检测排除支付 IP](../workflows/2026-08/30_affiliate_fraud_payment_ip_filter.md)：异常检测只使用登录和注册 IP，过滤历史 `payment`、`topup` 等支付动作，并在重新扫描时刷新仍处于检测状态的警报。
- [返佣提现实际打款与收款信息展示](../workflows/2026-09/04_affiliate_withdrawal_payout_display.md)：提现提交时锁定人民币/USDT 实际打款金额和汇率，用户与管理员端结构化展示收款信息并支持复制 USDT 地址。
- [管理员调整余额的目标用户日志可见性](../workflows/2026-09/04_target_user_quota_audit_visibility.md)：余额增减与覆盖日志重新归属目标用户，同时保留后台审计信息并剥离用户响应中的管理员 IP。
- [Classic 模型广场新版模板布局迁移](../workflows/2026-08/22_classic_model_plaza_template_migration.md)：将新版模型广场的布局和筛选交互移植到 Classic，同时保留旧版计费、性能、折扣和批量操作能力。
- [Classic 操练场图片附件与分组模型筛选](../workflows/2026-08/21_playground_image_upload_group_model.md)：移除图片地址配置，支持输入框粘贴/上传图片，并按当前分组加载模型。
- [zzapi 自更新检查路由与跳转修复](../workflows/2026-08/21_zzapi_self_update_routes.md)：恢复后台检查更新与一键更新接口，当前默认 Release 仓库指向 `moeacgx/NewAPI-Mao`，Classic 详情跳转使用后端 Release URL。
- [Canvas 预检跨域失败修复](../workflows/2026-08/28_canvas_preflight_cors.md)：修复外部 Infinite Canvas 通过 NewAPI 直登入口调用时，`OPTIONS /canvas/**` 落入前端首页导致真实请求未发出的问题。
- [异步图片编辑模型解析回归修复](../workflows/2026-08/28_async_image_edit_model_regression.md)：修复官方主线合并后 `/canvas/v1/images/edits` multipart 异步重放无法提取模型、任务统一失败的问题。
- [数据库业务日志自动保留清理](../workflows/2026-08/20_log_retention_cleanup.md)：新增 `LogRetentionDays` 配置，主节点按保留天数每小时小批量清理数据库 `logs` 表，Classic 与 Default 日志设置页同步提供入口。
- [Default 渠道根路径 404 修复](../workflows/2026-08/18_channel_root_path_compatibility.md)：Default 渠道页改用带尾斜杠的根列表/创建接口，后端同时注册 `/api/channel` 与 `/api/channel/`，避免新模板渠道页 404。

- [安全审计规则范围全选](../workflows/2026-08/19_security_audit_scope_select_all.md)：为屏蔽词和官方风控的指定渠道、指定分组下拉增加安全的全选入口。
- [任务日志分组显示名称修复](../workflows/2026-08/20_task_log_group_display_name.md)：任务日志响应补齐当前分组显示名，兼容旧版 `UserUsableGroups` 标识，Classic 分组列优先展示显示名称并保留内部标识兼容。
- [Docker 发布目标与版本回退修复](../workflows/2026-08/18_docker_release_ghcr_version_regression.md)：恢复本仓库 GHCR 多架构发布，并确保镜像内版本与 Git 标签一致。
- [Release 工作流仅构建 Linux 二进制](../workflows/2026-08/29_linux_only_release_workflow.md)：保留 Linux amd64/arm64 二进制发布，移除 macOS/Windows 二进制 job，Docker 多架构镜像流程不变。
- [Compact 模型重定向与渠道测试兼容](../workflows/2026-08/19_compact_model_channel_test_compat.md)：修复 Compact 别名重定向到普通 Responses 模型后，渠道测试请求类型未同步的问题。

- [Quota Hub sidecar 多轮对话修复与缓存验证](../workflows/2026-08/16_quota_hub_sidecar_multiturn_cache.md): Quota Hub OpenAI-compatible sidecar 改为把多轮 history 渲染成上游单条 message，并确认 prompt cache 当前无可见命中。
- [充值确认实付金额手续费提示](../workflows/2026-08/15_topup_payment_fee_included_hint.md): Classic 与 Default 的充值确认弹窗在最终实付金额标签明确标注已包含手续费，金额仍以服务端预览为准。

- [模型重定向对普通用户隐藏](../workflows/2026-08/15_usage_logs_hide_model_redirect.md): 普通用户的 usage logs 与 task logs 不再展示实际上游模型，管理员视图保留完整重定向信息。

- [渠道映射 compact 别名端点修正](../workflows/2026-08/14_channel_test_mapped_compact_alias.md): 自动测试和正式请求先尊重显式 compact 别名映射，映射到普通模型时走普通 Responses 上游。
- [图片编辑路由公式计费](../workflows/2026-08/14_image_edit_route_formula_pricing.md): `image.edit` 路由可用安全表达式按尺寸、质量、输入图像素和自定义变量计算最终按次单价。
- [模型广场原价噪音收敛](../workflows/2026-08/12_model_plaza_original_price_noise.md): 模型广场只显示有折扣的折扣标签，不再逐行展示原价。
- [Image edit extra parameter pricing](../workflows/2026-08/11_image_edit_extra_param_pricing.md): additive `extra_params` pricing for input image counts on image edit routes.
- [AtlasCloud Canvas b64 download 403](../workflows/2026-08/12_atlascloud_canvas_b64_download_403.md): authenticated media download handling for AtlasCloud output URL to base64 conversion in Canvas image tasks.
- [Downstream request ID header](../workflows/2026-08/07_downstream_request_id_header.md): forwards the Gin context request ID to OpenAI-compatible upstreams as `X-Downstream-Request-ID`.
- [返佣动态隐私与用户邀请汇总](../workflows/2026-08/13_affiliate_privacy_admin_summary.md): 普通用户返佣动态只返回下级脱敏名称，管理员用户邀请页直接展示搜索范围产生充值、产生额度、返佣和可提现汇总。
- [异步图片使用日志时间对齐](../workflows/2026-08/13_async_image_usage_log_alignment.md): 成功使用日志按任务结束时间落库，并单独展示图片交付数量与计费标记。

- [扩展模块开发](extensions.md)：可信的一方页面默认使用 `native v1` 宿主原生 UI；内置 `channel-quality` 的原生入口由可读页面经 Bun 构建生成，不再手改压缩 JS。
- [渠道可观测性后端](channel-observability.md)：采集、聚合、健康/错误统计与 HTTP 契约。
- [渠道尝试事件流](channel-event-feed.md)：外部只读授权、受限增量游标、提交水位与采集缺口。
- [渠道可观测性前端](channel-observability-frontend.md)：Default/Classic 双模板页面、统一窗口、三类比例、稀疏矩阵、覆盖状态与原生构建。
- [对话归档扩展](extensions.md)：按分组和用户筛选保存清洗后的对话，并提供 Root 在线预览；Realtime 文本增量在连接结束时合并归档。
- [通知中心与模块事件](notifications.md)
- [本项目二次开发能力](custom-development.md)
- [邀请制注册](invitation-registration.md)：公开注册关闭后，仅允许有效、未被风控封禁的邀请码创建密码或 OAuth 新用户。
- [安全审计](prompt-security-audit.md)：内置 Root 页面、屏蔽词、上游策略（含 `cyber_policy` 与生物风险）、Qwen3Guard 门禁、加密事件与持久任务队列。
- [安全审计上游策略来源泛化](../workflows/2026-09/03_security_audit_policy_sources.md)：会话屏蔽与自动禁用支持按 `policy_action_sources` 选择 cyber 与生物风险来源。
- [Classic 安全审计策略来源加载修复](../workflows/2026-09/03_classic_security_audit_policy_sources_load.md)：修复 Classic 配置归一化时将 `Set` 当作数组调用，避免安全审计所有标签页无法打开。
- [Classic 动态分块静态资源兜底边界](../workflows/2026-07/28_classic_dynamic_chunk_asset_fallback.md)
- [分组特殊倍率镜像同步修复记录](../workflows/2026-07/24_group_group_ratio_mirror_sync.md)
- [全局网页限流与静态资源边界](../workflows/2026-07/24_global_web_rate_limit_static_assets.md)
- [上游流式断开错误中文说明](../workflows/2026-07/24_upstream_stream_disconnect_chinese_hint.md)
- [客户端取消流式请求的 500 展示修复](../workflows/2026-08/09_client_stream_cancel_error.md)
- [单 Key 渠道 429 重试去重](../workflows/2026-07/24_single_key_429_retry_dedup.md)
- [v244 上游容量限流重试回归修复](../workflows/2026-08/31_v244_upstream_capacity_retry_regression.md)：恢复 HTTP 200 Responses 流内官方容量错误的 429 归一、跨渠道重试、统一客户端文案和自动禁用豁免。
- [图片编辑路由规格计费](../workflows/2026-08/06_image_edit_route_pricing.md)
- [自引用渠道防护修复记录](../workflows/2026-07/24_self_referential_channel_guard.md)
- [Classic 通知任务 Chat ID 未确认输入修复记录](../workflows/2026-07/24_classic_notification_chat_id_pending_input.md)
- [发票管理单条与批量删除工作记录](../workflows/2026-07/24_invoice_admin_soft_delete.md)
- [开票充值不享受折扣](../workflows/2026-08/06_invoice_topup_discount_policy.md)
- [客户端错误响应替换、403 重试与邀请权限](../workflows/2026-08/06_client_error_retry_and_invitation_permission.md)
- [单 Key 渠道监控自动恢复](../workflows/2026-08/09_channel_monitor_single_key_auto_recovery.md)
- [渠道代理与 HTTP 传输配置保存校验](../workflows/2026-08/09_channel_settings_transport_validation.md)
- [单分组普通上游失败重试兜底](../workflows/2026-08/09_single_group_retry_fallback.md)
- [Docker Release relaykit 本地模块复制修复](../workflows/2026-08/09_docker_release_relaykit_go_mod.md)
- [Open Issues #14/#16/#17/#18/#20 修复记录](../workflows/2026-08/09_open_issues_resolution.md)
- [任务日志图片预览链接恢复](../workflows/2026-08/10_task_log_image_preview_restore.md)
- [令牌分组错误显示当前名称](../workflows/2026-07/25_token_group_error_display_name.md)
- [充值余额与订阅套餐用途提示](../workflows/2026-07/26_recharge_balance_subscription_notice.md)
- [充值余额与订阅套餐用途提示验证记录](../workflows/2026-07/26_topup_balance_subscription_notice.md)
- [充值用途提示跟随余额购买订阅开关](../workflows/2026-07/27_balance_subscription_notice_toggle.md)
- [渠道并发上限缓降与后端恢复记录](../workflows/2026-08/29_channel_concurrency_backend_restore.md)
- [BEpusdt EVM 扫描漏单修复记录](../workflows/2026-07/26_bepusdt_callback_rpc_scanner.md)
- [多分组重试的当前分组选渠道约束](../workflows/2026-07/26_channel_retry_group_isolation.md)
- [数据库选渠与渠道当前分组一致性](../workflows/2026-07/30_channel_retry_current_group_consistency.md)
- [独立分组与令牌绑定冲突](../workflows/2026-07/26_exclusive_token_group.md)
- [模型广场分组显示与状态回归修复](../workflows/2026-08/18_model_plaza_display_regression.md)
- [模型广场四段式状态条](../workflows/2026-07/26_model_plaza_status_segments.md)
- [模型广场性能摘要布局与可用状态](../workflows/2026-07/28_model_plaza_performance_layout_availability.md)
- [模型广场卡片与性能详情展示范围修正](../workflows/2026-07/28_model_plaza_card_scope_correction.md)
- [模型广场失败过滤规则](../workflows/2026-07/29_model_plaza_failure_filter_rules.md)
- [AtlasCloud 图像与视频渠道适配](../workflows/2026-08/03_atlascloud_image_video_channel.md)
- [渠道分组复制当前显示名称](../workflows/2026-07/27_channel_group_copy_display_name.md)
- [新建分组内部标识跟随 ID](../workflows/2026-07/27_group_code_follows_id.md)
- [旧分组标识显式迁移为稳定 ID](../workflows/2026-07/27_group_code_explicit_migration.md)
- [OpenAI/Codex 首字延迟排查与 Claude 方向排除](../workflows/2026-07/27_claude_compatible_ttft_http2.md)
- [公告 Unicode 字符长度校验修复](../workflows/2026-07/27_announcement_unicode_length_validation.md)
- [图片模型误用 Chat/Responses 端点的自动路由](../workflows/2026-07/29_image_model_endpoint_auto_route.md)
- [操练场图片模型响应改为非流式显示](../workflows/2026-07/29_playground_image_response_non_stream.md)
- [私有仓库自更新适配](../workflows/2026-07/29_self_update_private_repository.md)
- [安全审计屏蔽词规则作用范围修正](../workflows/2026-07/29_security_audit_rule_scope.md)
- [安全审计屏蔽词规则默认收起](../workflows/2026-07/31_security_audit_sensitive_rule_collapsible.md)
- [Classic 屏蔽词指定分组保存校验修复](../workflows/2026-08/01_classic_sensitive_group_target_validation.md)
- [屏蔽词组合范围与审计路由展示完善](../workflows/2026-08/01_sensitive_rule_combined_routes_and_event_display.md)
- [安全审计令牌绑定分组快照](../workflows/2026-08/01_security_audit_token_group_snapshot.md)
- [安全审计移除通用身份验证](../workflows/2026-07/29_security_audit_remove_secure_verification.md)
- [安全审计保留完整审核正文](../workflows/2026-07/29_security_audit_full_prompt_visibility.md)
- [安全审计上下文方向标签与筛选](../workflows/2026-07/29_security_audit_context_direction_filter.md)
- [安全审计归档密钥门禁与模型字段修复](../workflows/2026-07/29_security_audit_archive_secret_model.md)
- [安全审计命中触发词与正文高亮](../workflows/2026-07/29_security_audit_matched_keywords.md)
- [安全审计官方风控 cyber_policy 筛选标识](../workflows/2026-07/29_security_audit_cyber_policy_filter.md)
- [安全审计 cyber_policy 渠道与分组作用范围](../workflows/2026-07/29_security_audit_cyber_policy_scope.md)
- [安全审计用户官方风控窗口累计次数](../workflows/2026-07/29_security_audit_user_cyber_policy_count.md)
- [官方风控封禁窗口重置与自动处置](../workflows/2026-08/06_cyber_policy_window_reset_and_auto_ban_only.md)
- [官方风控 cyber_policy 会话屏蔽](../workflows/2026-08/14_security_audit_cyber_session_block.md)
- [安全审计事件渠道与分组快照](../workflows/2026-07/29_security_audit_event_channel_group_snapshot.md)
- [安全审计按用户名筛选事件](../workflows/2026-07/31_security_audit_username_filter.md)
- [安全审计关键词智能边界与处理结果筛选](../workflows/2026-07/31_security_audit_keyword_boundary.md)
- [安全审计事件渠道筛选与列表展示](../workflows/2026-08/06_security_audit_event_filter_display.md)
- [官方风控范围累计与自更新资产修复](../workflows/2026-07/30_security_audit_scope_count_and_release_assets.md)
- [安全审计自动封禁分组白名单](../workflows/2026-07/31_security_audit_auto_ban_group_whitelist.md)
- [请求归档范围：全部请求或仅审计事件](../workflows/2026-07/31_request_archive_scope.md)
- [请求归档按审计来源、渠道和分组筛选](../workflows/2026-08/01_request_archive_event_filters.md)
- [请求归档改用可审阅 JSON 存储](../workflows/2026-08/05_request_archive_json_storage.md)
- [运行日志存储与轮转优化](../workflows/2026-08/01_log_storage_rotation.md)
- [屏蔽词客户端中英文错误与状态契约](../workflows/2026-07/29_sensitive_word_client_error_status.md)
- [内容审计阻断 403 修复反思](../workflows/2026-07/30_reflection_bugfix_sensitive_audit_403.md)
- [CC Switch 自定义 API 地址](../workflows/2026-07/30_ccswitch_custom_api_address.md)
- [前端 CPU 与内存异常修复记录](../workflows/2026-07/31_frontend_cpu_memory_performance.md)
- [异步图片失败使用日志补齐](../workflows/2026-07/31_async_image_failure_usage_log.md)
- [任务日志图片预览性能优化记录](../workflows/2026-07/31_task_log_image_preview_performance.md)

文档中的 API 路径以当前源码为准；部署或升级前请先确认分支版本。

## 官方 JS Task Plugin 后端

见 [官方任务插件后端](official-task-plugins.md)：内置插件与原生任务并存，默认关闭；生产资源签名和 S3 尚未验收。
