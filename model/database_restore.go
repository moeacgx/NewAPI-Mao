package model

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const SystemTaskTypeDatabaseRestore = "database_restore"

type DatabaseRestoreTaskState struct {
	Switching bool   `json:"switching,omitempty"`
	Version   string `json:"version,omitempty"`
	OldSchema string `json:"old_schema,omitempty"`
}

func ActiveDatabaseRestoreTask(ctx context.Context) (*SystemTask, DatabaseRestoreTaskState, error) {
	return databaseRestoreTaskWithStatus(ctx, true)
}

func LatestDatabaseRestoreTask(ctx context.Context) (*SystemTask, DatabaseRestoreTaskState, error) {
	return databaseRestoreTaskWithStatus(ctx, false)
}

func databaseRestoreTaskWithStatus(ctx context.Context, activeOnly bool) (*SystemTask, DatabaseRestoreTaskState, error) {
	var task SystemTask
	query := DB.WithContext(ctx).Where("type = ?", SystemTaskTypeDatabaseRestore)
	if activeOnly {
		query = query.Where("status IN ?", activeSystemTaskStatuses())
	}
	err := query.Order("id desc").First(&task).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, DatabaseRestoreTaskState{}, nil
		}
		return nil, DatabaseRestoreTaskState{}, err
	}
	state := DatabaseRestoreTaskState{}
	if task.State != "" {
		_ = common.UnmarshalJsonStr(task.State, &state)
	}
	return &task, state, nil
}

func SystemTaskLeaseActive(ctx context.Context, taskID string) (bool, error) {
	if strings.TrimSpace(taskID) == "" {
		return false, nil
	}
	var count int64
	err := DB.WithContext(ctx).Model(&SystemTaskLock{}).
		Where("task_id = ? AND locked_until >= ?", taskID, common.GetTimestamp()).
		Count(&count).Error
	return count > 0, err
}

// ReloadDatabaseRestoreCaches 在数据库还原完成后刷新进程内缓存；任一关键缓存
// 读取失败都保留旧缓存并返回错误，调用方应保持维护门禁后重试。
func ReloadDatabaseRestoreCaches() error {
	if err := ReloadChannelCache(); err != nil {
		return err
	}
	if err := ReloadOptionsFromDatabase(); err != nil {
		return fmt.Errorf("加载选项缓存失败: %w", err)
	}
	InvalidatePricingCache()
	ClearBatchUpdateStores()
	ClearProgressiveSkillContentCache()
	InvalidateExclusiveGroupSnapshot()
	if subscriptionPlanCache != nil {
		if err := subscriptionPlanCache.Purge(); err != nil {
			common.SysLog("数据库还原后清理套餐缓存失败: " + err.Error())
		}
	}
	if subscriptionPlanInfoCache != nil {
		if err := subscriptionPlanInfoCache.Purge(); err != nil {
			common.SysLog("数据库还原后清理套餐信息缓存失败: " + err.Error())
		}
	}
	CacheQuotaDataLock.Lock()
	CacheQuotaData = make(map[string]*QuotaData)
	CacheQuotaDataLock.Unlock()
	return nil
}
