package model

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	NotificationEndpointTypeTelegram           = "telegram"
	NotificationEventTypeInvoicePending        = "invoice_pending"
	NotificationEventTypeChannelDisabled       = "channel_disabled"
	NotificationEventTypeChannelEnabled        = "channel_enabled"
	NotificationEventTypeChannelSpeedLow       = "channel_speed_low"
	NotificationEventTypeChannelTTFTSlow       = "channel_ttft_slow"
	NotificationEventTypeChannelSpeedRecovered = "channel_speed_recovered"
	SystemTaskTypeNotificationDispatch         = "notification_dispatch"

	NotificationEventTypeDatabaseBackupFailed    = "database_backup_failed"
	NotificationEventTypeDatabaseBackupRecovered = "database_backup_recovered"
	NotificationDatabaseBackupFailedTemplate     = "{{mention}} ⚠️ <b>数据库备份失败</b>\n连续失败：{{failures}} 次\n最近成功：{{last_success_time}}\n原因：{{reason}}"
	NotificationDatabaseBackupRecoveredTemplate  = "{{mention}} ✅ <b>数据库备份已恢复</b>\n最近成功：{{last_success_time}}"
	NotificationDatabaseBackupReasonMaxRunes     = 512

	NotificationChannelDisabledTemplate       = "{{mention}} 渠道「{{channel_name}}」（#{{channel_id}}）已被禁用\n原因：{{reason}}"
	NotificationChannelEnabledTemplate        = "{{mention}} 渠道「{{channel_name}}」（#{{channel_id}}）已被启用"
	NotificationChannelSpeedLowTemplate       = "{{mention}} 渠道速度持续偏低\n分组：{{group_name}}\n模型：{{model_name}}\n渠道：{{channel_name}}（#{{channel_id}}）\n输出速度：{{metric_value}} {{metric_unit}}（门槛 {{threshold}} {{metric_unit}}）\n窗口：{{window_seconds}} 秒；持续：{{duration_seconds}} 秒；有效样本：{{effective_samples}}"
	NotificationChannelTTFTSlowTemplate       = "{{mention}} 渠道首字等待持续过长\n分组：{{group_name}}\n模型：{{model_name}}\n渠道：{{channel_name}}（#{{channel_id}}）\n首字等待：{{metric_value}} 秒（门槛 {{threshold}} 秒）\n窗口：{{window_seconds}} 秒；持续：{{duration_seconds}} 秒；有效样本：{{effective_samples}}"
	NotificationChannelSpeedRecoveredTemplate = "{{mention}} 渠道速度已恢复\n指标：{{metric_label}}\n分组：{{group_name}}\n模型：{{model_name}}\n渠道：{{channel_name}}（#{{channel_id}}）\n当前值：{{metric_value}} {{metric_unit}}；原门槛：{{threshold}} {{metric_unit}}\n窗口：{{window_seconds}} 秒；有效样本：{{effective_samples}}"

	NotificationDeliveryPending  = "pending"
	NotificationDeliveryClaimed  = "claimed"
	NotificationDeliverySending  = "sending"
	NotificationDeliveryRetrying = "retrying"
	NotificationDeliverySuccess  = "success"
	NotificationDeliveryDead     = "dead"
	NotificationDeliveryCanceled = "canceled"

	NotificationEnqueueQueued                    = "queued"
	NotificationEnqueueDuplicate                 = "duplicate"
	NotificationEnqueueAcceptedWithoutSubscriber = "accepted_without_subscriber"

	NotificationEventReceiptTTLSeconds       = 90 * 24 * 60 * 60
	NotificationChannelPrefixDedupMaxSeconds = 24 * 60 * 60
	notificationReceiptCleanupLimit          = 100
	notificationClaimRetryDelaySeconds       = 10
	notificationSequenceLockKey              = "~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~"
	notificationTokenCipherPrefix            = "enc:v1:"
)

// NotificationTaskDefaultTemplate 是发票待开票通知的默认内容。
const NotificationTaskDefaultTemplate = "{{mention}} 来新的发票订单啦~\n订单：{{invoice_id}}\n金额：{{total_amount}}"

// NormalizeNotificationTaskTemplate 将核心事件的空模板、历史发票或工单默认模板
// 归一化为目标事件默认模板。仅兼容已知默认值，不能绕过事件变量校验。
func NormalizeNotificationTaskTemplate(eventType, template string) string {
	template = strings.TrimSpace(template)
	if strings.TrimSpace(eventType) == NotificationEventTypeTicketUserMessage {
		for _, legacyTemplate := range legacyTicketUserNotificationTemplates {
			if template == legacyTemplate {
				return NotificationTicketUserMessageTemplate
			}
		}
	}
	if template != "" && template != NotificationTaskDefaultTemplate {
		return template
	}
	switch strings.TrimSpace(eventType) {
	case NotificationEventTypeInvoicePending:
		return NotificationTaskDefaultTemplate
	case NotificationEventTypeChannelDisabled:
		return NotificationChannelDisabledTemplate
	case NotificationEventTypeChannelEnabled:
		return NotificationChannelEnabledTemplate
	case NotificationEventTypeDatabaseBackupFailed:
		return NotificationDatabaseBackupFailedTemplate
	case NotificationEventTypeDatabaseBackupRecovered:
		return NotificationDatabaseBackupRecoveredTemplate
	case NotificationEventTypeTicketUserMessage:
		return NotificationTicketUserMessageTemplate
	default:
		return template
	}
}

var (
	ErrNotificationStorageUnavailable = errors.New("notification storage is unavailable")
	ErrNotificationDeliveryState      = errors.New("notification delivery state changed")
	ErrNotificationTokenUnavailable   = errors.New("notification bot token is unavailable")
)

type NotificationEnqueueResult struct {
	Status        string `json:"status"`
	DeliveryCount int    `json:"delivery_count"`
}

type NotificationBot struct {
	Id            int    `json:"id" gorm:"primaryKey"`
	Name          string `json:"name" gorm:"type:varchar(128);not null"`
	Username      string `json:"username,omitempty" gorm:"type:varchar(128)"`
	Type          string `json:"type" gorm:"type:varchar(32);not null;index"`
	Token         string `json:"-" gorm:"type:text;not null"`
	Enabled       bool   `json:"enabled" gorm:"not null;index"`
	LastTestAt    int64  `json:"last_test_at,omitempty" gorm:"index"`
	LastTestError string `json:"last_test_error,omitempty" gorm:"type:varchar(255)"`
	CreatedAt     int64  `json:"created_at" gorm:"index"`
	UpdatedAt     int64  `json:"updated_at"`
}

// NotificationBotView 可安全返回给管理端，永远不包含 Token。
type NotificationBotView struct {
	NotificationBot
	TokenConfigured bool `json:"token_configured" gorm:"-"`
}

type NotificationTaskFilterConfig struct {
	StatusCodes        string   `json:"status_codes,omitempty"`
	ErrorKeywords      []string `json:"error_keywords,omitempty"`
	PrefixDedupSeconds int      `json:"prefix_dedup_seconds,omitempty"`
}

type NotificationTask struct {
	Revision           int64  `json:"revision" gorm:"not null;default:0"`
	Id                 int    `json:"id" gorm:"primaryKey"`
	Name               string `json:"name" gorm:"type:varchar(128);not null"`
	EventType          string `json:"event_type" gorm:"type:varchar(64);not null;index"`
	BotId              int    `json:"bot_id" gorm:"not null;index"`
	Template           string `json:"template" gorm:"type:text;not null"`
	Enabled            bool   `json:"enabled" gorm:"not null;default:false;index"`
	FilterConfig       string `json:"-" gorm:"type:text"`
	ActiveAfterEventId int    `json:"-" gorm:"not null;default:0;index"`
	CreatedAt          int64  `json:"created_at" gorm:"index"`
	UpdatedAt          int64  `json:"updated_at"`
}

type NotificationTaskEvent struct {
	EffectiveAt        int64  `json:"-" gorm:"not null;default:0"`
	ActiveAfterEventId int    `json:"-" gorm:"not null;default:0"`
	TaskRevision       int64  `json:"-" gorm:"->;-:migration"`
	Id                 int    `json:"id" gorm:"primaryKey"`
	TaskId             int    `json:"task_id" gorm:"not null;uniqueIndex:idx_notification_task_event_type,priority:1;index"`
	EventType          string `json:"event_type" gorm:"type:varchar(64);not null;uniqueIndex:idx_notification_task_event_type,priority:2;index"`
	Template           string `json:"template" gorm:"type:text;not null"`
	FilterConfig       string `json:"-" gorm:"type:text"`
	AlertConfig        string `json:"-" gorm:"type:text"`
	SortOrder          int    `json:"sort_order" gorm:"not null;default:0"`
	CreatedAt          int64  `json:"created_at" gorm:"index"`
	UpdatedAt          int64  `json:"updated_at"`
}

