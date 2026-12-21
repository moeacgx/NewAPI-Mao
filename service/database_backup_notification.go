package service

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/model"
)

// NotifyDatabaseBackup 将备份告警或恢复通知入队。调用方传入已脱敏的原因，同一轮故障复用同一个 ID。
func NotifyDatabaseBackup(issue bool, lastSuccess int64, failures int, reason string, incidentID string) error {
	incidentID = strings.TrimSpace(incidentID)
	if incidentID == "" {
		return errors.New("数据库备份通知缺少故障 ID")
	}

	eventType := model.NotificationEventTypeDatabaseBackupRecovered
	reason = strings.TrimSpace(strings.ReplaceAll(reason, "\x00", "�"))
	if issue {
		eventType = model.NotificationEventTypeDatabaseBackupFailed
		if reason == "" {
			reason = "未提供失败原因"
		}
	}
	if runes := []rune(reason); len(runes) > model.NotificationDatabaseBackupReasonMaxRunes {
		reason = string(runes[:model.NotificationDatabaseBackupReasonMaxRunes-1]) + "…"
	}
	lastSuccessTime := "暂无成功记录"
	if lastSuccess > 0 {
		lastSuccessTime = time.Unix(lastSuccess, 0).Format("2006-01-02 15:04:05 -07:00")
	}

	// 队列用事件类型和事件键联合去重。摘要固定键长，告警和恢复可以各入队一次。
	eventKey := fmt.Sprintf("database_backup:%x", sha256.Sum256([]byte(incidentID)))
	return model.EnqueueNotificationEvent(eventType, eventKey, map[string]any{
		"last_success":      max(lastSuccess, 0),
		"last_success_time": lastSuccessTime,
		"failures":          max(failures, 0),
		"reason":            reason,
		"create_time":       time.Now().Unix(),
	})
}
