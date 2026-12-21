package model

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// 旧版本或扩展可能把配置写进 options。备份控制项永远不进入任何分段。
func snapshotOptionScope(key string) string {
	key = strings.ToLower(strings.TrimSpace(key))
	compact := strings.NewReplacer("_", "", ".", "", "-", "", ":", "").Replace(key)
	if key == "" || strings.Contains(compact, "backup") || strings.HasPrefix(compact, "databasemanagement") ||
		strings.HasPrefix(compact, "databasemaintenance") || strings.HasPrefix(compact, "r2") ||
		strings.Contains(compact, "r2access") || strings.Contains(compact, "r2secret") {
		return ""
	}
	for _, part := range []string{"group", "affiliate", "subscription", "quota", "payment", "topup", "price", "ratio", "billing", "stripe", "waffo", "creem", "epay", "okpay", "bepusdt", "promo", "invoice", "checkin"} {
		if strings.Contains(compact, part) {
			return snapshotCore
		}
	}
	return snapshotDaily
}

// 只认业务 JSON 中的真实标记。错误日志正文里出现相同文字不能当成待核账记录。
func snapshotSettlementPending(metadata string) bool {
	if !strings.Contains(metadata, "settlement_pending") {
		return false
	}
	var flags struct {
		Pending bool `json:"settlement_pending"`
		Admin   struct {
			Pending bool `json:"settlement_pending"`
		} `json:"admin_info"`
	}
	return common.UnmarshalJsonStr(metadata, &flags) == nil && (flags.Pending || flags.Admin.Pending)
}

// 充值、管理审计会在 other 内重复记录请求 IP。RawMessage 保留金额和长整型的原始精度。
func snapshotLogMetadata(metadata string) (string, error) {
	if !strings.Contains(metadata, `ip"`) {
		return metadata, nil
	}
	var fields map[string]json.RawMessage
	if common.UnmarshalJsonStr(metadata, &fields) != nil {
		return metadata, nil
	}
	changed := false
	for _, section := range []string{"", "admin_info", "audit_info"} {
		obj := fields
		if section != "" {
			raw, exists := fields[section]
			if !exists {
				continue
			}
			obj = nil
			if common.Unmarshal(raw, &obj) != nil {
				continue
			}
		}
		before := len(obj)
		for _, key := range []string{"ip", "request_ip", "request_ip_source", "caller_ip", "callback_ip", "server_ip", "client_ip", "user_ip", "remote_ip"} {
			delete(obj, key)
		}
		if len(obj) == before {
			continue
		}
		changed = true
		if section != "" {
			data, err := common.Marshal(obj)
			if err != nil {
				return "", err
			}
			fields[section] = data
		}
	}
	if !changed {
		return metadata, nil
	}
	data, err := common.Marshal(fields)
	return string(data), err
}

func (r snapshotRow) pendingTask() bool {
	status := r.text("status")
	if status != TaskStatusSuccess && status != TaskStatusFailure {
		return true
	}
	if status == TaskStatusFailure && (r.value("quota") == nil || r.number("quota") != 0) {
		return true
	}
	if _, isTask := r.model.(*Task); !isTask {
		return false
	}
	if r.text("refund_reconciliation_state") != "" {
		return true
	}
	private := r.text("private_data")
	if !strings.Contains(private, "refund_reconciliation") && !strings.Contains(private, "settlement_pending") {
		return false
	}
	var markers struct {
		Refund  json.RawMessage `json:"refund_reconciliation"`
		Pending bool            `json:"settlement_pending"`
	}
	// 旧版遗留的退款标记可能只有 JSON，解析失败时保留可供人工核对的原行。
	if common.UnmarshalJsonStr(private, &markers) != nil {
		return true
	}
	return markers.Pending || (len(markers.Refund) > 0 && !bytes.Equal(markers.Refund, []byte("null")))
}

type snapshotCharge struct {
	request string
	user    int64
}

