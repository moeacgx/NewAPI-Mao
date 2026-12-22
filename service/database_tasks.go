package service

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

const (
	databaseBackupTask      = "database_backup"
	databaseCleanupTask     = "database_cleanup"
	databaseCleanupInterval = int64(time.Hour / time.Second)
)

var backupVersionPattern = regexp.MustCompile("^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{32}$")

// 同节点创建数据库任务时串行化检查与入队，active key 继续负责跨节点互斥。
var databaseTaskEnqueueMu sync.Mutex

type databaseTaskHandler struct{ kind string }
type databaseTaskInput struct {
	Manual    bool     `json:"manual"`
	Revision  int64    `json:"revision"`
	PreviewAt int64    `json:"preview_at,omitempty"`
	Version   string   `json:"version,omitempty"`
	Tables    []string `json:"tables,omitempty"`
}

type databaseCleanupResult struct {
	Deleted int64            `json:"deleted"`
	Tables  map[string]int64 `json:"tables,omitempty"`
}

func RegisterDatabaseManagementTasks() {
	RegisterSystemTaskHandler(databaseTaskHandler{kind: databaseBackupTask})
	RegisterSystemTaskHandler(databaseTaskHandler{kind: databaseCleanupTask})
	RegisterSystemTaskHandler(databaseTaskHandler{kind: databaseCompactTask})
	RegisterSystemTaskHandler(databaseTaskHandler{kind: databaseRestoreTask})
}

func (h databaseTaskHandler) Type() string { return h.kind }

func (h databaseTaskHandler) ActiveKey() string {
	if h.kind == databaseCleanupTask || h.kind == databaseCompactTask {
		return databaseMaintenanceActiveKey
	}
	if h.kind == databaseRestoreTask {
		return databaseBackupTask
	}
	return h.kind
}

func activeDatabaseMaintenanceTask(ctx context.Context) (*model.SystemTask, error) {
	active, err := model.GetActiveSystemTaskByActiveKey(databaseMaintenanceActiveKey)
	if err != nil || active != nil {
		return active, err
	}
	for _, kind := range []string{databaseCleanupTask, databaseCompactTask} {
		active, err = model.GetActiveSystemTask(kind)
		if err != nil || active != nil {
			return active, err
		}
	}
	active, err = model.GetActiveSystemTask(databaseRestoreTask)
	if err != nil || active != nil {
		return active, err
	}
	return nil, nil
}

// 按快照开始时间调度，避免耗时和调度间隔相加。过期任务由系统任务租约回收。
func (h databaseTaskHandler) Interval() time.Duration { return 0 }
func (h databaseTaskHandler) NewPayload() any         { return databaseTaskInput{} }
func (h databaseTaskHandler) Enabled() bool {
	if h.kind == databaseRestoreTask {
		return false
	}
	c, err := model.LoadDatabaseManagement(context.Background())
	if err != nil {
		return false
	}
	if h.kind == databaseCompactTask {
		if databaseCompactSupported() {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			schedulePendingDatabaseCompact(ctx, c)
		}
		return false
	}
	now := time.Now().Unix()
	if h.kind == databaseCleanupTask {
		if !c.CleanupEnabled || now-c.LastCleanup < databaseCleanupInterval {
			return false
		}
		active, err := activeDatabaseMaintenanceTask(context.Background())
		return err == nil && active == nil
	}
	if h.kind == databaseBackupTask {
		restore, err := model.GetActiveSystemTask(databaseRestoreTask)
		if err != nil || restore != nil {
			return false
		}
	}
	if !c.Enabled {
		return false
	}
	checkDatabaseAlert(c, now)
	return now-c.LastAttempt >= int64(c.IntervalMinutes)*60
}

