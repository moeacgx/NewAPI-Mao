package model

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	ChannelSpeedMonitorConfigID = 1
	ChannelSpeedScopeAll        = "all"
	ChannelSpeedScopeGroup      = "group"
	ChannelSpeedScopeModel      = "model"
	ChannelSpeedScopeChannel    = "channel"
	ChannelSpeedMetricOutput    = "output_speed"
	ChannelSpeedMetricTTFT      = "ttft"
)

type ChannelSpeedMonitorScope struct {
	Type           string `json:"type"`
	GroupId        int    `json:"group_id,omitempty"`
	ModelDimension string `json:"model_dimension,omitempty"`
	ModelHash      string `json:"model_hash,omitempty"`
	ModelName      string `json:"model_name,omitempty"`
	ChannelId      int    `json:"channel_id,omitempty"`
}

type ChannelPerformanceScope struct {
	Type      string
	GroupHash string
	ModelHash string
	ChannelId int
}

type ChannelSpeedMonitorConfig struct {
	EffectiveAt            int64   `json:"-" gorm:"not null;default:0"`
	AlertRevision          int64   `json:"-" gorm:"not null;default:0"`
	Id                     int     `json:"id" gorm:"primaryKey"`
	Enabled                bool    `json:"enabled" gorm:"not null"`
	ModelDimension         string  `json:"model_dimension" gorm:"size:16;not null"`
	OutputSpeedRedYellow   float64 `json:"output_speed_red_yellow" gorm:"not null"`
	OutputSpeedYellowGreen float64 `json:"output_speed_yellow_green" gorm:"not null"`
	OutputSpeedGreenDeep   float64 `json:"output_speed_green_deep" gorm:"not null"`
	TTFTDeepGreenSeconds   float64 `json:"ttft_deep_green_seconds" gorm:"not null"`
	TTFTGreenYellowSeconds float64 `json:"ttft_green_yellow_seconds" gorm:"not null"`
	TTFTYellowRedSeconds   float64 `json:"ttft_yellow_red_seconds" gorm:"not null"`
	AlertOutputSpeedBelow  float64 `json:"alert_output_speed_below" gorm:"not null"`
	AlertTTFTAboveSeconds  float64 `json:"alert_ttft_above_seconds" gorm:"not null"`
	AlertWindowMinutes     int     `json:"alert_window_minutes" gorm:"not null"`
	AlertSustainMinutes    int     `json:"alert_sustain_minutes" gorm:"not null"`
	AlertMinimumSamples    int     `json:"alert_minimum_samples" gorm:"not null"`
	AlertCooldownMinutes   int     `json:"alert_cooldown_minutes" gorm:"not null"`
	ScopesJSON             string  `json:"-" gorm:"type:text;not null"`
	Revision               int64   `json:"revision" gorm:"not null"`
	UpdatedAt              int64   `json:"updated_at" gorm:"not null"`
}

func (ChannelSpeedMonitorConfig) TableName() string { return "channel_speed_monitor_configs" }

type ChannelSpeedMonitorAlertState struct {
	Cycle            string  `gorm:"size:64;index"`
	Confirmed        string  `gorm:"type:text"`
	Id               int64   `json:"id" gorm:"primaryKey"`
	TaskId           int     `json:"task_id" gorm:"not null;uniqueIndex:idx_channel_speed_alert_state,priority:1;index"`
	StateKey         string  `json:"state_key" gorm:"size:64;not null;uniqueIndex:idx_channel_speed_alert_state,priority:2"`
	Metric           string  `json:"metric" gorm:"size:24;not null"`
	GroupId          int     `json:"group_id" gorm:"not null;default:0"`
	GroupCode        string  `json:"group_code" gorm:"size:64;not null;default:''"`
	GroupName        string  `json:"group_name" gorm:"size:128;not null;default:''"`
	ModelDimension   string  `json:"model_dimension" gorm:"size:16;not null"`
	ModelHash        string  `json:"model_hash" gorm:"size:64;not null"`
	ModelName        string  `json:"model_name" gorm:"size:191;not null;default:''"`
	ChannelId        int     `json:"channel_id" gorm:"not null;index"`
	ChannelName      string  `json:"channel_name" gorm:"size:191;not null;default:''"`
	Stream           bool    `json:"stream" gorm:"not null"`
	ConfigRevision   int64   `json:"config_revision" gorm:"not null"`
	LastWindowEndTs  int64   `json:"last_window_end_ts" gorm:"not null;default:0"`
	ConditionStartTs int64   `json:"condition_start_ts" gorm:"not null;default:0"`
	AlertActive      bool    `json:"alert_active" gorm:"not null"`
	LastNotifiedAt   int64   `json:"last_notified_at" gorm:"not null;default:0"`
	LastValue        float64 `json:"last_value" gorm:"not null;default:0"`
	EffectiveSamples int64   `json:"effective_samples" gorm:"not null;default:0"`
	UpdatedAt        int64   `json:"updated_at" gorm:"not null"`
}