type snapshotDependencies struct {
	charges  map[snapshotCharge]int64
	channels map[int64]bool
	vendors  map[int64]bool
}

func newSnapshotDependencies() snapshotDependencies {
	return snapshotDependencies{make(map[snapshotCharge]int64), make(map[int64]bool), make(map[int64]bool)}
}

func (d *snapshotDependencies) observe(r snapshotRow) {
	switch r.model.(type) {
	case *Task, *Midjourney, *TokenGroupBinding:
		if channel := r.number("channel_id"); channel > 0 {
			d.channels[channel] = true
		}
	case *Channel:
		if vendor := r.number("vendor_id"); vendor > 0 && r.scope == snapshotCore {
			d.vendors[vendor] = true
		}
	}
	var request string
	switch r.model.(type) {
	case *Task:
		request = r.text("task_id")
	case *Midjourney:
		request = r.text("mj_id")
		if channel := r.number("billing_channel_id"); channel > 0 {
			d.channels[channel] = true
		}
	default:
		return
	}
	if request == "" {
		return
	}
	submitted := r.number("submit_time")
	if submitted >= 1_000_000_000_000 {
		submitted /= 1000
	}
	key := snapshotCharge{request, r.number("user_id")}
	if before, exists := d.charges[key]; !exists || submitted < before {
		d.charges[key] = submitted
	}
}

// FindImageTaskBillingEvidence 按请求、用户、提交时间查找正扣款。保留全部候选，
// 避免将原本存在歧义的多条扣款错误地变成一条可退款的记录。
func (d *snapshotDependencies) logScope(r snapshotRow, usageAt int64) string {
	switch r.number("type") {
	case LogTypeLogin:
		return ""
	case LogTypeError:
		if snapshotSettlementPending(r.text("other")) {
			return snapshotCore
		}
		return ""
	case LogTypeConsume:
		created := r.number("created_at")
		key := snapshotCharge{r.text("request_id"), r.number("user_id")}
		if since, ok := d.charges[key]; ok && r.number("quota") > 0 && created >= since {
			return snapshotCore
		}
		if usageAt > 0 && created >= usageAt-snapshotDay && created <= usageAt {
			return snapshotUsage
		}
		return ""
	default:
		return snapshotCore
	}
}

// 只核对需要长期存在的引用。已硬删账户留下的历史订单、已清理的日志等允许悬空。
// 键为 GORM 模型名，列名来自对应模型。按父表在前的顺序流式核对。
var snapshotReferences = map[string]map[string]string{
	"User": {"group_id": "Group"}, "Token": {"user_id": "User"},
	"TokenGroupBinding": {"token_id": "Token", "group_id": "Group"},
	"GroupAlias":        {"group_id": "Group"}, "AutoGroupMember": {"group_id": "Group"},
	"GroupTagBinding":   {"tag_id": "GroupTag", "group_id": "Group"},
	"UserOAuthBinding":  {"user_id": "User", "provider_id": "CustomOAuthProvider"},
	"PasskeyCredential": {"user_id": "User"}, "ExternalIdentityClaim": {"user_id": "User"},
	"TwoFA": {"user_id": "User"}, "TwoFABackupCode": {"user_id": "User"},
	"UserSubscription": {"plan_id": "SubscriptionPlan"}, "SubscriptionOrder": {"plan_id": "SubscriptionPlan"},
	"RedemptionUsage": {"redemption_id": "Redemption"}, "TopUpPaymentAttempt": {"top_up_id": "TopUp"},
	"InvoiceOrderLink": {"invoice_id": "InvoiceRecord"},
	"PromoCodeUsage":   {"promo_code_id": "PromoCode"}, "PromoCodeReservation": {"promo_code_id": "PromoCode"},
	"BenefitActivityGroup": {"activity_id": "BenefitActivity", "group_id": "Group"},
	"BenefitActivityShare": {"activity_id": "BenefitActivity"},
	"BenefitUserVoucher":   {"activity_id": "BenefitActivity", "share_id": "BenefitActivityShare"},
	"BenefitVoucherLedger": {"voucher_id": "BenefitUserVoucher"},
	"GameWallet":           {"user_id": "User"}, "GamePredictionOption": {"prediction_id": "GamePrediction"},
	"GamePredictionBet":     {"prediction_id": "GamePrediction", "option_id": "GamePredictionOption", "wallet_id": "GameWallet"},
	"GameWalletTransaction": {"wallet_id": "GameWallet"},
	"PromptTemplateGroup":   {"template_id": "PromptTemplate", "group_id": "Group"},
	"TokenPromptBinding":    {"template_id": "PromptTemplate", "token_id": "Token"},
	"PromptSkillRecord":     {"template_id": "PromptTemplate"}, "PromptSkillFile": {"template_id": "PromptTemplate"},
	"PromptSkillChunk":    {"template_id": "PromptTemplate"},
	"ChannelGroupBinding": {"channel_id": "Channel", "group_id": "Group"}, "Ability": {"channel_id": "Channel", "group_id": "Group"},
	"TicketMessage": {"ticket_id": "Ticket"}, "TicketActionLog": {"ticket_id": "Ticket"},
	"SupplierApplicationMessage": {"application_id": "SupplierApplication"}, "SupplierApplicationQuote": {"application_id": "SupplierApplication"},
	"SupplierApplicationRead": {"application_id": "SupplierApplication"},
	"NotificationTask":        {"bot_id": "NotificationBot"}, "NotificationTaskEvent": {"task_id": "NotificationTask"},
	"NotificationTarget": {"task_id": "NotificationTask"},
}