// 独立于上传是否返回，在调度心跳中检查最后成功的数据时间。多节点使用同一事件键。
func checkDatabaseAlert(c model.DatabaseManagement, now int64) {
	late := c.LastSuccess == 0 || now-c.LastSuccess > 300
	issue := c.Failures >= 2 || late
	if !issue && (c.IncidentID == "" || c.Failures > 0) {
		return
	}
	if issue && c.AlertSent {
		return
	}
	incident := c.IncidentID
	if incident == "" {
		incident = fmt.Sprintf("%s-%d", c.SiteID, c.LastSuccess)
		if err := model.UpdateDatabaseManagement(context.Background(), c.Revision, map[string]any{"incident_id": incident}); err != nil {
			return
		}
	}
	reason := c.BackupError
	if late {
		reason = "核心数据的最近成功快照已落后超过 5 分钟"
	}
	if !issue {
		reason = "备份已恢复"
	}
	if err := NotifyDatabaseBackup(issue, c.LastSuccess, c.Failures, reason, incident); err != nil {
		common.SysError("数据库备份状态通知入队失败")
		return
	}
	if !issue {
		incident = ""
	}
	if err := model.UpdateDatabaseManagement(context.Background(), c.Revision, map[string]any{"incident_id": incident, "alert_sent": issue}); err != nil {
		common.SysError("记录数据库备份通知状态失败")
	}
}

func StartDatabaseTask(ctx context.Context, action, version string, revision, previewAt int64) (*model.SystemTask, error) {
	databaseTaskEnqueueMu.Lock()
	defer databaseTaskEnqueueMu.Unlock()
	c, err := model.EnsureDatabaseManagement(ctx)
	if err != nil {
		return nil, err
	}
	kind := databaseBackupTask
	switch action {
	case "cleanup":
		if revision != c.Revision {
			return nil, errors.New("清理策略已变更，请重新预览")
		}
		if err = checkDatabasePreview(c, previewAt); err != nil {
			return nil, err
		}
		active, err := activeDatabaseMaintenanceTask(ctx)
		if err != nil {
			return nil, err
		}
		if active != nil {
			if active.Type == databaseRestoreTask {
				return nil, errors.New("数据库正在还原，请稍后再清理")
			}
			if active.Type == databaseCompactTask {
				return nil, errors.New("在线压缩正在进行，请稍后再清理")
			}
			return nil, errors.New("清理任务正在进行，请稍后重试")
		}
		kind = databaseCleanupTask
	case "compact":
		if !databaseCompactSupported() {
			return nil, errors.New("在线压缩目前仅支持 PostgreSQL 数据库")
		}
		active, err := activeDatabaseMaintenanceTask(ctx)
		if err != nil {
			return nil, err
		}
		if active != nil {
			if active.Type == databaseRestoreTask {
				return nil, errors.New("数据库正在还原，请稍后再在线压缩")
			}
			if active.Type == databaseCleanupTask {
				return nil, errors.New("清理任务正在进行，请稍后再在线压缩")
			}
			return nil, errors.New("在线压缩任务正在执行，请稍后重试")
		}
		kind = databaseCompactTask
	case "restore":
		if !databaseRestoreSupported() {
			return nil, errors.New("在线还原目前仅支持主库与日志库共用同一 PostgreSQL 数据库")
		}
		if !backupVersionPattern.MatchString(version) {
			return nil, errors.New("恢复点编号无效")
		}
		if _, err = databaseTarget(c); err != nil {
			return nil, err
		}
		if _, _, err = databaseCredentials(c); err != nil {
			return nil, err
		}
		active, err := activeDatabaseMaintenanceTask(ctx)
		if err != nil {
			return nil, err
		}
		if active != nil {
			if active.Type == databaseRestoreTask {
				return nil, errors.New("数据库还原任务正在执行，请稍后重试")
			}
			return nil, errors.New("数据库维护任务正在进行，请稍后重试")
		}
		backupActive, err := model.GetActiveSystemTaskByActiveKey(databaseBackupTask)
		if err != nil {
			return nil, err
		}
		if backupActive != nil {
			if backupActive.Type == databaseRestoreTask {
				return nil, errors.New("数据库还原任务正在执行，请稍后重试")
			}
			return nil, errors.New("备份或校验任务正在进行，请稍后重试")
		}
		kind = databaseRestoreTask
	case "verify":
		restore, err := model.GetActiveSystemTask(databaseRestoreTask)
		if err != nil {
			return nil, err
		}
		if restore != nil {
			return nil, errors.New("数据库正在还原，请稍后重试")
		}
		if !backupVersionPattern.MatchString(version) {
			return nil, errors.New("恢复点编号无效")
		}
	case "backup":
		restore, err := model.GetActiveSystemTask(databaseRestoreTask)
		if err != nil {
			return nil, err
		}
		if restore != nil {
			return nil, errors.New("数据库正在还原，请稍后重试")
		}
		if _, err = databaseTarget(c); err != nil {
			return nil, err
		}
		if _, _, err = databaseCredentials(c); err != nil {
			return nil, err
		}
	default:
		return nil, errors.New("不支持的数据库操作")
	}
	activeKey := kind
	if kind == databaseCleanupTask || kind == databaseCompactTask {
		activeKey = databaseMaintenanceActiveKey
	} else if kind == databaseRestoreTask {
		activeKey = databaseBackupTask
	}
	task, created, err := EnqueueSystemTaskWithActiveKey(kind, activeKey, databaseTaskInput{Manual: true, Revision: c.Revision, Version: version, PreviewAt: previewAt})
	if err == nil && !created {
		if kind == databaseCleanupTask || kind == databaseCompactTask {
			return nil, errors.New("数据库维护任务正在执行，请稍后重试")
		}
		return nil, errors.New("同类任务正在执行，请稍后重试")
	}
	return task, err
}