type NotificationSpeedAlertConfig struct {
	OutputSpeedBelow float64 `json:"output_speed_below"`
	TTFTAboveSeconds float64 `json:"ttft_above_seconds"`
	WindowMinutes    int     `json:"window_minutes,omitempty"`
	SustainMinutes   int     `json:"sustain_minutes,omitempty"`
	MinimumSamples   int     `json:"minimum_samples,omitempty"`
	CooldownMinutes  int     `json:"cooldown_minutes,omitempty"`
}

func (NotificationTaskEvent) TableName() string { return "notification_task_events" }

type NotificationTarget struct {
	Id              int    `json:"id" gorm:"primaryKey"`
	TaskId          int    `json:"task_id" gorm:"not null;uniqueIndex:idx_notification_target,priority:1;index"`
	ChatId          string `json:"chat_id" gorm:"type:varchar(128);not null;uniqueIndex:idx_notification_target,priority:2"`
	MessageThreadID *int32 `json:"message_thread_id,omitempty"`
	MentionUserId   string `json:"mention_user_id,omitempty" gorm:"type:varchar(128);uniqueIndex:idx_notification_target,priority:3"`
	MentionName     string `json:"mention_name,omitempty" gorm:"type:varchar(128)"`
	Enabled         bool   `json:"enabled" gorm:"not null;index"`
	CreatedAt       int64  `json:"created_at" gorm:"index"`
	UpdatedAt       int64  `json:"updated_at"`
}

type NotificationEvent struct {
	Id          int    `json:"id" gorm:"primaryKey"`
	EventType   string `json:"event_type" gorm:"type:varchar(64);not null;uniqueIndex:idx_notification_event,priority:1;index"`
	EventKey    string `json:"event_key" gorm:"type:varchar(255);not null;uniqueIndex:idx_notification_event,priority:2"`
	TaskScopeId int    `json:"-" gorm:"not null;default:0;index"`
	Payload     string `json:"-" gorm:"type:text;not null"`
	CreatedAt   int64  `json:"created_at" gorm:"index"`
}

// NotificationEventReceipt 保存不可逆事件哈希和插入所有权，按有限窗口去重。
type NotificationEventReceipt struct {
	Id         int    `json:"id" gorm:"primaryKey"`
	DedupeKey  string `json:"-" gorm:"type:char(64);not null;uniqueIndex"`
	ClaimToken string `json:"-" gorm:"type:varchar(64);not null;default:''"`
	CreatedAt  int64  `json:"created_at" gorm:"index"`
}

type NotificationDelivery struct {
	SpeedCycle    string `json:"-" gorm:"size:64;index"`
	Id            int    `json:"id" gorm:"primaryKey"`
	EventId       int    `json:"event_id" gorm:"not null;uniqueIndex:idx_notification_delivery,priority:1;index"`
	TaskId        int    `json:"task_id" gorm:"not null;uniqueIndex:idx_notification_delivery,priority:2;index"`
	TargetId      int    `json:"target_id" gorm:"not null;uniqueIndex:idx_notification_delivery,priority:3;index"`
	Status        string `json:"status" gorm:"type:varchar(32);not null;index"`
	AttemptCount  int    `json:"attempt_count" gorm:"not null;default:0"`
	NextAttemptAt int64  `json:"next_attempt_at" gorm:"index"`
	LastError     string `json:"last_error,omitempty" gorm:"type:text"`
	SentAt        int64  `json:"sent_at,omitempty" gorm:"index"`
	CreatedAt     int64  `json:"created_at" gorm:"index"`
	UpdatedAt     int64  `json:"updated_at" gorm:"index"`
}

type NotificationDeliveryWork struct {
	Delivery  NotificationDelivery
	Event     NotificationEvent
	Task      NotificationTask
	TaskEvent NotificationTaskEvent
	Target    NotificationTarget
	Bot       NotificationBot
}

func nowUnix() int64 { return time.Now().Unix() }

func (config NotificationTaskFilterConfig) IsEmpty() bool {
	return strings.TrimSpace(config.StatusCodes) == "" && len(config.ErrorKeywords) == 0 && config.PrefixDedupSeconds <= 0
}

// NotificationChannelNamePrefix 取渠道显示名第一个 `/` 之前的供应商前缀。
// 运营侧常把同一上游拆成「供应商 / 分组 / 倍率」多条渠道，余额不足时会连续失败。
func NotificationChannelNamePrefix(channelName string) string {
	name := strings.TrimSpace(channelName)
	if name == "" {
		return ""
	}
	prefix, _, found := strings.Cut(name, "/")
	prefix = strings.TrimSpace(prefix)
	if !found || prefix == "" {
		return name
	}
	return prefix
}

func (config NotificationTaskFilterConfig) Matches(payload map[string]any) bool {
	if config.IsEmpty() {
		return true
	}
	if strings.TrimSpace(config.StatusCodes) != "" {
		ranges, err := operation_setting.ParseHTTPStatusCodeRanges(config.StatusCodes)
		if err != nil || !notificationStatusCodeInRanges(notificationPayloadStatusCode(payload), ranges) {
			return false
		}
	}
	if len(config.ErrorKeywords) > 0 {
		message := strings.ToLower(strings.TrimSpace(fmt.Sprint(payload["error_message"])))
		reason := strings.ToLower(strings.TrimSpace(fmt.Sprint(payload["reason"])))
		matched := false
		for _, keyword := range config.ErrorKeywords {
			keyword = strings.ToLower(strings.TrimSpace(keyword))
			if keyword != "" && (strings.Contains(message, keyword) || strings.Contains(reason, keyword)) {
				matched = true
				break
			}
		}
		if !matched {
			return false
		}
	}
	return true
}

func notificationPayloadStatusCode(payload map[string]any) int {
	value, ok := payload["status_code"]
	if !ok {
		return 0
	}
	switch typed := value.(type) {
	case int:
		return typed
	case int64:
		return int(typed)
	case float64:
		return int(typed)
	case string:
		var code int
		_, _ = fmt.Sscanf(strings.TrimSpace(typed), "%d", &code)
		return code
	default:
		return 0
	}
}

func notificationStatusCodeInRanges(code int, ranges []operation_setting.StatusCodeRange) bool {
	for _, item := range ranges {
		if code >= item.Start && code <= item.End {
			return true
		}
	}
	return false
}

func notificationTaskFilterMatches(raw string, payload map[string]any) bool {
	if strings.TrimSpace(raw) == "" {
		return true
	}
	var config NotificationTaskFilterConfig
	if err := common.UnmarshalJsonStr(raw, &config); err != nil {
		return false
	}
	return config.Matches(payload)
}

func parseNotificationTaskFilterConfig(raw string) (NotificationTaskFilterConfig, bool) {
	if strings.TrimSpace(raw) == "" {
		return NotificationTaskFilterConfig{}, true
	}
	var config NotificationTaskFilterConfig
	if err := common.UnmarshalJsonStr(raw, &config); err != nil {
		return NotificationTaskFilterConfig{}, false
	}
	return config, true
}

func notificationPrefixDedupKey(taskID int, prefix string) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("channel_name_prefix_dedup\x00%d\x00%s", taskID, strings.ToLower(prefix))))
	return hex.EncodeToString(sum[:])
}

func notificationTaskPrefixDeduped(tx *gorm.DB, taskID int, rawFilter string, payload map[string]any, now int64) (bool, error) {
	config, ok := parseNotificationTaskFilterConfig(rawFilter)
	if !ok || config.PrefixDedupSeconds <= 0 || taskID <= 0 {
		return false, nil
	}
	channelName, _ := payload["channel_name"].(string)
	prefix := NotificationChannelNamePrefix(channelName)
	if prefix == "" {
		return false, nil
	}
	key := notificationPrefixDedupKey(taskID, prefix)
	var stored NotificationEventReceipt
	err := tx.Where("dedupe_key = ?", key).Take(&stored).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		receipt := NotificationEventReceipt{DedupeKey: key, ClaimToken: common.GetUUID(), CreatedAt: now}
		if createErr := tx.Create(&receipt).Error; createErr != nil {
			return false, createErr
		}
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if now-stored.CreatedAt < int64(config.PrefixDedupSeconds) {
		return true, nil
	}
	if err := tx.Model(&NotificationEventReceipt{}).Where("id = ?", stored.Id).Updates(map[string]any{
		"created_at":  now,
		"claim_token": common.GetUUID(),
	}).Error; err != nil {
		return false, err
	}
	return false, nil
}

// LockNotificationSequenceTx 串行化订阅激活和事件入队。
// SQLite 由锁行写入串行化，MySQL 和 PostgreSQL 再显式锁定该行。
func LockNotificationSequenceTx(tx *gorm.DB) error {
	if tx == nil {
		return errors.New("notification transaction is nil")
	}
	lockReceipt := NotificationEventReceipt{
		DedupeKey:  notificationSequenceLockKey,
		ClaimToken: "sequence-lock",
		CreatedAt:  nowUnix(),
	}
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&lockReceipt).Error; err != nil {
		return err
	}
	var stored NotificationEventReceipt
	return notificationSequenceLockQuery(tx).Take(&stored).Error
}

