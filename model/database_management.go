package model

import (
	"context"
	"errors"
	"os"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm/clause"
)

// 管理员保存时递增版本。后台任务只更新自己的状态字段。
type DatabaseManagement struct {
	ID              int    `json:"-" gorm:"primaryKey"`
	Revision        int64  `json:"revision"`
	Endpoint        string `json:"endpoint" gorm:"size:255"`
	Bucket          string `json:"bucket" gorm:"size:100"`
	Prefix          string `json:"prefix" gorm:"size:512"`
	AccessCipher    string `json:"-" gorm:"type:text"`
	SecretCipher    string `json:"-" gorm:"type:text"`
	SiteID          string `json:"-" gorm:"size:64"`
	Enabled         bool   `json:"enabled"`
	IntervalMinutes int    `json:"interval_minutes"`
	UsageHours      int    `json:"usage_hours"`
	DailyHour       int    `json:"daily_hour"`
	RetentionDays   int    `json:"retention_days"`
	CleanupEnabled  bool   `json:"cleanup_enabled"`
	LogDays         int    `json:"log_days"`
	TaskDays        int    `json:"task_days"`
	SummaryDays     int    `json:"summary_days"`
	IPDays          int    `json:"ip_days"`
	PreviewRevision int64  `json:"-"`
	PreviewAt       int64  `json:"-"`
	VerifiedVersion string `json:"-" gorm:"size:80"`
	LastSuccess     int64  `json:"-"`
	LastAttempt     int64  `json:"-"`
	LastCleanup     int64  `json:"-"`
	LastDeleted     int64  `json:"-"`
	LastCompact     int64  `json:"-"`
	LastCompacted   int64  `json:"-"`
	Failures        int    `json:"-"`
	BackupError     string `json:"-" gorm:"type:text"`
	CleanupError    string `json:"-" gorm:"type:text"`
	CompactError    string `json:"-" gorm:"type:text"`
	CompactPending  string `json:"-" gorm:"type:text"`
	IncidentID      string `json:"-" gorm:"size:64"`
	AlertSent       bool   `json:"-"`
}

func (DatabaseManagement) TableName() string { return "database_management" }

func CheckDatabaseRetentionTTL() error {
	if !common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		return nil
	}
	active, err := clickHouseLogTableHasTTL()
	if err != nil || active || clickHouseLogTTLDays() > 0 {
		return errors.New("请先确认 ClickHouse 日志表已关闭全表 TTL，并将 LOG_SQL_CLICKHOUSE_TTL_DAYS 设为 0")
	}
	return nil
}

func DatabaseCleanupEnabled() (bool, error) {
	var enabled bool
	err := DB.Model(&DatabaseManagement{}).Select("cleanup_enabled").Where("id = ?", 1).Scan(&enabled).Error
	// 兼容仅初始化旧日志表的 SQLite 库。连接或权限错误时禁止继续按旧规则删除。
	if err != nil && common.UsingMainDatabase(common.DatabaseTypeSQLite) && strings.Contains(err.Error(), "no such table: database_management") {
		return false, nil
	}
	return enabled, err
}

func CheckDatabaseTaskOwner(ctx context.Context, revision int64, taskID, runnerID string) error {
	var count int64
	err := DB.WithContext(ctx).Model(&SystemTaskLock{}).
		Where("task_id = ? AND locked_by = ? AND locked_until >= ?", taskID, runnerID, common.GetTimestamp()).
		Where("EXISTS (SELECT 1 FROM database_management WHERE id = 1 AND revision = ?)", revision).
		Count(&count).Error
	if err != nil || count != 1 {
		return errors.New("数据库任务租约已失效或配置已修改")
	}
	return nil
}

func LoadDatabaseManagement(ctx context.Context) (DatabaseManagement, error) {
	var config DatabaseManagement
	result := DB.WithContext(ctx).Where("id = ?", 1).Limit(1).Find(&config)
	if result.Error != nil || result.RowsAffected != 0 {
		return config, result.Error
	}
	prefix := strings.TrimSpace(os.Getenv("BACKUP_R2_PREFIX"))
	if prefix == "" {
		prefix = "newapi"
	}
	return DatabaseManagement{
		ID: 1, Endpoint: strings.TrimRight(strings.TrimSpace(os.Getenv("BACKUP_R2_ENDPOINT")), "/"),
		Bucket: strings.TrimSpace(os.Getenv("BACKUP_R2_BUCKET")), Prefix: prefix,
		IntervalMinutes: 2, UsageHours: 1, DailyHour: 3, RetentionDays: 7,
		LogDays: 7, TaskDays: 7, SummaryDays: 90, IPDays: 90,
	}, nil
}

// 只在首次保存、手动运行或预览时建立站点身份。
func EnsureDatabaseManagement(ctx context.Context) (DatabaseManagement, error) {
	config, err := LoadDatabaseManagement(ctx)
	if err != nil || config.SiteID != "" {
		return config, err
	}
	config.SiteID = common.GetUUID()
	err = DB.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(&config).Error
	if err != nil {
		return DatabaseManagement{}, err
	}
	return LoadDatabaseManagement(ctx)
}

func UpdateDatabaseManagement(ctx context.Context, revision int64, values map[string]any) error {
	result := DB.WithContext(ctx).Model(&DatabaseManagement{}).Where("id = 1 AND revision = ?", revision).Updates(values)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		// MySQL 对重复写入同一值可能返回零。
		var current DatabaseManagement
		if err := DB.WithContext(ctx).Select("revision").First(&current, 1).Error; err != nil || current.Revision != revision {
			return errors.New("数据库管理配置已更新，请刷新页面重试")
		}
	}
	return nil
}

// UpdateDatabaseManagementForTask atomically requires the caller's live task lease.
func UpdateDatabaseManagementForTask(ctx context.Context, revision int64, taskID, runnerID string, values map[string]any) error {
	now := common.GetTimestamp()
	result := DB.WithContext(ctx).Model(&DatabaseManagement{}).
		Where("id = 1 AND revision = ?", revision).
		Where("EXISTS (SELECT 1 FROM system_task_locks WHERE system_task_locks.task_id = ? AND system_task_locks.locked_by = ? AND system_task_locks.locked_until >= ?)", taskID, runnerID, now).
		Updates(values)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		if err := CheckSystemTaskLeaseOwner(ctx, taskID, runnerID); err != nil {
			return err
		}
		var current DatabaseManagement
		if err := DB.WithContext(ctx).Select("revision").First(&current, 1).Error; err != nil || current.Revision != revision {
			return errors.New("数据库管理配置已更新，请刷新页面重试")
		}
	}
	return nil
}

func UpdateDatabaseManagementCompactPending(ctx context.Context, expected, next string) (bool, error) {
	if expected == next {
		return true, nil
	}
	result := DB.WithContext(ctx).Model(&DatabaseManagement{}).
		Where("id = 1 AND COALESCE(compact_pending, '') = ?", expected).
		Update("compact_pending", next)
	if result.Error != nil {
		return false, result.Error
	}
	return result.RowsAffected > 0, nil
}