func (ChannelSpeedMonitorAlertState) TableName() string {
	return "channel_speed_monitor_alert_states"
}

func DefaultChannelSpeedMonitorConfig() ChannelSpeedMonitorConfig {
	return ChannelSpeedMonitorConfig{
		Id: ChannelSpeedMonitorConfigID, Enabled: false, ModelDimension: "requested",
		OutputSpeedRedYellow: 10, OutputSpeedYellowGreen: 25, OutputSpeedGreenDeep: 50,
		TTFTDeepGreenSeconds: 1, TTFTGreenYellowSeconds: 2, TTFTYellowRedSeconds: 5,
		AlertOutputSpeedBelow: 10, AlertTTFTAboveSeconds: 2,
		AlertWindowMinutes: 5, AlertSustainMinutes: 10, AlertMinimumSamples: 5, AlertCooldownMinutes: 30,
		Revision: 1,
	}
}

func (config ChannelSpeedMonitorConfig) Normalized() ChannelSpeedMonitorConfig {
	defaults := DefaultChannelSpeedMonitorConfig()
	if config.Id <= 0 {
		config.Id = ChannelSpeedMonitorConfigID
	}
	if config.ModelDimension != "requested" && config.ModelDimension != "upstream" {
		config.ModelDimension = defaults.ModelDimension
	}
	if !finiteNonNegative(config.OutputSpeedRedYellow) || !finiteNonNegative(config.OutputSpeedYellowGreen) || !finiteNonNegative(config.OutputSpeedGreenDeep) ||
		!(config.OutputSpeedRedYellow < config.OutputSpeedYellowGreen && config.OutputSpeedYellowGreen < config.OutputSpeedGreenDeep) {
		config.OutputSpeedRedYellow, config.OutputSpeedYellowGreen, config.OutputSpeedGreenDeep = defaults.OutputSpeedRedYellow, defaults.OutputSpeedYellowGreen, defaults.OutputSpeedGreenDeep
	}
	if !finiteNonNegative(config.TTFTDeepGreenSeconds) || !finiteNonNegative(config.TTFTGreenYellowSeconds) || !finiteNonNegative(config.TTFTYellowRedSeconds) ||
		!(config.TTFTDeepGreenSeconds < config.TTFTGreenYellowSeconds && config.TTFTGreenYellowSeconds < config.TTFTYellowRedSeconds) {
		config.TTFTDeepGreenSeconds, config.TTFTGreenYellowSeconds, config.TTFTYellowRedSeconds = defaults.TTFTDeepGreenSeconds, defaults.TTFTGreenYellowSeconds, defaults.TTFTYellowRedSeconds
	}
	if !finiteNonNegative(config.AlertOutputSpeedBelow) {
		config.AlertOutputSpeedBelow = defaults.AlertOutputSpeedBelow
	}
	if !finiteNonNegative(config.AlertTTFTAboveSeconds) {
		config.AlertTTFTAboveSeconds = defaults.AlertTTFTAboveSeconds
	}
	if config.AlertWindowMinutes < 1 || config.AlertWindowMinutes > 1440 {
		config.AlertWindowMinutes = defaults.AlertWindowMinutes
	}
	if config.AlertSustainMinutes < 1 || config.AlertSustainMinutes > 10080 {
		config.AlertSustainMinutes = defaults.AlertSustainMinutes
	}
	if config.AlertMinimumSamples < 1 || config.AlertMinimumSamples > 100000 {
		config.AlertMinimumSamples = defaults.AlertMinimumSamples
	}
	if config.AlertCooldownMinutes < 1 || config.AlertCooldownMinutes > 10080 {
		config.AlertCooldownMinutes = defaults.AlertCooldownMinutes
	}
	if strings.TrimSpace(config.ScopesJSON) == "" {
		config.ScopesJSON = "[]"
	}
	if config.Revision <= 0 {
		config.Revision = defaults.Revision
	}
	return config
}