func notificationSequenceLockQuery(tx *gorm.DB) *gorm.DB {
	return lockForUpdate(tx).Where("dedupe_key = ?", notificationSequenceLockKey)
}

func notificationTokenAEAD() (cipher.AEAD, error) {
	key := sha256.Sum256([]byte("new-api-notification-token-v1\x00" + common.CryptoSecret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, ErrNotificationTokenUnavailable
	}
	return cipher.NewGCM(block)
}

func encryptNotificationToken(token string) (string, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return "", errors.New("notification bot token cannot be empty")
	}
	aead, err := notificationTokenAEAD()
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", ErrNotificationTokenUnavailable
	}
	sealed := aead.Seal(nonce, nonce, []byte(token), nil)
	return notificationTokenCipherPrefix + base64.RawStdEncoding.EncodeToString(sealed), nil
}

func decryptNotificationToken(stored string) (token string, legacy bool, err error) {
	stored = strings.TrimSpace(stored)
	if stored == "" {
		return "", false, ErrNotificationTokenUnavailable
	}
	if !strings.HasPrefix(stored, notificationTokenCipherPrefix) {
		return stored, true, nil
	}
	encoded := strings.TrimPrefix(stored, notificationTokenCipherPrefix)
	sealed, err := base64.RawStdEncoding.DecodeString(encoded)
	if err != nil {
		return "", false, ErrNotificationTokenUnavailable
	}
	aead, err := notificationTokenAEAD()
	if err != nil || len(sealed) < aead.NonceSize() {
		return "", false, ErrNotificationTokenUnavailable
	}
	plaintext, err := aead.Open(nil, sealed[:aead.NonceSize()], sealed[aead.NonceSize():], nil)
	if err != nil {
		return "", false, ErrNotificationTokenUnavailable
	}
	return string(plaintext), false, nil
}

func CreateNotificationBot(bot *NotificationBot) error {
	if bot == nil || strings.TrimSpace(bot.Name) == "" || strings.TrimSpace(bot.Token) == "" {
		return errors.New("notification bot name and token are required")
	}
	if bot.Type == "" {
		bot.Type = NotificationEndpointTypeTelegram
	}
	if bot.Type != NotificationEndpointTypeTelegram {
		return fmt.Errorf("unsupported notification bot type: %s", bot.Type)
	}
	encrypted, err := encryptNotificationToken(bot.Token)
	if err != nil {
		return err
	}
	bot.Token = encrypted
	now := nowUnix()
	bot.CreatedAt, bot.UpdatedAt = now, now
	return DB.Create(bot).Error
}

// UpdateNotificationBot atomically rotates the optional token and cancels
// unsent work when the bot is disabled.
func UpdateNotificationBot(bot *NotificationBot, token *string) error {
	if bot == nil || bot.Id <= 0 || strings.TrimSpace(bot.Name) == "" {
		return errors.New("invalid notification bot")
	}
	updates := map[string]interface{}{"name": strings.TrimSpace(bot.Name), "enabled": bot.Enabled, "updated_at": nowUnix()}
	if token != nil {
		encrypted, err := encryptNotificationToken(*token)
		if err != nil {
			return err
		}
		updates["token"] = encrypted
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var existing NotificationBot
		if err := tx.Select("id").First(&existing, bot.Id).Error; err != nil {
			return err
		}
		if err := tx.Model(&NotificationBot{}).Where("id = ?", bot.Id).Updates(updates).Error; err != nil {
			return err
		}
		if (!bot.Enabled || token != nil) && tx.Migrator().HasTable(&ChannelSpeedMonitorAlertState{}) {
			var ids []int
			if err := tx.Model(&NotificationTask{}).Where("bot_id = ?", bot.Id).Pluck("id", &ids).Error; err != nil {
				return err
			}
			for _, id := range ids {
				if err := InvalidateSpeedTaskTx(tx, id); err != nil {
					return err
				}
			}
		}
		if !bot.Enabled {
			return cancelNotificationBotDeliveriesTx(tx, bot.Id)
		}
		return nil
	})
}

func cancelNotificationBotDeliveriesTx(tx *gorm.DB, botID int) error {
	var taskIDs []int
	if err := tx.Model(&NotificationTask{}).Where("bot_id = ?", botID).Pluck("id", &taskIDs).Error; err != nil {
		return err
	}
	if len(taskIDs) == 0 {
		return nil
	}
	return tx.Model(&NotificationDelivery{}).
		Where("task_id IN ? AND status IN ?", taskIDs, []string{NotificationDeliveryPending, NotificationDeliveryRetrying, NotificationDeliveryClaimed}).
		Updates(map[string]interface{}{"status": NotificationDeliveryCanceled, "last_error": "notification bot disabled", "updated_at": nowUnix()}).Error
}

func NotificationBotViews() ([]NotificationBotView, error) {
	var bots []NotificationBot
	if err := DB.Order("id asc").Find(&bots).Error; err != nil {
		return nil, err
	}
	views := make([]NotificationBotView, 0, len(bots))
	for _, bot := range bots {
		views = append(views, NotificationBotView{NotificationBot: bot, TokenConfigured: strings.TrimSpace(bot.Token) != ""})
	}
	return views, nil
}

func GetNotificationBot(id int) (*NotificationBot, error) {
	var bot NotificationBot
	if err := DB.First(&bot, id).Error; err != nil {
		return nil, err
	}
	return &bot, nil
}

// RecordNotificationBotTestResult persists only a stable status; outbound or
// provider errors are never written to the database or returned by list APIs.
func RecordNotificationBotTestResult(id int, succeeded bool) error {
	if id <= 0 {
		return errors.New("invalid notification bot id")
	}
	now := nowUnix()
	lastError := "telegram test failed"
	if succeeded {
		lastError = ""
	}
	result := DB.Model(&NotificationBot{}).Where("id = ?", id).Updates(map[string]interface{}{
		"last_test_at": now, "last_test_error": lastError, "updated_at": now,
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// NotificationBotToken decrypts a token only at its outbound-use boundary.
// A legacy plaintext value is replaced once under the notification sequence
// lock; plaintext is never included in a SQL predicate or update value.
func NotificationBotToken(id int) (string, error) {
	if id <= 0 {
		return "", ErrNotificationTokenUnavailable
	}
	plaintext := ""
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var bot NotificationBot
		if err := tx.Select("id", "token").First(&bot, id).Error; err != nil {
			return err
		}
		decoded, legacy, err := decryptNotificationToken(bot.Token)
		if err != nil {
			return err
		}
		plaintext = decoded
		if !legacy {
			return nil
		}
		encrypted, err := encryptNotificationToken(decoded)
		if err != nil {
			return err
		}
		return tx.Model(&NotificationBot{}).Where("id = ?", id).Update("token", encrypted).Error
	})
	if err != nil {
		return "", err
	}
	return plaintext, nil
}

func DeleteNotificationBot(id int) error {
	if id <= 0 {
		return errors.New("invalid notification bot id")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var count int64
		if err := tx.Model(&NotificationTask{}).Where("bot_id = ?", id).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return errors.New("notification bot is still referenced by tasks")
		}
		result := tx.Delete(&NotificationBot{}, id)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
}

func CreateNotificationTask(task *NotificationTask) error {
	if task == nil || strings.TrimSpace(task.Name) == "" || strings.TrimSpace(task.EventType) == "" || task.BotId <= 0 {
		return errors.New("notification task name, event type and bot are required")
	}
	task.Template = NormalizeNotificationTaskTemplate(task.EventType, task.Template)
	if task.Template == "" {
		task.Template = NotificationTaskDefaultTemplate
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var bot NotificationBot
		if err := tx.Select("id").First(&bot, task.BotId).Error; err != nil {
			return err
		}
		var latest NotificationEvent
		if err := tx.Order("id desc").First(&latest).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		task.ActiveAfterEventId = latest.Id
		task.CreatedAt, task.UpdatedAt = nowUnix(), nowUnix()
		if err := tx.Create(task).Error; err != nil {
			return err
		}
		if tx.Migrator().HasTable(&NotificationTaskEvent{}) {
			_, err := ReplaceNotificationTaskEventsTx(tx, task.Id, []NotificationTaskEvent{{
				EventType: task.EventType, Template: task.Template, FilterConfig: task.FilterConfig,
			}})
			return err
		}
		return nil
	})
}

func ListNotificationTasks() ([]NotificationTask, error) {
	var tasks []NotificationTask
	err := DB.Order("id asc").Find(&tasks).Error
	return tasks, err
}