func (h databaseTaskHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	status, message := model.SystemTaskStatusSucceeded, ""
	result, execErr := h.execute(ctx, task, runnerID)
	if execErr != nil {
		status, message = model.SystemTaskStatusFailed, execErr.Error()
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, status, result, message); err != nil {
		common.SysError("数据库维护任务状态保存失败")
		return
	}
	scheduleCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if h.kind == databaseCleanupTask || (h.kind == databaseCompactTask && execErr == nil) {
		resumePendingDatabaseCompact(scheduleCtx)
	}
}

func (h databaseTaskHandler) execute(ctx context.Context, task *model.SystemTask, runnerID string) (any, error) {
	var input databaseTaskInput
	if err := task.DecodePayload(&input); err != nil {
		return nil, errors.New("无法读取数据库任务参数")
	}
	c, err := model.LoadDatabaseManagement(ctx)
	if err != nil {
		return nil, errors.New("无法加载数据库管理配置")
	}
	if h.kind == databaseCompactTask {
		return executeDatabaseCompact(ctx, task, runnerID, input.Tables, input.Manual)
	}
	if h.kind == databaseRestoreTask {
		if !backupVersionPattern.MatchString(input.Version) {
			return nil, errors.New("恢复点编号无效")
		}
		return executeDatabaseRestore(ctx, task, runnerID, input.Version)
	}
	if input.Manual && input.Revision != c.Revision {
		return nil, errors.New("数据库配置已改变，请重新提交")
	}
	lease := func() error { return model.CheckDatabaseTaskOwner(ctx, c.Revision, task.TaskID, runnerID) }
	if h.kind == databaseCleanupTask {
		if !input.Manual && !c.CleanupEnabled {
			return nil, nil
		}
		return executeDatabaseCleanup(ctx, c, input, lease)
	}
	if !input.Manual && !c.Enabled {
		return nil, nil
	}
	if input.Version != "" {
		return verifyDatabaseBackup(ctx, c, input.Version, lease)
	}
	if err = model.UpdateDatabaseManagement(ctx, c.Revision, map[string]any{"last_attempt": time.Now().Unix()}); err != nil {
		return nil, err
	}
	var result DatabaseBackupVersion
	store, err := openBackupStore(c)
	if err == nil {
		defer store.close()
		result, err = runDatabaseBackup(ctx, c, store, input.Manual, lease)
	}
	if ownerErr := lease(); ownerErr != nil {
		return nil, ownerErr
	}
	changes := map[string]any{"failures": 0, "backup_error": ""}
	if result.CreatedAt > 0 {
		changes["last_success"] = result.CreatedAt
		if !c.Enabled {
			changes["verified_version"] = ""
		}
	}
	if err != nil {
		changes["failures"] = c.Failures + 1
		changes["backup_error"] = err.Error()
	}
	if saveErr := model.UpdateDatabaseManagement(ctx, c.Revision, changes); saveErr != nil {
		return result, saveErr
	}
	return result, err
}