func finiteNonNegative(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value >= 0
}

func channelSpeedMonitorAllScopesJSON() string {
	data, err := common.Marshal([]ChannelSpeedMonitorScope{{Type: ChannelSpeedScopeAll}})
	if err != nil {
		return "[]"
	}
	return string(data)
}

func EnsureChannelSpeedMonitorConfig() error {
	if DB == nil {
		return errors.New("channel speed monitor database unavailable")
	}
	defaults := DefaultChannelSpeedMonitorConfig()
	defaults.ScopesJSON = channelSpeedMonitorAllScopesJSON()
	defaults.UpdatedAt = time.Now().Unix()
	return DB.Transaction(func(tx *gorm.DB) error {
		var current ChannelSpeedMonitorConfig
		err := tx.Where("id = ?", ChannelSpeedMonitorConfigID).Take(&current).Error
		if err == nil {
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		return tx.Create(&defaults).Error
	})
}

func GetChannelSpeedMonitorConfig() (ChannelSpeedMonitorConfig, []ChannelSpeedMonitorScope, error) {
	return readChannelSpeedMonitorConfig(true)
}

// 报表读取配置时不初始化持久化状态。
func ReadChannelSpeedMonitorConfig() (ChannelSpeedMonitorConfig, []ChannelSpeedMonitorScope, error) {
	return readChannelSpeedMonitorConfig(false)
}

func readChannelSpeedMonitorConfig(initialize bool) (ChannelSpeedMonitorConfig, []ChannelSpeedMonitorScope, error) {
	if DB == nil {
		return ChannelSpeedMonitorConfig{}, nil, errors.New("channel speed monitor database unavailable")
	}
	var config ChannelSpeedMonitorConfig
	if err := DB.Where("id = ?", ChannelSpeedMonitorConfigID).Take(&config).Error; err != nil {
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return ChannelSpeedMonitorConfig{}, nil, err
		}
		if !initialize {
			return DefaultChannelSpeedMonitorConfig(), []ChannelSpeedMonitorScope{{Type: ChannelSpeedScopeAll}}, nil
		}
		if err := EnsureChannelSpeedMonitorConfig(); err != nil {
			return ChannelSpeedMonitorConfig{}, nil, err
		}
		if err := DB.Where("id = ?", ChannelSpeedMonitorConfigID).Take(&config).Error; err != nil {
			return ChannelSpeedMonitorConfig{}, nil, err
		}
	}
	config = config.Normalized()
	scopes := make([]ChannelSpeedMonitorScope, 0)
	if err := common.UnmarshalJsonStr(config.ScopesJSON, &scopes); err != nil {
		return ChannelSpeedMonitorConfig{}, nil, fmt.Errorf("invalid channel speed monitor scope data: %w", err)
	}
	return config, scopes, nil
}

