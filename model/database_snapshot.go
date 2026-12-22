package model

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm/schema"
)

const (
	snapshotCore  = "core"
	snapshotDaily = "daily"
	snapshotUsage = "usage"
	snapshotDay   = 24 * 60 * 60
)

// SnapshotTable 以 (Scope, Name) 为唯一标识。Sequence 是已分配的最大序号，
// 包括因保留策略未导出的行。块按原顺序读取，空表也必须出现在清单中。
type SnapshotTable struct {
	Name        string   `json:"name"`
	Scope       string   `json:"scope"`
	Columns     []string `json:"columns"`
	Rows        int64    `json:"rows"`
	Blocks      []string `json:"blocks"`
	Anchors     []int64  `json:"anchors"`
	Sequence    int64    `json:"sequence,omitempty"`
	SummaryDays int      `json:"summary_days,omitempty"`
}

type SnapshotInfo struct {
	Main              common.DatabaseType `json:"main"`
	Log               common.DatabaseType `json:"log"`
	Separate          bool                `json:"separate"`
	CreatedAt         int64               `json:"created_at"`
	LogAt             int64               `json:"log_at"`
	DailyAt           int64               `json:"daily_at"`
	UsageAt           int64               `json:"usage_at"`
	MissingChannelIDs []int64             `json:"missing_channel_ids,omitempty"`
	Tables            []SnapshotTable     `json:"tables"`
}

// 顺序也是恢复顺序。与 main.go 的两套迁移同步维护。新增模型须显式选择范围。
var snapshotCoreModels = []any{
	&Setup{}, &Group{}, &GroupAlias{}, &AutoGroupMember{}, &GroupTag{}, &GroupTagBinding{},
	&User{}, &Token{}, &TokenGroupBinding{}, &MCPKey{}, &MCPWriteRequest{}, &ChannelEventGrant{},
	&AuthzRole{}, &CasbinRule{}, &ExternalIdentityClaim{}, &PasskeyCredential{}, &TwoFA{}, &TwoFABackupCode{},
	&CustomOAuthProvider{}, &UserOAuthBinding{}, &Checkin{}, &Option{},
	&SubscriptionPlan{}, &UserSubscription{}, &SubscriptionPreConsumeRecord{},
	&Redemption{}, &RedemptionUsage{}, &PromoCode{}, &PromoCodeUsage{}, &PromoCodeReservation{},
	&SubscriptionOrder{}, &TopUp{}, &TopUpPaymentAttempt{}, &InvoiceRecord{}, &InvoiceOrderLink{},
	&BenefitActivity{}, &BenefitActivityGroup{}, &BenefitActivityShare{}, &BenefitUserVoucher{}, &BenefitVoucherLedger{},
	&AffiliateRecord{}, &AffiliateBalance{}, &AffiliatePayoutAccount{}, &AffiliateWithdrawal{}, &AffiliateApplication{},
	&AffiliateFraudAlert{}, &AffiliateRiskUser{}, &AffiliateRiskEvent{}, &AffiliateRiskDetachedInvitee{},
	&GameWallet{}, &GamePrediction{}, &GamePredictionOption{}, &GamePredictionBet{}, &GameWalletTransaction{},
	&PromptCategory{}, &PromptTemplate{}, &PromptTemplateGroup{}, &PromptSkillRecord{}, &PromptSkillFile{},
	&PromptSkillChunk{}, &TokenPromptBinding{},
	// 未完成的插件任务按精确版本加载历史源码，必须与任务在同一读视图。
	&TaskPlugin{}, &Task{}, &Midjourney{},
}

// 两次日更之间，令牌固定渠道和未结任务可能已引用新渠道。单独保存这些渠道及其
// 路由、供应商，恢复时按渠道整体覆盖日更版本，包含已经删除的旧绑定。
var snapshotChannelModels = []any{&Channel{}, &ChannelGroupBinding{}, &Ability{}, &Vendor{}}

var snapshotDailyModels = []any{
	&Option{}, &Model{}, &PrefillGroup{}, &QuotaData{},
	&Ticket{}, &TicketMessage{}, &TicketActionLog{},
	&SupplierApplication{}, &SupplierApplicationQuote{}, &SupplierApplicationMessage{}, &SupplierApplicationRead{},
	&NotificationBot{}, &NotificationTask{}, &NotificationTaskEvent{}, &NotificationTarget{},
	&PromptAuditConfig{}, &PromptAuditEndpoint{}, &RequestArchiveTarget{}, &RequestArchiveConfig{},
	&ConversationArchiveConfig{}, &UpstreamModelGuardConfig{}, &ChannelSpeedMonitorConfig{},
}