func ListNotificationTaskEventsByTaskIDs(taskIDs []int) (map[int][]NotificationTaskEvent, error) {
	result := make(map[int][]NotificationTaskEvent, len(taskIDs))
	if !DB.Migrator().HasTable(&NotificationTaskEvent{}) {
		return result, nil
	}
	if len(taskIDs) == 0 {
		return result, nil
	}
	var events []NotificationTaskEvent
	if err := DB.Where("task_id IN ?", taskIDs).Order("task_id ASC").Order("sort_order ASC").Order("id ASC").Find(&events).Error; err != nil {
		return nil, err
	}
	for _, event := range events {
		result[event.TaskId] = append(result[event.TaskId], event)
	}
	return result, nil
}

func ListEnabledNotificationTaskIDsForEvent(eventType string) ([]int, error) {
	if strings.TrimSpace(eventType) == "" || DB == nil || !DB.Migrator().HasTable(&NotificationTaskEvent{}) {
		return []int{}, nil
	}
	var rows []struct {
		TaskId int `gorm:"column:task_id"`
	}
	if err := DB.Table("notification_task_events AS subscribed").
		Distinct("subscribed.task_id").
		Select("subscribed.task_id").
		Joins("JOIN notification_tasks AS task ON task.id = subscribed.task_id").
		Joins("JOIN notification_bots AS bot ON bot.id = task.bot_id").
		Joins("JOIN notification_targets AS target ON target.task_id = task.id AND target.enabled = ?", true).
		Where("subscribed.event_type = ? AND task.enabled = ? AND bot.enabled = ?", eventType, true, true).
		Order("subscribed.task_id ASC").Scan(&rows).Error; err != nil {
		return nil, err
	}
	ids := make([]int, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.TaskId)
	}
	return ids, nil
}

func ListEnabledNotificationTaskEventsForEvent(eventType string) ([]NotificationTaskEvent, error) {
	if strings.TrimSpace(eventType) == "" || DB == nil || !DB.Migrator().HasTable(&NotificationTaskEvent{}) {
		return []NotificationTaskEvent{}, nil
	}
	taskIDs, err := ListEnabledNotificationTaskIDsForEvent(eventType)
	if err != nil || len(taskIDs) == 0 {
		return []NotificationTaskEvent{}, err
	}
	var rows []NotificationTaskEvent
	err = DB.Table("notification_task_events AS e").Select("e.*, t.revision AS task_revision").Joins("JOIN notification_tasks AS t ON t.id=e.task_id").Where("e.task_id IN ? AND e.event_type = ? AND t.enabled = ?", taskIDs, eventType, true).Order("e.task_id ASC").Scan(&rows).Error
	return rows, err
}

// ReplaceNotificationTaskEventsTx synchronizes one rule's event subscriptions,
// preserving delivery history while cancelling only work for removed events.
func ReplaceNotificationTaskEventsTx(tx *gorm.DB, taskID int, events []NotificationTaskEvent) (bool, error) {
	if tx == nil || taskID <= 0 || len(events) == 0 {
		return false, errors.New("notification task events are required")
	}
	if !tx.Migrator().HasTable(&NotificationTaskEvent{}) {
		if len(events) != 1 {
			return false, errors.New("multiple notification events require notification event migrations")
		}
		var current NotificationTask
		if err := tx.Select("event_type").First(&current, taskID).Error; err != nil {
			return false, err
		}
		if current.EventType != strings.TrimSpace(events[0].EventType) {
			if err := CancelNotificationTaskDeliveriesTx(tx, taskID, "notification task event type changed"); err != nil {
				return false, err
			}
		}
		return false, nil
	}
	var current []NotificationTaskEvent
	if err := tx.Where("task_id = ?", taskID).Order("sort_order ASC").Order("id ASC").Find(&current).Error; err != nil {
		return false, err
	}
	currentByType := make(map[string]NotificationTaskEvent, len(current))
	for _, event := range current {
		currentByType[event.EventType] = event
	}
	wanted := make(map[string]struct{}, len(events))
	added := false
	now := nowUnix()
	for index := range events {
		event := &events[index]
		event.EventType = strings.TrimSpace(event.EventType)
		if event.EventType == "" {
			return false, errors.New("notification event type is required")
		}
		if _, exists := wanted[event.EventType]; exists {
			return false, errors.New("notification event type is duplicated")
		}
		wanted[event.EventType] = struct{}{}
		event.TaskId = taskID
		event.SortOrder = index
		event.UpdatedAt = now
		if previous, exists := currentByType[event.EventType]; exists {
			event.Id = previous.Id
			event.CreatedAt = previous.CreatedAt
			if err := tx.Model(&NotificationTaskEvent{}).Where("id = ?", previous.Id).Updates(map[string]any{
				"template": event.Template, "filter_config": event.FilterConfig, "alert_config": event.AlertConfig, "sort_order": index, "updated_at": now,
			}).Error; err != nil {
				return false, err
			}
			continue
		}
		added = true
		event.EffectiveAt = now
		if event.EventType == NotificationEventTypeTicketUserMessage {
			var latest NotificationEvent
			if err := tx.Order("id desc").Limit(1).Find(&latest).Error; err != nil {
				return false, err
			}
			event.ActiveAfterEventId = latest.Id
		}
		event.CreatedAt = now
		if err := tx.Create(event).Error; err != nil {
			return false, err
		}
	}
	removed := make([]string, 0)
	for _, event := range current {
		if _, exists := wanted[event.EventType]; !exists {
			removed = append(removed, event.EventType)
		}
	}
	_, hadRecovery := currentByType[NotificationEventTypeChannelSpeedRecovered]
	_, wantsRecovery := wanted[NotificationEventTypeChannelSpeedRecovered]
	if hadRecovery != wantsRecovery {
		if err := DeleteChannelSpeedMonitorAlertStatesForTaskTx(tx, taskID); err != nil {
			return false, err
		}
	}
	if len(removed) == 0 {
		return added, nil
	}
	if err := CancelNotificationTaskEventDeliveriesTx(tx, taskID, removed, "notification task event unsubscribed"); err != nil {
		return false, err
	}
	if err := tx.Where("task_id = ? AND event_type IN ?", taskID, removed).Delete(&NotificationTaskEvent{}).Error; err != nil {
		return false, err
	}
	for _, eventType := range removed {
		if eventType == NotificationEventTypeTicketUserMessage {
			if err := ClearTicketNotificationTaskMessagesTx(tx, taskID); err != nil {
				return false, err
			}
		}
		if eventType == NotificationEventTypeChannelSpeedLow || eventType == NotificationEventTypeChannelTTFTSlow {
			metric := ChannelSpeedMetricOutput
			if eventType == NotificationEventTypeChannelTTFTSlow {
				metric = ChannelSpeedMetricTTFT
			}
			if err := DeleteChannelSpeedMonitorAlertStatesForTaskMetricTx(tx, taskID, metric); err != nil {
				return false, err
			}
		}
	}
	return added, nil
}

func CancelNotificationTaskEventDeliveriesTx(tx *gorm.DB, taskID int, eventTypes []string, reason string) error {
	if tx == nil || taskID <= 0 || len(eventTypes) == 0 {
		return errors.New("invalid notification event delivery cancellation")
	}
	return tx.Model(&NotificationDelivery{}).
		Where("task_id = ? AND event_id IN (?) AND status IN ?", taskID,
			tx.Model(&NotificationEvent{}).Select("id").Where("event_type IN ?", eventTypes),
			[]string{NotificationDeliveryPending, NotificationDeliveryRetrying, NotificationDeliveryClaimed}).
		Updates(map[string]any{
			"status": NotificationDeliveryCanceled, "last_error": truncateNotificationError(reason), "updated_at": nowUnix(),
		}).Error
}

// MigrateNotificationTaskEvents projects every existing single-event task into
// its event table. The unique key makes this safe to repeat on all supported DBs.
func MigrateNotificationTaskEvents() error {
	if DB == nil || !DB.Migrator().HasTable(&NotificationTaskEvent{}) {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var tasks []NotificationTask
		if err := tx.Select("id", "event_type", "template", "filter_config", "created_at", "updated_at").Order("id ASC").Find(&tasks).Error; err != nil {
			return err
		}
		if len(tasks) == 0 {
			return nil
		}
		if err := tx.Model(&NotificationTaskEvent{}).Where("effective_at = 0").UpdateColumn("effective_at", nowUnix()).Error; err != nil {
			return err
		}
		var existing []NotificationTaskEvent
		if err := tx.Select("task_id", "event_type").Find(&existing).Error; err != nil {
			return err
		}
		seen := make(map[string]struct{}, len(existing))
		for _, event := range existing {
			seen[fmt.Sprintf("%d\x00%s", event.TaskId, event.EventType)] = struct{}{}
		}
		rows := make([]NotificationTaskEvent, 0, len(tasks))
		for _, task := range tasks {
			if task.Id <= 0 || strings.TrimSpace(task.EventType) == "" {
				continue
			}
			key := fmt.Sprintf("%d\x00%s", task.Id, task.EventType)
			if _, exists := seen[key]; exists {
				continue
			}
			createdAt := task.CreatedAt
			if createdAt <= 0 {
				createdAt = nowUnix()
			}
			rows = append(rows, NotificationTaskEvent{EffectiveAt: nowUnix(),
				TaskId: task.Id, EventType: task.EventType,
				Template:     NormalizeNotificationTaskTemplate(task.EventType, task.Template),
				FilterConfig: task.FilterConfig, CreatedAt: createdAt,
				UpdatedAt: task.UpdatedAt,
			})
		}
		if len(rows) == 0 {
			return nil
		}
		return tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&rows, 100).Error
	})
}