func SaveChannelSpeedMonitorConfig(config ChannelSpeedMonitorConfig, scopes []ChannelSpeedMonitorScope) (ChannelSpeedMonitorConfig, error) {
	if DB == nil {
		return ChannelSpeedMonitorConfig{}, errors.New("channel speed monitor database unavailable")
	}
	if err := EnsureChannelSpeedMonitorConfig(); err != nil {
		return ChannelSpeedMonitorConfig{}, err
	}
	scopesData, err := common.Marshal(scopes)
	if err != nil {
		return ChannelSpeedMonitorConfig{}, err
	}
	if !DB.Migrator().HasTable(&ChannelSpeedMonitorAlertState{}) {
		return ChannelSpeedMonitorConfig{}, errors.New("channel speed monitor migrations are not ready")
	}
	var saved ChannelSpeedMonitorConfig
	err = DB.Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var current ChannelSpeedMonitorConfig
		if err := lockForUpdate(tx).Where("id = ?", ChannelSpeedMonitorConfigID).Take(&current).Error; err != nil {
			return err
		}
		if config.Revision != current.Revision {
			return errors.New("监控设置已变更，请刷新")
		}
		config.Id = ChannelSpeedMonitorConfigID
		config.Revision = current.Revision + 1
		config.ScopesJSON = string(scopesData)
		config.UpdatedAt = time.Now().Unix()
		config = config.Normalized()
		previous := current
		previous.OutputSpeedRedYellow, previous.OutputSpeedYellowGreen, previous.OutputSpeedGreenDeep = config.OutputSpeedRedYellow, config.OutputSpeedYellowGreen, config.OutputSpeedGreenDeep
		previous.TTFTDeepGreenSeconds, previous.TTFTGreenYellowSeconds, previous.TTFTYellowRedSeconds = config.TTFTDeepGreenSeconds, config.TTFTGreenYellowSeconds, config.TTFTYellowRedSeconds
		previous.Revision, previous.UpdatedAt = config.Revision, config.UpdatedAt
		config.AlertRevision = current.AlertRevision
		changed := previous != config
		if changed {
			config.AlertRevision++
			config.EffectiveAt = nowUnix()
		}
		if err := tx.Model(&ChannelSpeedMonitorConfig{}).Where("id = ?", ChannelSpeedMonitorConfigID).Updates(map[string]any{
			"alert_revision": config.AlertRevision,
			"effective_at":   config.EffectiveAt,
			"enabled":        config.Enabled, "model_dimension": config.ModelDimension,
			"output_speed_red_yellow": config.OutputSpeedRedYellow, "output_speed_yellow_green": config.OutputSpeedYellowGreen,
			"output_speed_green_deep": config.OutputSpeedGreenDeep, "ttft_deep_green_seconds": config.TTFTDeepGreenSeconds,
			"ttft_green_yellow_seconds": config.TTFTGreenYellowSeconds, "ttft_yellow_red_seconds": config.TTFTYellowRedSeconds,
			"alert_output_speed_below": config.AlertOutputSpeedBelow, "alert_ttft_above_seconds": config.AlertTTFTAboveSeconds,
			"alert_window_minutes": config.AlertWindowMinutes, "alert_sustain_minutes": config.AlertSustainMinutes,
			"alert_minimum_samples": config.AlertMinimumSamples, "alert_cooldown_minutes": config.AlertCooldownMinutes,
			"scopes_json": config.ScopesJSON, "revision": config.Revision, "updated_at": config.UpdatedAt,
		}).Error; err != nil {
			return err
		}
		if changed {
			if err := tx.Where("1 = 1").Delete(&ChannelSpeedMonitorAlertState{}).Error; err != nil {
				return err
			}
		}
		saved = config
		return nil
	})
	return saved, err
}

func DeleteChannelSpeedMonitorAlertStatesForTaskTx(tx *gorm.DB, taskID int) error {
	if tx == nil || taskID <= 0 {
		return errors.New("invalid channel speed alert state task id")
	}
	if !tx.Migrator().HasTable(&ChannelSpeedMonitorAlertState{}) {
		return nil
	}
	return tx.Where("task_id = ?", taskID).Delete(&ChannelSpeedMonitorAlertState{}).Error
}

func DeleteChannelSpeedMonitorAlertStatesForTaskMetricTx(tx *gorm.DB, taskID int, metric string) error {
	if tx == nil || taskID <= 0 || (metric != ChannelSpeedMetricOutput && metric != ChannelSpeedMetricTTFT) {
		return errors.New("invalid channel speed alert metric state removal")
	}
	if !tx.Migrator().HasTable(&ChannelSpeedMonitorAlertState{}) {
		return nil
	}
	return tx.Where("task_id = ? AND metric = ?", taskID, metric).Delete(&ChannelSpeedMonitorAlertState{}).Error
}