func verifyDatabaseBackup(ctx context.Context, c model.DatabaseManagement, version string, lease func() error) (any, error) {
	store, err := openBackupStore(c)
	if err != nil {
		return nil, err
	}
	defer store.close()
	catalog, err := store.catalog(ctx, c.SiteID)
	if err != nil {
		return nil, err
	}
	_, verifyErr := catalog.verifyVersion(ctx, store, version, "")
	if err = lease(); err != nil {
		return nil, err
	}
	if verifyErr != nil {
		if c.VerifiedVersion == version {
			if err := model.UpdateDatabaseManagement(ctx, c.Revision, map[string]any{"verified_version": ""}); err != nil {
				return nil, err
			}
		}
		return nil, verifyErr
	}
	if err = model.UpdateDatabaseManagement(ctx, c.Revision, map[string]any{"verified_version": version}); err != nil {
		return nil, err
	}
	return map[string]string{"version": version}, nil
}

func executeDatabaseCleanup(ctx context.Context, c model.DatabaseManagement, input databaseTaskInput, lease func() error) (any, error) {
	var err error
	asOf := time.Now().Unix()
	if input.Manual {
		asOf = input.PreviewAt
		if err := checkDatabasePreview(c, asOf); err != nil {
			return nil, err
		}
	} else {
		err = model.CheckDatabaseRetentionTTL()
	}
	var count int64
	var deletedTables map[string]int64
	if err == nil {
		runCtx, cancel := context.WithTimeout(ctx, 55*time.Minute)
		defer cancel()
		count, deletedTables, err = runDatabaseCleanup(runCtx, databasePolicy(c), asOf, lease)
		if err != nil {
			err = fmt.Errorf("清理中断，已处理 %d 条，请检查数据库并重新预览", count)
		}
	}
	if err == nil && count > 0 {
		if persistErr := persistDeletedCompactTables(ctx, deletedTables); persistErr != nil {
			err = fmt.Errorf("清理完成但记录待压缩表失败: %w", persistErr)
		}
	}
	message := ""
	if err != nil {
		message = err.Error()
	}
	updates := map[string]any{"last_cleanup": time.Now().Unix(), "last_deleted": count, "cleanup_error": message, "preview_at": 0}
	if saveErr := model.UpdateDatabaseManagement(ctx, c.Revision, updates); saveErr != nil {
		return nil, saveErr
	}
	return databaseCleanupResult{Deleted: count, Tables: deletedTables}, err
}

func DatabaseManagementStatus(ctx context.Context) (map[string]any, error) {
	c, err := model.LoadDatabaseManagement(ctx)
	if err != nil {
		return nil, err
	}
	active, err := model.GetActiveSystemTask(databaseBackupTask)
	if err != nil {
		return nil, err
	}
	cleanup, err := model.GetActiveSystemTask(databaseCleanupTask)
	if err != nil {
		return nil, err
	}
	compact, err := model.GetActiveSystemTask(databaseCompactTask)
	if err != nil {
		return nil, err
	}
	restore, err := model.GetActiveSystemTask(databaseRestoreTask)
	if err != nil {
		return nil, err
	}
	// 到期仅表示等待主节点调度，只有任务被认领后才显示为执行中。
	var cleanupStatus string
	var nextCleanupAt int64
	if cleanup != nil {
		cleanupStatus = string(cleanup.Status)
	} else if c.CleanupEnabled {
		if due := c.LastCleanup + databaseCleanupInterval; due > time.Now().Unix() {
			nextCleanupAt = due
		} else {
			cleanupStatus = "waiting"
		}
	}
	compactStatus := ""
	if compact != nil {
		compactStatus = string(compact.Status)
	}
	restoreStatus := ""
	restoreTaskID := ""
	if restore != nil {
		restoreStatus = string(restore.Status)
		restoreTaskID = restore.TaskID
	}
	return map[string]any{
		"cleanup_status": cleanupStatus, "next_cleanup_at": nextCleanupAt,
		"compact_status": compactStatus, "compact_supported": databaseCompactSupported(),
		"restore_status": restoreStatus, "restore_task_id": restoreTaskID, "restore_supported": databaseRestoreSupported(),
		"last_compact": c.LastCompact, "last_compacted": c.LastCompacted, "compact_error": c.CompactError,
		"last_success": c.LastSuccess, "last_attempt": c.LastAttempt, "last_cleanup": c.LastCleanup, "last_deleted": c.LastDeleted,
		"error": c.BackupError, "cleanup_error": c.CleanupError, "running": active != nil, "failures": c.Failures, "verified_version": c.VerifiedVersion,
	}, nil
}