type snapshotState struct {
	snapshotDependencies
	info          *SnapshotInfo
	ids           map[string]map[int64]bool
	override      map[int64]bool
	coreCharges   map[[32]byte]int
	orders        map[snapshotOrderKey]snapshotOrder
	invoices      map[int64]int64
	subscriptions map[int64]int64
}

type snapshotOrderKey struct {
	kind  string
	trade string
}

type snapshotOrder struct {
	id   int64
	user int64
}

func newSnapshotState(info *SnapshotInfo) *snapshotState {
	state := &snapshotState{
		snapshotDependencies: newSnapshotDependencies(), info: info,
		ids: make(map[string]map[int64]bool), override: make(map[int64]bool), coreCharges: make(map[[32]byte]int),
		orders: make(map[snapshotOrderKey]snapshotOrder), invoices: make(map[int64]int64),
		subscriptions: make(map[int64]int64),
	}
	for _, refs := range snapshotReferences {
		for _, parent := range refs {
			state.ids[parent] = make(map[int64]bool)
		}
	}
	// 核心数据仍需保留原渠道编号用于核账，日更中的旧渠道及其路由不能复活。
	for _, id := range info.MissingChannelIDs {
		state.override[id] = true
	}
	return state
}

func (state *snapshotState) accept(r snapshotRow, summaryDays int, encoded []byte) (bool, error) {
	switch r.model.(type) {
	case *TopUp, *SubscriptionOrder:
		kind := InvoiceSourceTopUp
		if _, ok := r.model.(*SubscriptionOrder); ok {
			kind = InvoiceSourceSubscription
		}
		if trade := r.text("trade_no"); trade != "" {
			key := snapshotOrderKey{kind, trade}
			if _, exists := state.orders[key]; exists {
				return false, errors.New("同类订单交易号重复")
			}
			state.orders[key] = snapshotOrder{r.number("id"), r.number("user_id")}
		}
	case *TopUpPaymentAttempt:
		order, ok := state.orders[snapshotOrderKey{InvoiceSourceTopUp, r.text("trade_no")}]
		if !ok || order.id != r.number("top_up_id") {
			return false, errors.New("支付尝试的充值单编号与交易号不匹配")
		}
	case *InvoiceRecord:
		state.invoices[r.number("id")] = r.number("user_id")
	case *InvoiceOrderLink:
		owner, exists := state.invoices[r.number("invoice_id")]
		order, ok := state.orders[snapshotOrderKey{r.text("source_type"), r.text("source_id")}]
		if !exists || !ok || owner != r.number("user_id") || order.user != owner {
			return false, errors.New("发票、开票明细与来源订单不匹配")
		}
	case *UserSubscription:
		state.subscriptions[r.number("id")] = r.number("user_id")
	case *SubscriptionPreConsumeRecord:
		// 管理员可以硬删历史订阅；仍存在的订阅必须与预扣记录属于同一用户。
		if owner, exists := state.subscriptions[r.number("user_subscription_id")]; exists && owner != r.number("user_id") {
			return false, errors.New("订阅与预扣记录的用户不匹配")
		}
	case *Option:
		if snapshotOptionScope(r.text("key")) != r.scope {
			return false, errors.New("配置不属于声明的分段")
		}
	case *Task, *Midjourney:
		if !r.pendingTask() {
			return false, errors.New("快照包含已结清任务")
		}
	case *Log:
		return state.acceptLog(r, encoded)
	case *QuotaData:
		ts := r.number("created_at")
		if ts < state.info.DailyAt-int64(summaryDays)*snapshotDay || ts > state.info.DailyAt {
			return false, errors.New("汇总记录超出保留范围")
		}
	case *Channel:
		id := r.number("id")
		if r.scope == snapshotCore {
			if !state.channels[id] {
				return false, errors.New("核心分段含无关渠道")
			}
			state.override[id] = true
		} else if state.override[id] {
			return false, nil
		}
	case *ChannelGroupBinding, *Ability:
		if state.override[r.number("channel_id")] != (r.scope == snapshotCore) {
			if r.scope == snapshotDaily {
				return false, nil
			}
			return false, errors.New("核心路由缺少对应渠道")
		}
	case *Vendor:
		if state.vendors[r.number("id")] != (r.scope == snapshotCore) {
			if r.scope == snapshotDaily {
				return false, nil
			}
			return false, errors.New("核心分段含无关供应商")
		}
	}
	state.observe(r)
	model := r.modelName
	if ids := state.ids[model]; ids != nil {
		ids[r.number("id")] = true
	}
	if r.value("deleted_at") != nil {
		return true, nil
	}
	for column, parent := range snapshotReferences[model] {
		if id := r.number(column); id > 0 && !state.ids[parent][id] {
			return false, fmt.Errorf("%s 缺少关联的 %s 记录", column, parent)
		}
	}
	return true, nil
}