type ChannelSpeedAlertEvaluation struct {
	MonitorRevision, TaskRevision int64
	TaskId                        int
	StateKey                      string
	Metric                        string
	GroupId                       int
	GroupCode                     string
	GroupName                     string
	ModelDimension                string
	ModelHash                     string
	ModelName                     string
	ChannelId                     int
	ChannelName                   string
	Stream                        bool
	ConfigRevision                int64
	WindowStartTs                 int64
	WindowEndTs                   int64
	ConditionStartTs              int64
	BucketSeconds                 int64
	Valid                         bool
	Exceeded                      bool
	Value                         float64
	EffectiveSamples              int64
	SustainSeconds                int64
	CooldownSeconds               int64
}

type ChannelSpeedAlertTransition struct {
	Duration  int64
	Triggered bool
	Recovered bool
	State     ChannelSpeedMonitorAlertState
}

func InvalidateSpeedTaskTx(tx *gorm.DB, id int) error {
	if tx.Migrator().HasTable(&NotificationTaskEvent{}) {
		if err := tx.Model(&NotificationTaskEvent{}).Where("task_id=?", id).UpdateColumn("effective_at", nowUnix()).Error; err != nil {
			return err
		}
	}
	if err := tx.Model(&NotificationTask{}).Where("id = ?", id).UpdateColumn("revision", gorm.Expr("revision + 1")).Error; err != nil {
		return err
	}
	if !tx.Migrator().HasTable(&ChannelSpeedMonitorAlertState{}) {
		return nil
	}
	if err := DeleteChannelSpeedMonitorAlertStatesForTaskTx(tx, id); err != nil {
		return err
	}
	return CancelNotificationTaskEventDeliveriesTx(tx, id, []string{NotificationEventTypeChannelSpeedLow, NotificationEventTypeChannelTTFTSlow, NotificationEventTypeChannelSpeedRecovered}, "monitor rule changed")
}

type ChannelSpeedObservation struct {
	ChannelSpeedAlertEvaluation
	EventType, EventKey string
	Payload             map[string]any
}

// One bounded batch per rule. Task edits (including target replacement) and
// config writes take the same sequence lock before invalidating observations.
func ApplySpeedObservations(ctx context.Context, batch []ChannelSpeedObservation, now int64) error {
	if len(batch) == 0 {
		return nil
	}
	first := batch[0]
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := LockNotificationSequenceTx(tx); err != nil {
			return err
		}
		var config ChannelSpeedMonitorConfig
		if err := tx.First(&config, ChannelSpeedMonitorConfigID).Error; err != nil {
			return err
		}
		if !config.Enabled || config.AlertRevision != first.MonitorRevision {
			return nil
		}
		var subscribed []string
		if err := tx.Table("notification_task_events AS e").Joins("JOIN notification_tasks AS t ON t.id=e.task_id JOIN notification_bots AS b ON b.id=t.bot_id").Where("t.id=? AND t.revision=? AND t.enabled=? AND b.enabled=?", first.TaskId, first.TaskRevision, true, true).Pluck("e.event_type", &subscribed).Error; err != nil {
			return err
		}
		allowed := map[string]bool{}
		for _, key := range subscribed {
			allowed[key] = true
		}
		if !allowed[first.EventType] {
			return nil
		}
		ids := make([]int, 0, len(batch))
		for _, o := range batch {
			ids = append(ids, o.GroupId)
		}
		var groups []Group
		if err := tx.Select("id", "name").Where("id IN ?", ids).Find(&groups).Error; err != nil {
			return err
		}
		names := map[int]string{}
		for _, g := range groups {
			names[g.Id] = g.Name
		}
		for _, o := range batch {
			if err := ctx.Err(); err != nil {
				return err
			}
			if o.TaskId != first.TaskId || o.TaskRevision != first.TaskRevision || o.MonitorRevision != first.MonitorRevision || o.EventType != first.EventType {
				return errors.New("mixed monitor batch")
			}
			name, exists := names[o.GroupId]
			if !exists {
				o.Valid = false
			}
			transition, err := applyChannelSpeedAlertEvaluationTx(tx, o.ChannelSpeedAlertEvaluation, now)
			if err != nil {
				return err
			}
			if !transition.Triggered && !transition.Recovered {
				continue
			}
			kind := o.EventType
			cycle := transition.State.Cycle
			if cycle == "" {
				continue
			}
			o.Payload["speed_cycle"] = cycle
			if transition.Recovered {
				if err := tx.Model(&NotificationDelivery{}).Where("speed_cycle=? AND status IN ?", cycle, []string{NotificationDeliveryPending, NotificationDeliveryRetrying, NotificationDeliveryClaimed}).Update("status", NotificationDeliveryCanceled).Error; err != nil {
					return err
				}
				eligible := transition.State.Confirmed
				var pending []int
				if err := tx.Model(&NotificationDelivery{}).Where("speed_cycle=? AND status=?", cycle, NotificationDeliverySending).Pluck("target_id", &pending).Error; err != nil {
					return err
				}
				for _, target := range pending {
					eligible += fmt.Sprintf(",%d,", target)
				}
				if eligible == "" {
					continue
				}
				o.Payload["speed_confirmed"] = eligible
				kind = NotificationEventTypeChannelSpeedRecovered
				if !allowed[kind] {
					continue
				}
			}
			if name == "" {
				name = o.GroupName
			}
			o.Payload["group"], o.Payload["group_name"] = name, name
			o.Payload["duration_seconds"] = transition.Duration
			o.Payload["monitor_revision"], o.Payload["task_revision"], o.Payload["monitor_group_id"] = o.MonitorRevision, o.TaskRevision, o.GroupId
			result, err := EnqueueNotificationEventTxForTaskWithResult(tx, o.TaskId, kind, o.EventKey, o.Payload)
			if err != nil {
				return err
			}
			if result.DeliveryCount == 0 {
				if transition.Recovered {
					continue
				}
				return errors.New("speed notification has no new delivery")
			}
		}
		return nil
	})
}