func NotificationTaskLastTriggeredAt() (map[int]int64, error) {
	var rows []struct {
		TaskID          int   `gorm:"column:task_id"`
		LastTriggeredAt int64 `gorm:"column:last_triggered_at"`
	}
	if err := DB.Model(&NotificationDelivery{}).
		Select("task_id, MAX(created_at) AS last_triggered_at").
		Group("task_id").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	result := make(map[int]int64, len(rows))
	for _, row := range rows {
		result[row.TaskID] = row.LastTriggeredAt
	}
	return result, nil
}

// CancelNotificationTaskDeliveriesTx cancels work that has not started sending yet.
func CancelNotificationTaskDeliveriesTx(tx *gorm.DB, taskID int, reason string) error {
	if tx == nil || taskID <= 0 {
		return errors.New("invalid notification task cancellation")
	}
	if err := tx.Model(&NotificationDelivery{}).
		Where("task_id = ? AND status IN ?", taskID, []string{NotificationDeliveryPending, NotificationDeliveryRetrying, NotificationDeliveryClaimed}).
		Updates(map[string]interface{}{
			"status":     NotificationDeliveryCanceled,
			"last_error": truncateNotificationError(reason),
			"updated_at": nowUnix(),
		}).Error; err != nil {
		return err
	}
	return ClearTicketNotificationTaskMessagesTx(tx, taskID)
}

func UpdateNotificationTask(task *NotificationTask) error {
	if task == nil || task.Id <= 0 || task.BotId <= 0 || strings.TrimSpace(task.Name) == "" || strings.TrimSpace(task.EventType) == "" {
		return errors.New("invalid notification task")
	}
	task.Template = NormalizeNotificationTaskTemplate(task.EventType, task.Template)
	if strings.TrimSpace(task.Template) == "" {
		task.Template = NotificationTaskDefaultTemplate
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var current NotificationTask
		if err := tx.First(&current, task.Id).Error; err != nil {
			return err
		}
		var bot NotificationBot
		if err := tx.Select("id").First(&bot, task.BotId).Error; err != nil {
			return err
		}
		eventType := strings.TrimSpace(task.EventType)
		eventTypeChanged := current.EventType != eventType
		updates := map[string]interface{}{
			"name":       strings.TrimSpace(task.Name),
			"event_type": eventType,
			"bot_id":     task.BotId,
			"template":   task.Template,
			"enabled":    task.Enabled,
			"updated_at": nowUnix(),
		}
		var currentEvents []NotificationTaskEvent
		hasTaskEventTable := tx.Migrator().HasTable(&NotificationTaskEvent{})
		if hasTaskEventTable {
			if err := tx.Where("task_id = ?", task.Id).Order("sort_order ASC").Order("id ASC").Find(&currentEvents).Error; err != nil {
				return err
			}
		}
		events := make([]NotificationTaskEvent, 0, len(currentEvents)+1)
		primaryFound := false
		for _, event := range currentEvents {
			if eventTypeChanged && event.EventType == current.EventType {
				continue
			}
			if event.EventType == eventType {
				event.Template, event.FilterConfig = task.Template, task.FilterConfig
				primaryFound = true
			}
			events = append(events, event)
		}
		if !primaryFound {
			events = append([]NotificationTaskEvent{{EventType: eventType, Template: task.Template, FilterConfig: task.FilterConfig}}, events...)
		}
		if _, err := ReplaceNotificationTaskEventsTx(tx, task.Id, events); err != nil {
			return err
		}
		if err := InvalidateSpeedTaskTx(tx, task.Id); err != nil {
			return err
		}
		if task.Enabled && !current.Enabled {
			var latest NotificationEvent
			if err := tx.Order("id desc").First(&latest).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			updates["active_after_event_id"] = latest.Id
		}
		if err := tx.Model(&NotificationTask{}).Where("id = ?", task.Id).Updates(updates).Error; err != nil {
			return err
		}
		if !task.Enabled {
			if err := CancelNotificationTaskDeliveriesTx(tx, task.Id, "notification task disabled"); err != nil {
				return err
			}
			return DeleteChannelSpeedMonitorAlertStatesForTaskTx(tx, task.Id)
		}
		return nil
	})
}

func DeleteNotificationTask(id int) error {
	if id <= 0 {
		return errors.New("invalid notification task id")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var active int64
		if err := tx.Model(&NotificationDelivery{}).Where("task_id = ? AND status IN ?", id, []string{NotificationDeliveryPending, NotificationDeliveryRetrying, NotificationDeliveryClaimed, NotificationDeliverySending}).Count(&active).Error; err != nil {
			return err
		}
		if active > 0 {
			return errors.New("notification task still has active deliveries")
		}
		if err := ClearTicketNotificationTaskMessagesTx(tx, id); err != nil {
			return err
		}
		if err := tx.Where("task_id = ?", id).Delete(&NotificationDelivery{}).Error; err != nil {
			return err
		}
		if err := tx.Where("task_id = ?", id).Delete(&NotificationTarget{}).Error; err != nil {
			return err
		}
		if tx.Migrator().HasTable(&NotificationTaskEvent{}) {
			if err := tx.Where("task_id = ?", id).Delete(&NotificationTaskEvent{}).Error; err != nil {
				return err
			}
		}
		if err := DeleteChannelSpeedMonitorAlertStatesForTaskTx(tx, id); err != nil {
			return err
		}
		return tx.Delete(&NotificationTask{}, id).Error
	})
}

// SetNotificationTaskEnabled re-baselines a task when it is enabled, so old events are not replayed.
func SetNotificationTaskEnabled(id int, enabled bool) error {
	if id <= 0 {
		return errors.New("invalid notification task id")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var current NotificationTask
		if err := tx.Select("id", "enabled").Where("id = ?", id).Take(&current).Error; err != nil {
			return err
		}
		if current.Enabled == enabled {
			return nil
		}
		now := nowUnix()
		updates := map[string]interface{}{"enabled": enabled, "updated_at": now, "revision": gorm.Expr("revision + 1")}
		if enabled {
			var latest NotificationEvent
			if err := tx.Order("id desc").First(&latest).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			updates["active_after_event_id"] = latest.Id
			if tx.Migrator().HasTable(&NotificationTaskEvent{}) {
				if err := tx.Model(&NotificationTaskEvent{}).
					Where("task_id = ? AND event_type IN ?", id, []string{NotificationEventTypeChannelSpeedLow, NotificationEventTypeChannelTTFTSlow}).
					Update("effective_at", now).Error; err != nil {
					return err
				}
			}
		}
		if err := tx.Model(&NotificationTask{}).Where("id = ?", id).Updates(updates).Error; err != nil {
			return err
		}
		if err := CancelNotificationTaskEventDeliveriesTx(tx, id, []string{NotificationEventTypeChannelSpeedLow, NotificationEventTypeChannelTTFTSlow, NotificationEventTypeChannelSpeedRecovered}, "notification task state changed"); err != nil {
			return err
		}
		if !enabled {
			if err := CancelNotificationTaskDeliveriesTx(tx, id, "notification task disabled"); err != nil {
				return err
			}
		}
		return DeleteChannelSpeedMonitorAlertStatesForTaskTx(tx, id)
	})
}

func CreateNotificationTarget(target *NotificationTarget) error {
	if target == nil || target.TaskId <= 0 || strings.TrimSpace(target.ChatId) == "" {
		return errors.New("notification target task and chat id are required")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		now := nowUnix()
		target.CreatedAt, target.UpdatedAt = now, now
		if err := InvalidateSpeedTaskTx(tx, target.TaskId); err != nil {
			return err
		}
		return tx.Create(target).Error
	})
}

func ListNotificationTargets(taskID int) ([]NotificationTarget, error) {
	var targets []NotificationTarget
	query := DB.Order("id asc")
	if taskID > 0 {
		query = query.Where("task_id = ?", taskID)
	}
	err := query.Find(&targets).Error
	return targets, err
}