func (state *snapshotState) acceptLog(r snapshotRow, encoded []byte) (bool, error) {
	metadata := r.text("other")
	clean, err := snapshotLogMetadata(metadata)
	if err != nil || clean != metadata {
		return false, errors.New("日志包含不应备份的地址字段")
	}
	scope := state.logScope(r, state.info.UsageAt)
	if r.number("type") == LogTypeConsume {
		if r.scope == snapshotUsage {
			ts := r.number("created_at")
			if ts < state.info.UsageAt-snapshotDay || ts > state.info.UsageAt {
				return false, errors.New("消费明细超出时间窗口")
			}
		}
		if scope == snapshotCore {
			// 不同时间点的消费窗口可能与当前扣款重叠。按整行和出现次数消重，
			// 不能按 id 合并 ClickHouse 中 id 同为 0 的不同扣款。
			digest := sha256.Sum256(encoded)
			if r.scope == snapshotCore {
				state.coreCharges[digest]++
			} else if state.coreCharges[digest] > 0 {
				state.coreCharges[digest]--
				return false, nil
			}
		}
	}
	if r.scope != scope {
		return false, errors.New("日志不属于声明的分段")
	}
	return true, nil
}

func (state *snapshotState) missingChannels() []int64 {
	var missing []int64
	for id := range state.channels {
		if !state.ids["Channel"][id] {
			missing = append(missing, id)
		}
	}
	slices.Sort(missing)
	return missing
}