func validateSpeedDeliveryTx(tx *gorm.DB, w NotificationDeliveryWork) error {
	if w.Delivery.SpeedCycle == "" {
		return gorm.ErrRecordNotFound
	}
	var state ChannelSpeedMonitorAlertState
	if err := tx.Where("task_id=? AND cycle=?", w.Task.Id, w.Delivery.SpeedCycle).Take(&state).Error; err != nil {
		return err
	}
	if w.Event.EventType == NotificationEventTypeChannelSpeedRecovered {
		var pending int64
		if err := tx.Model(&NotificationDelivery{}).Where("speed_cycle=? AND target_id=? AND status=?", state.Cycle, w.Target.Id, NotificationDeliverySending).Count(&pending).Error; err != nil {
			return err
		}
		if pending > 0 {
			return ErrSpeedSendPending
		}
		if state.AlertActive || !speedConfirmed(state.Confirmed, w.Target.Id) {
			return gorm.ErrRecordNotFound
		}
	} else if !state.AlertActive {
		return gorm.ErrRecordNotFound
	}
	var p struct {
		Monitor *int64 `json:"monitor_revision"`
		Task    *int64 `json:"task_revision"`
		Group   int    `json:"monitor_group_id"`
	}
	if common.UnmarshalJsonStr(w.Event.Payload, &p) != nil || p.Monitor == nil || p.Task == nil || w.Event.TaskScopeId != w.Task.Id || w.Task.Revision != *p.Task {
		return gorm.ErrRecordNotFound
	}
	var count int64
	err := tx.Table("notification_tasks AS t").Joins("JOIN notification_targets AS r ON r.task_id=t.id JOIN notification_bots AS b ON b.id=t.bot_id JOIN notification_task_events AS e ON e.task_id=t.id").Where("t.id=? AND t.revision=? AND t.enabled=? AND b.id=? AND b.enabled=? AND r.id=? AND r.enabled=? AND r.chat_id=? AND e.event_type=?", w.Task.Id, *p.Task, true, w.Bot.Id, true, w.Target.Id, true, w.Target.ChatId, w.Event.EventType).Where("EXISTS (?)", tx.Model(&ChannelSpeedMonitorConfig{}).Select("id").Where("id=? AND enabled=? AND alert_revision=?", ChannelSpeedMonitorConfigID, true, *p.Monitor)).Where("EXISTS (?)", tx.Model(&Group{}).Select("id").Where("id=?", p.Group)).Count(&count).Error
	if err != nil {
		return err
	}
	if count != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

var ErrSpeedSendPending = errors.New("speed delivery awaiting result")

func speedConfirmed(ids string, target int) bool {
	return strings.Contains(ids, fmt.Sprintf(",%d,", target))
}

func applyChannelSpeedAlertEvaluationTx(tx *gorm.DB, evaluation ChannelSpeedAlertEvaluation, now int64) (ChannelSpeedAlertTransition, error) {
	transition := ChannelSpeedAlertTransition{}
	initial := ChannelSpeedMonitorAlertState{
		TaskId: evaluation.TaskId, StateKey: evaluation.StateKey, Metric: evaluation.Metric,
		GroupId: evaluation.GroupId, GroupCode: evaluation.GroupCode, GroupName: evaluation.GroupName,
		ModelDimension: evaluation.ModelDimension, ModelHash: evaluation.ModelHash, ModelName: evaluation.ModelName,
		ChannelId: evaluation.ChannelId, ChannelName: evaluation.ChannelName, Stream: evaluation.Stream,
		ConfigRevision: evaluation.ConfigRevision, UpdatedAt: now,
	}
	if err := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "task_id"}, {Name: "state_key"}}, DoNothing: true}).Create(&initial).Error; err != nil {
		return transition, err
	}
	var state ChannelSpeedMonitorAlertState
	if err := lockForUpdate(tx).Where("task_id = ? AND state_key = ?", evaluation.TaskId, evaluation.StateKey).Take(&state).Error; err != nil {
		return transition, err
	}
	if state.ConfigRevision != evaluation.ConfigRevision {
		state.ConfigRevision, state.LastWindowEndTs, state.ConditionStartTs = evaluation.ConfigRevision, evaluation.WindowEndTs, 0
		state.AlertActive, state.LastNotifiedAt = false, 0
		state.UpdatedAt = now
		if err := tx.Model(&ChannelSpeedMonitorAlertState{}).Where("id = ?", state.Id).Updates(map[string]any{
			"config_revision": state.ConfigRevision, "last_window_end_ts": state.LastWindowEndTs,
			"condition_start_ts": 0, "alert_active": false, "last_notified_at": 0,
			"updated_at": state.UpdatedAt,
		}).Error; err != nil {
			return transition, err
		}
		transition.State = state
		return transition, nil
	}
	if evaluation.WindowEndTs <= state.LastWindowEndTs {
		transition.State = state
		return transition, nil
	}
	previousEnd := state.LastWindowEndTs
	state.LastWindowEndTs = evaluation.WindowEndTs
	state.LastValue, state.EffectiveSamples = evaluation.Value, evaluation.EffectiveSamples
	if !evaluation.Valid {
		state.ConditionStartTs = 0
	} else if !evaluation.Exceeded {
		if state.ConditionStartTs > 0 {
			transition.Duration = evaluation.WindowEndTs - state.ConditionStartTs
		}
		state.ConditionStartTs = 0
		if state.AlertActive {
			state.AlertActive = false
			transition.Recovered = true
		}
	} else {
		if previousEnd > 0 && evaluation.WindowEndTs-previousEnd > evaluation.BucketSeconds {
			state.ConditionStartTs = 0
		}
		if state.ConditionStartTs == 0 {
			state.ConditionStartTs = evaluation.WindowEndTs
		}
		continuous := evaluation.WindowEndTs - state.ConditionStartTs
		if continuous >= evaluation.SustainSeconds && (state.LastNotifiedAt == 0 || now-state.LastNotifiedAt >= evaluation.CooldownSeconds) {
			transition.Duration = continuous
			if !state.AlertActive {
				if state.Cycle != "" {
					var n int64
					if err := tx.Model(&NotificationDelivery{}).Where("speed_cycle=? AND status=?", state.Cycle, NotificationDeliverySending).Count(&n).Error; err != nil {
						return transition, err
					}
					if n > 0 {
						return transition, nil
					}
				}
				state.Cycle = notificationEventDedupeKey(state.StateKey, fmt.Sprintf("%d:%d:%d:%d", evaluation.TaskId, evaluation.TaskRevision, evaluation.MonitorRevision, evaluation.WindowEndTs))
				state.Confirmed = ""
			}
			state.AlertActive = true
			state.LastNotifiedAt = now
			transition.Triggered = true
		}
	}
	state.UpdatedAt = now
	if err := tx.Model(&ChannelSpeedMonitorAlertState{}).Where("id = ?", state.Id).Updates(map[string]any{
		"cycle": state.Cycle, "confirmed": state.Confirmed,
		"config_revision": state.ConfigRevision, "last_window_end_ts": state.LastWindowEndTs,
		"condition_start_ts": state.ConditionStartTs, "alert_active": state.AlertActive,
		"last_notified_at": state.LastNotifiedAt, "last_value": state.LastValue,
		"effective_samples": state.EffectiveSamples, "updated_at": state.UpdatedAt,
	}).Error; err != nil {
		return transition, err
	}
	transition.State = state
	return transition, nil
}