func UpdateNotificationTarget(target *NotificationTarget) error {
	if target == nil || target.Id <= 0 || strings.TrimSpace(target.ChatId) == "" {
		return errors.New("invalid notification target")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var existing NotificationTarget
		if err := tx.Select("id", "task_id").First(&existing, target.Id).Error; err != nil {
			return err
		}
		if err := InvalidateSpeedTaskTx(tx, existing.TaskId); err != nil {
			return err
		}
		result := tx.Model(&NotificationTarget{}).Where("id = ?", target.Id).Updates(map[string]interface{}{
			"chat_id":           strings.TrimSpace(target.ChatId),
			"message_thread_id": target.MessageThreadID,
			"mention_user_id":   strings.TrimSpace(target.MentionUserId),
			"mention_name":      strings.TrimSpace(target.MentionName),
			"enabled":           target.Enabled,
			"updated_at":        nowUnix(),
		})
		if result.Error != nil {
			return result.Error
		}
		return nil
	})
}

func DeleteNotificationTarget(id int) error {
	if id <= 0 {
		return errors.New("invalid notification target id")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var active int64
		if err := tx.Model(&NotificationDelivery{}).Where("target_id = ? AND status IN ?", id, []string{NotificationDeliveryPending, NotificationDeliveryRetrying, NotificationDeliveryClaimed, NotificationDeliverySending}).Count(&active).Error; err != nil {
			return err
		}
		if active > 0 {
			return errors.New("notification target still has active deliveries")
		}
		var target NotificationTarget
		if err := tx.First(&target, id).Error; err != nil {
			return err
		}
		if err := InvalidateSpeedTaskTx(tx, target.TaskId); err != nil {
			return err
		}
		result := tx.Delete(&NotificationTarget{}, id)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
}

// EnqueueNotificationEvent 在独立事务中写入幂等事件和投递记录。
// 渠道状态等非事务业务事件使用此入口；通知存储尚未迁移时静默跳过。
func EnqueueNotificationEvent(eventType, eventKey string, payload map[string]any) error {
	if DB == nil {
		return ErrNotificationStorageUnavailable
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		return EnqueueNotificationEventTx(tx, eventType, eventKey, payload)
	})
}

// EnqueueNotificationEventTx 在业务事务内写入幂等事件和投递记录。
// 旧业务调用在迁移表尚未创建时跳过可选通知，避免影响主事务。
func EnqueueNotificationEventTx(tx *gorm.DB, eventType, eventKey string, payload map[string]any) error {
	_, err := enqueueNotificationEventTx(tx, eventType, eventKey, payload)
	if errors.Is(err, ErrNotificationStorageUnavailable) {
		return nil
	}
	return err
}

// EnqueueNotificationEventTxWithResult 返回首次入队、重复或无订阅者状态，供宿主 API 使用。
func EnqueueNotificationEventTxWithResult(tx *gorm.DB, eventType, eventKey string, payload map[string]any) (NotificationEnqueueResult, error) {
	return enqueueNotificationEventTx(tx, eventType, eventKey, payload)
}

// EnqueueNotificationEventTxForTaskWithResult targets one already-subscribed
// rule. It is used for recovery notices, which must return only to the task
// whose alert was opened.
func EnqueueNotificationEventTxForTaskWithResult(tx *gorm.DB, taskID int, eventType, eventKey string, payload map[string]any) (NotificationEnqueueResult, error) {
	if taskID <= 0 {
		return NotificationEnqueueResult{}, errors.New("notification task scope is invalid")
	}
	return enqueueNotificationEventTxForTask(tx, taskID, eventType, eventKey, payload)
}

func cleanupExpiredNotificationReceiptsTx(tx *gorm.DB, currentDedupeKey string, now int64) error {
	cutoff := now - NotificationEventReceiptTTLSeconds
	if currentDedupeKey != "" {
		if err := tx.Where("dedupe_key = ? AND created_at <= ?", currentDedupeKey, cutoff).Delete(&NotificationEventReceipt{}).Error; err != nil {
			return err
		}
	}
	var expiredIDs []int
	if err := tx.Model(&NotificationEventReceipt{}).
		Where("dedupe_key <> ? AND created_at <= ?", notificationSequenceLockKey, cutoff).
		Order("id asc").Limit(notificationReceiptCleanupLimit).Pluck("id", &expiredIDs).Error; err != nil {
		return err
	}
	if len(expiredIDs) == 0 {
		return nil
	}
	return tx.Where("id IN ?", expiredIDs).Delete(&NotificationEventReceipt{}).Error
}
func notificationReceiptExistsTx(tx *gorm.DB, dedupeKey string) (bool, error) {
	var count int64
	if err := tx.Model(&NotificationEventReceipt{}).Where("dedupe_key = ?", dedupeKey).Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

// removeExpiredTerminalNotificationEventTx releases the unique event key only
// after its receipt window has expired and every delivery outcome is terminal.
// Active or in-flight delivery rows continue to own the key, even if their
// receipt was independently aged out.
func removeExpiredTerminalNotificationEventTx(tx *gorm.DB, eventType, eventKey string) (bool, error) {
	var event NotificationEvent
	err := tx.Where("event_type = ? AND event_key = ?", eventType, eventKey).Take(&event).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	terminalStatuses := []string{NotificationDeliverySuccess, NotificationDeliveryDead, NotificationDeliveryCanceled}
	var activeCount int64
	if err := tx.Model(&NotificationDelivery{}).
		Where("event_id = ? AND status NOT IN ?", event.Id, terminalStatuses).
		Count(&activeCount).Error; err != nil {
		return false, err
	}
	if activeCount > 0 {
		return true, nil
	}
	if err := tx.Where("event_id = ?", event.Id).Delete(&NotificationDelivery{}).Error; err != nil {
		return false, err
	}
	return false, tx.Delete(&event).Error
}

func ensureNotificationReceiptTx(tx *gorm.DB, dedupeKey string, now int64) error {
	receipt := NotificationEventReceipt{
		DedupeKey:  dedupeKey,
		ClaimToken: common.GetUUID(),
		CreatedAt:  now,
	}
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&receipt).Error
}

func claimNotificationReceiptTx(tx *gorm.DB, dedupeKey string, now int64) (bool, error) {
	claimToken := common.GetUUID()
	receipt := NotificationEventReceipt{DedupeKey: dedupeKey, ClaimToken: claimToken, CreatedAt: now}
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&receipt).Error; err != nil {
		return false, err
	}
	var stored NotificationEventReceipt
	if err := tx.Where("dedupe_key = ?", dedupeKey).Take(&stored).Error; err != nil {
		return false, err
	}
	return stored.ClaimToken == claimToken, nil
}

func enqueueNotificationEventTx(tx *gorm.DB, eventType, eventKey string, payload map[string]any) (NotificationEnqueueResult, error) {
	return enqueueNotificationEventTxForTask(tx, 0, eventType, eventKey, payload)
}