// 只在目标库创建空表。备份配置及凭据、会话、审计正文、历史和运行队列均留在源库。
var snapshotEmptyModels = []any{
	&DatabaseManagement{}, &UserSession{}, &AuthFlow{}, &UserIPRecord{}, &MCPCallLog{},
	&TicketNotificationMessage{}, &NotificationEvent{}, &NotificationEventReceipt{}, &NotificationDelivery{},
	&PerfMetric{}, &SystemInstance{}, &SystemTask{}, &SystemTaskLock{},
	&PromptAuditJob{}, &PromptAuditEvent{}, &PromptAuditQueueState{}, &RequestArchiveJob{}, &RequestArchiveQueueState{},
	&ConversationArchive{}, &UpstreamModelGuardRecord{}, &UpstreamModelGuardStreak{}, &ChannelSpeedMonitorAlertState{},
}

type snapshotKey struct{ scope, name string }

type snapshotSpec struct {
	snapshotKey
	model     any
	modelName string
	columns   []string
	fields    []*schema.Field
	index     map[string]int
	primary   []string
	auto      string
	dialect   common.DatabaseType
}

func (s *snapshotSpec) table() SnapshotTable {
	return SnapshotTable{Name: s.name, Scope: s.scope, Columns: slices.Clone(s.columns)}
}

func (s *snapshotSpec) isLog() bool {
	_, ok := s.model.(*Log)
	return ok
}

func snapshotOmitColumn(model any, column string) bool {
	switch model.(type) {
	case *Log:
		return column == "ip"
	case *TopUp, *InvoiceRecord, *SubscriptionOrder:
		return column == "request_ip"
	case *AffiliateFraudAlert:
		return column == "shared_ips"
	case *NotificationTask, *NotificationTaskEvent:
		// 事件历史留空，旧游标会屏蔽恢复后的新通知。
		return column == "active_after_event_id"
	case *NotificationBot:
		return column == "last_test_at" || column == "last_test_error"
	}
	return false
}

// 离线校验使用与应用相同的默认 GORM 命名策略，不构造数据库连接。
func snapshotCatalog(main, log common.DatabaseType) ([]*snapshotSpec, error) {
	var cache sync.Map
	var specs []*snapshotSpec
	for _, part := range []struct {
		scope  string
		models []any
	}{
		{snapshotCore, snapshotCoreModels}, {snapshotCore, snapshotChannelModels},
		{snapshotDaily, snapshotChannelModels}, {snapshotDaily, snapshotDailyModels},
		{snapshotCore, []any{&Log{}}}, {snapshotUsage, []any{&Log{}}},
	} {
		for _, model := range part.models {
			parsed, err := schema.Parse(model, &cache, schema.NamingStrategy{})
			if err != nil {
				return nil, fmt.Errorf("解析快照模型 %T 失败: %w", model, err)
			}
			spec := &snapshotSpec{
				snapshotKey: snapshotKey{part.scope, parsed.Table}, model: model, modelName: parsed.Name,
				index: make(map[string]int), primary: parsed.PrimaryFieldDBNames, dialect: main,
			}
			if spec.isLog() {
				spec.dialect = log
			}
			for _, name := range parsed.DBNames {
				field := parsed.FieldsByDBName[name]
				if field.IgnoreMigration || !field.Creatable || snapshotOmitColumn(model, name) {
					continue
				}
				spec.index[name] = len(spec.columns)
				spec.columns = append(spec.columns, name)
				spec.fields = append(spec.fields, field)
				if field.AutoIncrement && spec.dialect != common.DatabaseTypeClickHouse {
					spec.auto = name
				}
			}
			if len(spec.primary) == 0 || len(spec.columns) == 0 {
				return nil, fmt.Errorf("快照模型 %T 缺少主键或可写列", model)
			}
			for _, key := range spec.primary {
				if _, ok := spec.index[key]; !ok {
					return nil, fmt.Errorf("快照表 %s 缺少主键列 %s", spec.name, key)
				}
			}
			// 关联使用实际数据库列名。例如 TopUpId 的列名是 top_up_id，
			// 其 JSON 标签为 topup_id。模型改名时在读取任何行之前报错。
			for column := range snapshotReferences[parsed.Name] {
				if _, ok := spec.index[column]; !ok {
					return nil, fmt.Errorf("快照表 %s 缺少关联列 %s", spec.name, column)
				}
			}
			specs = append(specs, spec)
		}
	}
	parents := make(map[string]bool)
	for _, spec := range specs {
		if _, ok := spec.index["id"]; ok {
			parents[spec.modelName] = true
		}
	}
	for _, refs := range snapshotReferences {
		for _, parent := range refs {
			if !parents[parent] {
				return nil, fmt.Errorf("快照缺少关联模型 %s 或其主键", parent)
			}
		}
	}
	return specs, nil
}