func ListActiveChannelSpeedMonitorAlertStates(taskIDs []int) ([]ChannelSpeedMonitorAlertState, error) {
	if len(taskIDs) == 0 {
		return []ChannelSpeedMonitorAlertState{}, nil
	}
	var states []ChannelSpeedMonitorAlertState
	err := DB.Where("task_id IN ? AND (alert_active = ? OR condition_start_ts > 0)", taskIDs, true).
		Order("task_id ASC").Order("state_key ASC").Find(&states).Error
	return states, err
}

func GetGroupCodesByIds(groupIDs []int) (map[int][]string, error) {
	result := make(map[int][]string, len(groupIDs))
	if DB == nil || len(groupIDs) == 0 {
		return result, nil
	}
	var groups []Group
	if err := DB.Model(&Group{}).Select("id", "code").Where("id IN ?", groupIDs).Order("id ASC").Find(&groups).Error; err != nil {
		return nil, err
	}
	seen := make(map[int]map[string]struct{}, len(groups))
	for _, group := range groups {
		if isVirtualAutoCode(group.Code) {
			continue
		}
		result[group.Id] = append(result[group.Id], group.Code)
		seen[group.Id] = map[string]struct{}{group.Code: {}}
	}
	if DB.Migrator().HasTable(&GroupAlias{}) {
		var aliases []GroupAlias
		if err := DB.Model(&GroupAlias{}).Select("id", "alias", "group_id").Where("group_id IN ?", groupIDs).Order("id ASC").Find(&aliases).Error; err != nil {
			return nil, err
		}
		for _, alias := range aliases {
			code := strings.TrimSpace(alias.Alias)
			if code == "" || seen[alias.GroupId] == nil {
				continue
			}
			if _, exists := seen[alias.GroupId][code]; exists {
				continue
			}
			seen[alias.GroupId][code] = struct{}{}
			result[alias.GroupId] = append(result[alias.GroupId], code)
		}
	}
	return result, nil
}

func GetGroupIdsByCodes(codes []string) (map[string]int, error) {
	result := make(map[string]int, len(codes))
	if DB == nil || len(codes) == 0 {
		return result, nil
	}
	var groups []Group
	if err := DB.Model(&Group{}).Select("id", "code").Where("code IN ?", codes).Order("id ASC").Find(&groups).Error; err != nil {
		return nil, err
	}
	for _, group := range groups {
		if code := strings.TrimSpace(group.Code); code != "" {
			if _, exists := result[code]; !exists {
				result[code] = group.Id
			}
		}
	}
	if DB.Migrator().HasTable(&GroupAlias{}) {
		var aliases []GroupAlias
		if err := DB.Model(&GroupAlias{}).Select("alias", "group_id").Where("alias IN ?", codes).Order("id ASC").Find(&aliases).Error; err != nil {
			return nil, err
		}
		for _, alias := range aliases {
			code := strings.TrimSpace(alias.Alias)
			if code == "" {
				continue
			}
			if _, exists := result[code]; !exists {
				result[code] = alias.GroupId
			}
		}
	}
	return result, nil
}