func enqueueNotificationEventTxForTask(tx *gorm.DB, taskScopeID int, eventType, eventKey string, payload map[string]any) (NotificationEnqueueResult, error) {
	if tx == nil {
		return NotificationEnqueueResult{}, errors.New("notification transaction is nil")
	}
	if !tx.Migrator().HasTable(&NotificationEvent{}) || !tx.Migrator().HasTable(&NotificationEventReceipt{}) {
		return NotificationEnqueueResult{}, ErrNotificationStorageUnavailable
	}
	eventType, eventKey = strings.TrimSpace(eventType), strings.TrimSpace(eventKey)
	if eventType == "" || eventKey == "" {
		return NotificationEnqueueResult{}, errors.New("notification event type and key are required")
	}
	if err := LockNotificationSequenceTx(tx); err != nil {
		return NotificationEnqueueResult{}, err
	}
	now := nowUnix()
	dedupeKey := notificationEventDedupeKey(eventType, eventKey)
	if err := cleanupExpiredNotificationReceiptsTx(tx, dedupeKey, now); err != nil {
		return NotificationEnqueueResult{}, err
	}
	receiptExists, err := notificationReceiptExistsTx(tx, dedupeKey)
	if err != nil {
		return NotificationEnqueueResult{}, err
	}
	if receiptExists {
		return NotificationEnqueueResult{Status: NotificationEnqueueDuplicate}, nil
	}
	activeEventExists, err := removeExpiredTerminalNotificationEventTx(tx, eventType, eventKey)
	if err != nil {
		return NotificationEnqueueResult{}, err
	}
	if activeEventExists {
		if err := ensureNotificationReceiptTx(tx, dedupeKey, now); err != nil {
			return NotificationEnqueueResult{}, err
		}
		return NotificationEnqueueResult{Status: NotificationEnqueueDuplicate}, nil
	}
	claimed, err := claimNotificationReceiptTx(tx, dedupeKey, now)
	if err != nil {
		return NotificationEnqueueResult{}, err
	}
	if !claimed {
		return NotificationEnqueueResult{Status: NotificationEnqueueDuplicate}, nil
	}
	data, err := common.Marshal(payload)
	if err != nil {
		return NotificationEnqueueResult{}, fmt.Errorf("marshal notification event: %w", err)
	}
	event := NotificationEvent{EventType: eventType, EventKey: eventKey, TaskScopeId: taskScopeID, Payload: string(data), CreatedAt: now}
	if err := tx.Create(&event).Error; err != nil {
		return NotificationEnqueueResult{}, err
	}
	type notificationSubscriber struct {
		TargetId      int    `gorm:"column:target_id"`
		TaskId        int    `gorm:"column:task_id"`
		ChatId        string `gorm:"column:chat_id"`
		MentionUserId string `gorm:"column:mention_user_id"`
		MentionName   string `gorm:"column:mention_name"`
		FilterConfig  string `gorm:"column:filter_config"`
		Template      string `gorm:"column:template"`
	}
	var subscribers []notificationSubscriber
	subscriberQuery := tx.Table("notification_targets AS target").
		Joins("JOIN notification_tasks AS task ON task.id = target.task_id").
		Joins("JOIN notification_bots AS bot ON bot.id = task.bot_id")
	if tx.Migrator().HasTable(&NotificationTaskEvent{}) {
		subscriberQuery = subscriberQuery.Select("target.id AS target_id, target.task_id, target.chat_id, target.mention_user_id, target.mention_name, subscribed.filter_config, subscribed.template").
			Joins("JOIN notification_task_events AS subscribed ON subscribed.task_id = task.id").
			Where("task.enabled = ? AND target.enabled = ? AND bot.enabled = ? AND subscribed.event_type = ? AND task.active_after_event_id < ?", true, true, true, eventType, event.Id)
	} else {
		subscriberQuery = subscriberQuery.Select("target.id AS target_id, target.task_id, target.chat_id, target.mention_user_id, target.mention_name, task.filter_config, task.template").
			Where("task.enabled = ? AND target.enabled = ? AND bot.enabled = ? AND task.event_type = ? AND task.active_after_event_id < ?", true, true, true, eventType, event.Id)
	}
	if taskScopeID > 0 {
		subscriberQuery = subscriberQuery.Where("task.id = ?", taskScopeID)
	}
	if err := subscriberQuery.Find(&subscribers).Error; err != nil {
		return NotificationEnqueueResult{}, err
	}
	filtered := subscribers[:0]
	for _, subscriber := range subscribers {
		if !notificationTaskFilterMatches(subscriber.FilterConfig, payload) {
			continue
		}
		skipped, dedupErr := notificationTaskPrefixDeduped(tx, subscriber.TaskId, subscriber.FilterConfig, payload, now)
		if dedupErr != nil {
			return NotificationEnqueueResult{}, dedupErr
		}
		if skipped {
			continue
		}
		filtered = append(filtered, subscriber)
	}
	if len(filtered) == 0 {
		// 没有启用的接收目标或没有匹配筛选条件时不积累事件 payload。
		if err := tx.Delete(&event).Error; err != nil {
			return NotificationEnqueueResult{}, err
		}
		return NotificationEnqueueResult{Status: NotificationEnqueueAcceptedWithoutSubscriber}, nil
	}
	deliveryCount := 0
	for _, subscriber := range filtered {
		cycle, _ := payload["speed_cycle"].(string)
		if taskScopeID == 0 {
			cycle = ""
		}
		if eventType == NotificationEventTypeChannelSpeedRecovered {
			confirmed, _ := payload["speed_confirmed"].(string)
			if !speedConfirmed(confirmed, subscriber.TargetId) {
				continue
			}
		}
		delivery := NotificationDelivery{EventId: event.Id, TaskId: subscriber.TaskId, TargetId: subscriber.TargetId, Status: NotificationDeliveryPending, NextAttemptAt: now, CreatedAt: now, UpdatedAt: now}
		delivery.SpeedCycle = cycle
		if err := tx.Create(&delivery).Error; err != nil {
			return NotificationEnqueueResult{}, err
		}
		deliveryCount++
	}
	return NotificationEnqueueResult{Status: NotificationEnqueueQueued, DeliveryCount: deliveryCount}, nil
}

func notificationEventDedupeKey(eventType, eventKey string) string {
	sum := sha256.Sum256([]byte(eventType + "\x00" + eventKey))
	return hex.EncodeToString(sum[:])
}

func HasNotificationDeliveryWork(now int64, leaseSeconds int64) (bool, error) {
	if now <= 0 {
		now = nowUnix()
	}
	if leaseSeconds <= 0 {
		leaseSeconds = 120
	}
	var delivery NotificationDelivery
	result := DB.Select("id").Where("(status IN ? AND next_attempt_at <= ?) OR (status IN ? AND updated_at <= ?)",
		[]string{NotificationDeliveryPending, NotificationDeliveryRetrying}, now,
		[]string{NotificationDeliveryClaimed, NotificationDeliverySending}, now-leaseSeconds).
		Limit(1).Find(&delivery)
	return result.RowsAffected > 0, result.Error
}

func ClaimNotificationDeliveries(limit int, now int64, leaseSeconds int64) ([]NotificationDeliveryWork, error) {
	if limit <= 0 {
		limit = 50
	}
	if now <= 0 {
		now = nowUnix()
	}
	if leaseSeconds <= 0 {
		leaseSeconds = 120
	}
	var staleClaimedIDs []int
	if err := DB.Model(&NotificationDelivery{}).
		Where("status = ? AND updated_at <= ?", NotificationDeliveryClaimed, now-leaseSeconds).
		Limit(limit).Pluck("id", &staleClaimedIDs).Error; err != nil {
		return nil, err
	}
	if len(staleClaimedIDs) > 0 {
		releaseResult := DB.Model(&NotificationDelivery{}).
			Where("id IN ? AND status = ?", staleClaimedIDs, NotificationDeliveryClaimed).
			Updates(map[string]interface{}{
				"status":          NotificationDeliveryRetrying,
				"next_attempt_at": now,
				"last_error":      "delivery claim expired before sending; retrying safely",
				"updated_at":      now,
			})
		if releaseResult.Error != nil {
			return nil, releaseResult.Error
		}
	}

	var staleSending []NotificationDelivery
	if err := DB.Select("id", "task_id").
		Where("status = ? AND updated_at <= ?", NotificationDeliverySending, now-leaseSeconds).
		Limit(limit).Find(&staleSending).Error; err != nil {
		return nil, err
	}
	for _, delivery := range staleSending {
		err := MarkNotificationDeliveryDead(delivery.Id, "delivery result is unknown after worker interruption; automatic retry was skipped to avoid duplicate notification")
		if err != nil && !errors.Is(err, ErrNotificationDeliveryState) {
			return nil, err
		}
	}

	var candidates []NotificationDelivery
	if err := DB.Where("status IN ? AND next_attempt_at <= ?", []string{NotificationDeliveryPending, NotificationDeliveryRetrying}, now).
		Order("id asc").Limit(limit).Find(&candidates).Error; err != nil {
		return nil, err
	}
	claimed := make([]NotificationDeliveryWork, 0, len(candidates))
	var claimErrors error
	for _, candidate := range candidates {
		result := DB.Model(&NotificationDelivery{}).Where("id = ? AND status = ? AND attempt_count = ? AND updated_at = ?", candidate.Id, candidate.Status, candidate.AttemptCount, candidate.UpdatedAt).
			Updates(map[string]interface{}{"status": NotificationDeliveryClaimed, "updated_at": now})
		if result.Error != nil {
			claimErrors = errors.Join(claimErrors, result.Error)
			continue
		}
		if result.RowsAffected != 1 {
			continue
		}
		var work NotificationDeliveryWork
		loadErr := DB.First(&work.Delivery, candidate.Id).Error
		if loadErr == nil {
			loadErr = DB.First(&work.Event, work.Delivery.EventId).Error
		}
		if loadErr == nil {
			loadErr = DB.First(&work.Task, work.Delivery.TaskId).Error
		}
		if loadErr == nil {
			if !DB.Migrator().HasTable(&NotificationTaskEvent{}) && work.Task.EventType == work.Event.EventType {
				work.TaskEvent = NotificationTaskEvent{TaskId: work.Task.Id, EventType: work.Task.EventType, Template: work.Task.Template, FilterConfig: work.Task.FilterConfig}
			} else {
				loadErr = DB.Where("task_id = ? AND event_type = ?", work.Task.Id, work.Event.EventType).First(&work.TaskEvent).Error
				if errors.Is(loadErr, gorm.ErrRecordNotFound) && work.Task.EventType == work.Event.EventType {
					work.TaskEvent = NotificationTaskEvent{TaskId: work.Task.Id, EventType: work.Task.EventType, Template: work.Task.Template, FilterConfig: work.Task.FilterConfig}
					loadErr = nil
				}
			}
		}
		if loadErr == nil {
			loadErr = DB.First(&work.Target, work.Delivery.TargetId).Error
		}
		if loadErr == nil {
			loadErr = DB.First(&work.Bot, work.Task.BotId).Error
		}
		if loadErr != nil {
			var releaseErr error
			if errors.Is(loadErr, gorm.ErrRecordNotFound) {
				releaseErr = MarkNotificationDeliveryDead(candidate.Id, "notification delivery relation is missing")
			} else {
				releaseErr = ReleaseNotificationDeliveryClaim(candidate.Id, now+notificationClaimRetryDelaySeconds, "load notification delivery failed")
			}
			claimErrors = errors.Join(claimErrors, loadErr, releaseErr)
			continue
		}
		claimed = append(claimed, work)
	}
	return claimed, claimErrors
}