func validSnapshotHash(hash string) bool {
	if len(hash) != 64 || strings.ToLower(hash) != hash {
		return false
	}
	var digest [32]byte
	_, err := hex.Decode(digest[:], []byte(hash))
	return err == nil
}

func snapshotSQLType(t common.DatabaseType) bool {
	return t == common.DatabaseTypeSQLite || t == common.DatabaseTypeMySQL || t == common.DatabaseTypePostgreSQL
}

// 仅用清单做精确匹配，查询和建表用的标识符始终来自本地模型。
func (info *SnapshotInfo) validate(specs []*snapshotSpec) (map[snapshotKey]SnapshotTable, error) {
	if !snapshotSQLType(info.Main) || (!snapshotSQLType(info.Log) && info.Log != common.DatabaseTypeClickHouse) || (!info.Separate && info.Main != info.Log) {
		return nil, errors.New("快照数据库类型或主日志库布局无效")
	}
	if info.CreatedAt <= 0 || info.LogAt <= 0 || info.DailyAt <= 0 || info.DailyAt > info.CreatedAt || info.UsageAt < 0 || info.UsageAt > info.LogAt {
		return nil, errors.New("快照时间无效")
	}
	expected := make(map[snapshotKey]*snapshotSpec, len(specs))
	for _, spec := range specs {
		if spec.scope != snapshotUsage || info.UsageAt != 0 {
			expected[spec.snapshotKey] = spec
		}
	}
	if len(info.Tables) != len(expected) {
		return nil, errors.New("快照数据表数量与本版本不匹配")
	}
	tables := make(map[snapshotKey]SnapshotTable, len(expected))
	for _, table := range info.Tables {
		key := snapshotKey{table.Scope, table.Name}
		spec, ok := expected[key]
		if !ok {
			return nil, errors.New("快照包含未知或重复的数据表")
		}
		delete(expected, key)
		if !slices.Equal(spec.columns, table.Columns) {
			return nil, fmt.Errorf("快照表 %s 列与本版本不匹配", spec.name)
		}
		if len(table.Anchors) != len(table.Blocks) || !slices.IsSorted(table.Anchors) ||
			table.Rows < int64(len(table.Blocks)) || (len(table.Blocks) == 0 && table.Rows != 0) ||
			table.Sequence < 0 || (spec.auto == "" && table.Sequence != 0) {
			return nil, fmt.Errorf("快照表 %s 行数、块数或序列无效", spec.name)
		}
		if _, summary := spec.model.(*QuotaData); summary {
			if table.SummaryDays < 1 || table.SummaryDays > common.MaxLogRetentionDays {
				return nil, errors.New("快照汇总保留天数无效")
			}
		} else if table.SummaryDays != 0 {
			return nil, fmt.Errorf("快照表 %s 包含无效的汇总参数", spec.name)
		}
		for _, hash := range table.Blocks {
			if !validSnapshotHash(hash) {
				return nil, fmt.Errorf("快照表 %s 包含无效的块标识", spec.name)
			}
		}
		tables[key] = table
	}
	return tables, nil
}

// ReadDatabaseSnapshot 在 restore=false 时只读取清单和解压后的块。调用方负责
// 核验块摘要。恢复仍逐块执行相同的结构、行和关系校验，避免两次读取间内容变化。
func ReadDatabaseSnapshot(ctx context.Context, info *SnapshotInfo, load func(string) ([]byte, error), restore bool) error {
	if info == nil || load == nil {
		return errors.New("缺少数据库快照或块读取函数")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	specs, err := snapshotCatalog(info.Main, info.Log)
	if err != nil {
		return err
	}
	tables, err := info.validate(specs)
	if err != nil {
		return err
	}
	var target *snapshotRestore
	if restore {
		target, err = openSnapshotRestore(ctx, info, specs, tables, "")
		if err != nil {
			return err
		}
		defer target.close()
	}
	return readDatabaseSnapshotTables(ctx, info, specs, tables, load, target)
}

func readDatabaseSnapshotTables(ctx context.Context, info *SnapshotInfo, specs []*snapshotSpec, tables map[snapshotKey]SnapshotTable, load func(string) ([]byte, error), target *snapshotRestore) error {
	state := newSnapshotState(info)
	for _, spec := range specs {
		table, present := tables[spec.snapshotKey]
		// 目标时间点没有可用的消费窗口。
		if !present {
			continue
		}
		if err := state.readTable(ctx, spec, table, load, target); err != nil {
			return fmt.Errorf("读取快照 %s/%s 失败: %w", spec.scope, spec.name, err)
		}
	}
	if !slices.Equal(state.missingChannels(), info.MissingChannelIDs) {
		return errors.New("令牌或未结任务引用的渠道与快照清单不符")
	}
	if target != nil {
		return target.finish(ctx)
	}
	return ctx.Err()
}