func notificationDeliveryStateError(id int) error {
	return fmt.Errorf("%w: delivery %d", ErrNotificationDeliveryState, id)
}

func MarkNotificationDeliverySending(id int, startedAt int64, snapshot ...NotificationDeliveryWork) (int, error) {
	if startedAt <= 0 {
		startedAt = nowUnix()
	}
	attemptCount := 0
	err := DB.Transaction(func(tx *gorm.DB) error {
		if len(snapshot) > 0 && snapshot[0].Event.TaskScopeId > 0 {
			if err := LockNotificationSequenceTx(tx); err != nil {
				return err
			}
			if err := validateSpeedDeliveryTx(tx, snapshot[0]); err != nil {
				return err
			}
		}
		result := tx.Model(&NotificationDelivery{}).Where("id = ? AND status = ?", id, NotificationDeliveryClaimed).
			Updates(map[string]interface{}{
				"status":        NotificationDeliverySending,
				"attempt_count": gorm.Expr("attempt_count + ?", 1),
				"updated_at":    startedAt,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return notificationDeliveryStateError(id)
		}
		var delivery NotificationDelivery
		if err := tx.Select("attempt_count").First(&delivery, id).Error; err != nil {
			return err
		}
		attemptCount = delivery.AttemptCount
		return nil
	})
	return attemptCount, err
}

func ReleaseNotificationDeliveryClaim(id int, nextAttemptAt int64, lastError string) error {
	if nextAttemptAt <= 0 {
		nextAttemptAt = nowUnix() + notificationClaimRetryDelaySeconds
	}
	result := DB.Model(&NotificationDelivery{}).Where("id = ? AND status = ?", id, NotificationDeliveryClaimed).
		Updates(map[string]interface{}{
			"status":          NotificationDeliveryRetrying,
			"next_attempt_at": nextAttemptAt,
			"updated_at":      nowUnix(),
			"last_error":      truncateNotificationError(lastError),
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return notificationDeliveryStateError(id)
	}
	return nil
}

func MarkNotificationDeliveryRetry(id int, nextAttemptAt int64, lastError string) error {
	if nextAttemptAt <= 0 {
		nextAttemptAt = nowUnix() + 60
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var d NotificationDelivery
		if err := tx.Where("id=? AND status=?", id, NotificationDeliverySending).Take(&d).Error; err != nil {
			return err
		}
		status := NotificationDeliveryRetrying
		if d.SpeedCycle != "" {
			var e NotificationEvent
			if err := tx.First(&e, d.EventId).Error; err != nil {
				return err
			}
			var count int64
			if err := tx.Model(&ChannelSpeedMonitorAlertState{}).Where("cycle=? AND alert_active=?", d.SpeedCycle, e.EventType != NotificationEventTypeChannelSpeedRecovered).Count(&count).Error; err != nil {
				return err
			}
			if count == 0 {
				status = NotificationDeliveryCanceled
			}
		}
		result := tx.Model(&NotificationDelivery{}).Where("id=? AND status=?", id, NotificationDeliverySending).Updates(map[string]any{"status": status, "next_attempt_at": nextAttemptAt, "updated_at": nowUnix(), "last_error": truncateNotificationError(lastError)})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return notificationDeliveryStateError(id)
		}
		return nil
	})
}

func markNotificationDeliveryTerminal(id int, fromStatuses []string, status string, updates map[string]interface{}) error {
	taskID := 0
	if err := DB.Transaction(func(tx *gorm.DB) error {
		var delivery NotificationDelivery
		if err := tx.Select("task_id", "speed_cycle", "target_id", "event_id").First(&delivery, id).Error; err != nil {
			return err
		}
		if delivery.SpeedCycle != "" && status == NotificationDeliverySuccess {
			if err := LockNotificationSequenceTx(tx); err != nil {
				return err
			}
			var state ChannelSpeedMonitorAlertState
			err := lockForUpdate(tx).Where("cycle=?", delivery.SpeedCycle).Take(&state).Error
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			if err == nil && !speedConfirmed(state.Confirmed, delivery.TargetId) {
				if err := tx.Model(&state).UpdateColumn("confirmed", state.Confirmed+fmt.Sprintf(",%d,", delivery.TargetId)).Error; err != nil {
					return err
				}
			}
		}
		updates["status"] = status
		result := tx.Model(&NotificationDelivery{}).Where("id = ? AND status IN ?", id, fromStatuses).Updates(updates)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return notificationDeliveryStateError(id)
		}
		taskID = delivery.TaskId
		return nil
	}); err != nil {
		return err
	}
	return PruneNotificationHistoryForTask(taskID)
}

func MarkNotificationDeliverySuccess(id int, sentAt int64) error {
	if sentAt <= 0 {
		sentAt = nowUnix()
	}
	return markNotificationDeliveryTerminal(
		id,
		[]string{NotificationDeliverySending},
		NotificationDeliverySuccess,
		map[string]interface{}{"sent_at": sentAt, "updated_at": sentAt, "last_error": ""},
	)
}

func MarkNotificationDeliveryDead(id int, lastError string) error {
	now := nowUnix()
	return markNotificationDeliveryTerminal(
		id,
		[]string{NotificationDeliveryClaimed, NotificationDeliverySending},
		NotificationDeliveryDead,
		map[string]interface{}{"updated_at": now, "last_error": truncateNotificationError(lastError)},
	)
}

func MarkNotificationDeliveryCanceled(id int, reason string) error {
	now := nowUnix()
	return markNotificationDeliveryTerminal(
		id,
		[]string{NotificationDeliveryClaimed, NotificationDeliverySending},
		NotificationDeliveryCanceled,
		map[string]interface{}{"updated_at": now, "last_error": truncateNotificationError(reason)},
	)
}

func truncateNotificationError(value string) string {
	value = strings.ToValidUTF8(strings.TrimSpace(value), "�")
	for len(value) > 2048 {
		_, size := utf8.DecodeLastRuneInString(value)
		value = value[:len(value)-size]
	}
	return value
}

func pruneNotificationHistoryForTaskTx(tx *gorm.DB, taskID int) error {
	if tx == nil || taskID <= 0 {
		return nil
	}
	terminal := []string{NotificationDeliverySuccess, NotificationDeliveryDead, NotificationDeliveryCanceled}
	var oldEventIDs []int
	query := tx.Model(&NotificationDelivery{}).Select("event_id").Where("task_id = ?", taskID).Group("event_id").
		Having("SUM(CASE WHEN status NOT IN ? THEN 1 ELSE 0 END) = 0", terminal).Order("MAX(id) DESC").Offset(5).Pluck("event_id", &oldEventIDs)
	if query.Error != nil {
		return query.Error
	}
	for _, eventID := range oldEventIDs {
		if err := tx.Where("task_id = ? AND event_id = ? AND status IN ?", taskID, eventID, terminal).Delete(&NotificationDelivery{}).Error; err != nil {
			return err
		}
		var count int64
		if err := tx.Model(&NotificationDelivery{}).Where("event_id = ?", eventID).Count(&count).Error; err != nil {
			return err
		}
		if count == 0 {
			if err := tx.Delete(&NotificationEvent{}, eventID).Error; err != nil {
				return err
			}
		}
	}
	return nil
}

// PruneNotificationHistoryForTask 只清理指定任务超过五个终态事件的历史记录。
func PruneNotificationHistoryForTask(taskID int) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		return pruneNotificationHistoryForTaskTx(tx, taskID)
	})
}

// PruneNotificationHistoryForBot 只清理指定 Bot 所属任务的历史记录。
func PruneNotificationHistoryForBot(botID int) error {
	var taskIDs []int
	if err := DB.Model(&NotificationTask{}).Where("bot_id = ?", botID).Pluck("id", &taskIDs).Error; err != nil {
		return err
	}
	for _, taskID := range taskIDs {
		if err := PruneNotificationHistoryForTask(taskID); err != nil {
			return err
		}
	}
	return nil
}

func ListNotificationHistory(taskID, limit int) ([]NotificationDelivery, error) {
	if limit <= 0 || limit > 5 {
		limit = 5
	}
	var items []NotificationDelivery
	query := DB.Where("status IN ?", []string{NotificationDeliverySuccess, NotificationDeliveryDead, NotificationDeliveryCanceled})
	if taskID > 0 {
		query = query.Where("task_id = ?", taskID)
	}
	err := query.Order("id desc").Limit(limit).Find(&items).Error
	return items, err
}
