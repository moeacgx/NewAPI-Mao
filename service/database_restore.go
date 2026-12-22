package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"gorm.io/gorm"
)

const (
	databaseRestoreTask       = model.SystemTaskTypeDatabaseRestore
	databaseRestoreSwitchLock = "30s"
	databaseRestoreTimeout    = 2 * time.Hour
)

var (
	databaseRestoreGateDelay = 5 * time.Second
	databaseRestoreRetryWait = time.Second
)

type databaseRestoreState struct {
	Switching bool   `json:"switching,omitempty"`
	Version   string `json:"version,omitempty"`
	OldSchema string `json:"old_schema,omitempty"`
}

type databaseRestoreResult struct {
	Version   string `json:"version"`
	Tables    int    `json:"tables"`
	OldSchema string `json:"old_schema,omitempty"`
	Duration  int64  `json:"duration_ms"`
}

func databaseRestoreSupported() bool {
	return common.MainDatabaseType() == common.DatabaseTypePostgreSQL &&
		common.LogDatabaseType() == common.DatabaseTypePostgreSQL &&
		model.DB != nil && model.LOG_DB != nil && model.DB == model.LOG_DB
}

// StartDatabaseRestoreWatcher 让每个应用节点都能在还原切换时暂停普通请求，
// 并在切换完成后清理 Redis、刷新本进程缓存，成功后才解除门禁。
func StartDatabaseRestoreWatcher() {
	if !databaseRestoreSupported() {
		return
	}
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		gated := false
		finalizedTaskID := ""
		initCtx, initCancel := context.WithTimeout(context.Background(), 2*time.Second)
		if task, state, err := model.LatestDatabaseRestoreTask(initCtx); err == nil && task != nil &&
			task.Status != model.SystemTaskStatusPending && task.Status != model.SystemTaskStatusRunning && !state.Switching {
			// 启动时加载的缓存已经来自当前库，避免每次重启重复清理同一任务。
			finalizedTaskID = task.TaskID
		}
		initCancel()
		for range ticker.C {
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			task, state, err := model.LatestDatabaseRestoreTask(ctx)
			if err != nil {
				cancel()
				continue
			}
			if task == nil {
				cancel()
				if gated {
					common.SetDatabaseRestoreMaintenance(false)
					gated = false
				}
				continue
			}
			active := task.Status == model.SystemTaskStatusPending || task.Status == model.SystemTaskStatusRunning
			leaseActive := true
			if active && state.Switching {
				leaseActive, err = model.SystemTaskLeaseActive(ctx, task.TaskID)
				if err != nil {
					cancel()
					continue
				}
			}
			cancel()
			if active && state.Switching && leaseActive {
				if finalizedTaskID == task.TaskID {
					finalizedTaskID = ""
				}
				common.SetDatabaseRestoreMaintenance(true)
				model.ClearBatchUpdateStores()
				gated = true
				continue
			}
			if task.TaskID == finalizedTaskID {
				if gated && !active {
					common.SetDatabaseRestoreMaintenance(false)
					gated = false
				}
				continue
			}
			needsFinalize := state.OldSchema != "" || gated || (active && state.Switching && !leaseActive)
			if needsFinalize {
				common.SetDatabaseRestoreMaintenance(true)
				model.ClearBatchUpdateStores()
				finalizeCtx, finalizeCancel := context.WithTimeout(context.Background(), 30*time.Second)
				finalizeErr := finalizeDatabaseRestoreNode(finalizeCtx)
				finalizeCancel()
				if finalizeErr != nil {
					common.SysError("数据库还原后清理缓存失败，保持维护门禁并重试: " + finalizeErr.Error())
					gated = true
					continue
				}
				common.SetDatabaseRestoreMaintenance(false)
				gated = false
				finalizedTaskID = task.TaskID
				continue
			}
			if !active {
				if gated {
					common.SetDatabaseRestoreMaintenance(false)
					gated = false
				}
				finalizedTaskID = task.TaskID
			}
		}
	}()
}

func finalizeDatabaseRestoreNode(ctx context.Context) error {
	if err := flushDatabaseRestoreCaches(ctx); err != nil {
		return fmt.Errorf("清理 Redis 缓存失败: %w", err)
	}
	if err := refreshCachesAfterDatabaseRestore(); err != nil {
		return err
	}
	return nil
}

func refreshCachesAfterDatabaseRestore() (err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("数据库还原后刷新缓存异常: %v", recovered)
		}
	}()
	if err := model.ReloadDatabaseRestoreCaches(); err != nil {
		return err
	}
	ClearChannelAffinityCacheAll()
	if channelAffinityUsageCacheStatsCache != nil {
		if purgeErr := channelAffinityUsageCacheStatsCache.Purge(); purgeErr != nil {
			common.SysLog("数据库还原后清理渠道粘性统计缓存失败: " + purgeErr.Error())
		}
	}
	channelAffinityRegexCache.Range(func(key, _ any) bool {
		channelAffinityRegexCache.Delete(key)
		return true
	})
	if err := authz.ReloadPolicy(); err != nil {
		return fmt.Errorf("刷新授权策略失败: %w", err)
	}
	return nil
}

func waitDatabaseRestoreGate(ctx context.Context) error {
	timer := time.NewTimer(databaseRestoreGateDelay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func removeRestoreSchema(ctx context.Context, schema string) {
	if strings.TrimSpace(schema) == "" {
		return
	}
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
	defer cancel()
	model.DB.WithContext(cleanup).Exec("DROP SCHEMA IF EXISTS " + quotePgIdentifier(schema) + " CASCADE")
}

func cleanupOldRestoreSchemas(ctx context.Context, keepOld string) {
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	var schemas []string
	err := model.DB.WithContext(cleanup).Raw(
		`SELECT nspname FROM pg_namespace
		 WHERE (LEFT(nspname, 11) = 'newapi_old_' AND nspname <> ?) OR LEFT(nspname, 15) = 'newapi_restore_'`,
		keepOld,
	).Scan(&schemas).Error
	if err != nil {
		common.SysError("检查旧数据库还原 Schema 失败: " + err.Error())
		return
	}
	for _, schema := range schemas {
		if err := model.DB.WithContext(cleanup).Exec("DROP SCHEMA IF EXISTS " + quotePgIdentifier(schema) + " CASCADE").Error; err != nil {
			common.SysError("清理旧数据库还原 Schema 失败: " + err.Error())
		}
	}
}

func cleanupStaleRestoreSchemas(ctx context.Context) {
	var schemas []string
	if err := model.DB.WithContext(ctx).Raw(
		`SELECT nspname FROM pg_namespace WHERE LEFT(nspname, 15) = 'newapi_restore_'`,
	).Scan(&schemas).Error; err != nil {
		return
	}
	for _, schema := range schemas {
		removeRestoreSchema(ctx, schema)
	}
}

func restoreSchemaName(prefix string) string {
	return fmt.Sprintf("newapi_%s_%d_%s", prefix, time.Now().Unix(), strings.ToLower(common.GetRandomString(8)))
}

func switchPostgresRestoreSchema(ctx context.Context, tempSchema, oldSchema, targetSchema string) (int, error) {
	var tables []string
	if err := model.DB.WithContext(ctx).Raw(
		`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		 WHERE n.nspname = ? AND c.relkind IN ('r','p') ORDER BY c.relname`, tempSchema,
	).Scan(&tables).Error; err != nil {
		return 0, fmt.Errorf("读取临时还原表失败: %w", err)
	}
	if len(tables) == 0 {
		return 0, errors.New("临时还原 Schema 中没有可切换的表")
	}
	err := model.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("CREATE SCHEMA " + quotePgIdentifier(oldSchema)).Error; err != nil {
			return fmt.Errorf("创建旧表备份 Schema 失败: %w", err)
		}
		var externalFK int64
		if err := tx.Raw(
			`SELECT COUNT(*) FROM pg_constraint con
			 JOIN pg_class ref ON ref.oid = con.confrelid JOIN pg_namespace rn ON rn.oid = ref.relnamespace
			 JOIN pg_class src ON src.oid = con.conrelid JOIN pg_namespace sn ON sn.oid = src.relnamespace
			 WHERE con.contype = 'f' AND rn.nspname = ? AND ref.relname IN ?
			   AND NOT (sn.nspname = ? AND src.relname IN ?)`,
			targetSchema, tables, targetSchema, tables,
		).Scan(&externalFK).Error; err != nil {
			return fmt.Errorf("检查外部外键引用失败: %w", err)
		}
		if externalFK > 0 {
			return errors.New("存在未纳入还原的外部外键引用，已停止切换")
		}
		if err := tx.Exec("SET LOCAL lock_timeout = '" + databaseRestoreSwitchLock + "'").Error; err != nil {
			return err
		}
		var existing []string
		if err := tx.Raw(
			`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = ? AND c.relkind IN ('r','p') AND c.relname IN ?`, targetSchema, tables,
		).Scan(&existing).Error; err != nil {
			return fmt.Errorf("检查旧表失败: %w", err)
		}
		if len(existing) > 0 {
			names := make([]string, 0, len(existing))
			for _, name := range existing {
				names = append(names, quotePgIdentifier(targetSchema)+"."+quotePgIdentifier(name))
			}
			if err := tx.Exec("LOCK TABLE " + strings.Join(names, ",") + " IN ACCESS EXCLUSIVE MODE").Error; err != nil {
				return fmt.Errorf("等待当前写入停止失败: %w", err)
			}
			for _, name := range existing {
				if err := tx.Exec("ALTER TABLE " + quotePgIdentifier(targetSchema) + "." + quotePgIdentifier(name) + " SET SCHEMA " + quotePgIdentifier(oldSchema)).Error; err != nil {
					return fmt.Errorf("移出旧表 %s 失败: %w", name, err)
				}
			}
		}
		for _, name := range tables {
			if err := tx.Exec("ALTER TABLE " + quotePgIdentifier(tempSchema) + "." + quotePgIdentifier(name) + " SET SCHEMA " + quotePgIdentifier(targetSchema)).Error; err != nil {
				return fmt.Errorf("切换新表 %s 失败: %w", name, err)
			}
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	sort.Strings(tables)
	return len(tables), nil
}

func terminatePostgresRestoreBackends(ctx context.Context) error {
	pool, err := model.DB.DB()
	if err != nil {
		return err
	}
	conn, err := pool.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	var serverVersion int
	if err := conn.QueryRowContext(ctx, "SELECT current_setting('server_version_num')::int").Scan(&serverVersion); err != nil {
		return err
	}
	query := `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
		WHERE datname = current_database() AND pid <> pg_backend_pid()`
	if serverVersion >= 100000 {
		query += " AND backend_type = 'client backend'"
	} else {
		query += " AND state IS NOT NULL"
	}
	rows, err := conn.QueryContext(ctx, query)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var terminated bool
		if err := rows.Scan(&terminated); err != nil {
			return err
		}
	}
	return rows.Err()
}

func flushDatabaseRestoreCaches(ctx context.Context) error {
	if !common.RedisEnabled || common.RDB == nil {
		return nil
	}
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		if err := common.RDB.FlushDB(ctx).Err(); err == nil {
			return nil
		} else {
			lastErr = err
		}
		timer := time.NewTimer(databaseRestoreRetryWait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
	return lastErr
}

func executeDatabaseRestore(ctx context.Context, task *model.SystemTask, runnerID, version string) (any, error) {
	start := time.Now()
	lease := func() error { return model.CheckSystemTaskLeaseOwner(ctx, task.TaskID, runnerID) }
	if err := lease(); err != nil {
		return nil, err
	}
	if !databaseRestoreSupported() {
		return nil, errors.New("在线还原目前仅支持主库与日志库共用同一 PostgreSQL 数据库")
	}
	if err := acquireDatabaseCleanup(ctx); err != nil {
		return nil, err
	}
	defer logRetentionCleanupRunning.Store(false)
	runCtx, cancel := context.WithTimeout(ctx, databaseRestoreTimeout)
	defer cancel()
	c, err := model.LoadDatabaseManagement(runCtx)
	if err != nil {
		return nil, errors.New("无法加载数据库管理配置")
	}
	if _, err := databaseTarget(c); err != nil {
		return nil, err
	}
	if _, _, err := databaseCredentials(c); err != nil {
		return nil, err
	}
	store, err := openBackupStore(c)
	if err != nil {
		return nil, err
	}
	defer store.close()
	catalog, err := store.catalog(runCtx, c.SiteID)
	if err != nil {
		return nil, err
	}
	restoreDir, err := os.MkdirTemp("", "newapi-restore-*")
	if err != nil {
		return nil, errors.New("无法创建还原暂存目录")
	}
	defer func() {
		if err := os.RemoveAll(restoreDir); err != nil {
			common.SysError("还原暂存目录清理失败: " + restoreDir)
		}
	}()

	info, err := catalog.verifyVersion(runCtx, store, version, restoreDir)
	if err != nil {
		return nil, fmt.Errorf("恢复点校验失败: %w", err)
	}
	if err := lease(); err != nil {
		return nil, err
	}
	cleanupStaleRestoreSchemas(runCtx)
	var targetSchema string
	if err := model.DB.WithContext(runCtx).Raw("SELECT current_schema()").Scan(&targetSchema).Error; err != nil || targetSchema == "" {
		return nil, errors.New("无法确定 PostgreSQL 当前 Schema")
	}
	tempSchema := restoreSchemaName("restore")
	if err := model.DB.WithContext(runCtx).Exec("CREATE SCHEMA " + quotePgIdentifier(tempSchema)).Error; err != nil {
		return nil, errors.New("创建临时还原 Schema 失败")
	}
	tempCreated := true
	defer func() {
		if tempCreated {
			removeRestoreSchema(context.Background(), tempSchema)
		}
	}()

	loadLocal := func(hash string) ([]byte, error) {
		data, err := os.ReadFile(filepath.Join(restoreDir, hash))
		if err != nil {
			return nil, errors.New("无法读取已校验的恢复数据块")
		}
		return store.decodeBlock(hash, data)
	}
	if err := model.RestoreDatabaseSnapshotIntoSchema(runCtx, info, loadLocal, tempSchema); err != nil {
		return nil, fmt.Errorf("恢复数据失败: %w", err)
	}
	if err := lease(); err != nil {
		return nil, err
	}

	oldSchema := restoreSchemaName("old")
	common.SetDatabaseRestoreMaintenance(true)
	if err := model.UpdateSystemTaskState(task.TaskID, runnerID, databaseRestoreState{Switching: true, Version: version, OldSchema: oldSchema}); err != nil {
		common.SetDatabaseRestoreMaintenance(false)
		return nil, err
	}
	if err := waitDatabaseRestoreGate(runCtx); err != nil {
		return nil, err
	}
	tables, err := switchPostgresRestoreSchema(runCtx, tempSchema, oldSchema, targetSchema)
	if err != nil {
		return nil, fmt.Errorf("切换还原数据失败: %w", err)
	}
	tempCreated = false
	removeRestoreSchema(context.Background(), tempSchema)
	if err := terminatePostgresRestoreBackends(runCtx); err != nil {
		return nil, fmt.Errorf("还原数据已切换，但断开旧连接失败: %w", err)
	}
	flushCtx, flushCancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer flushCancel()
	if err := flushDatabaseRestoreCaches(flushCtx); err != nil {
		return nil, fmt.Errorf("还原数据已切换，但清理 Redis 缓存失败，请重启应用并清理缓存: %w", err)
	}
	cleanupOldRestoreSchemas(runCtx, oldSchema)
	if err := model.UpdateSystemTaskState(task.TaskID, runnerID, databaseRestoreState{Version: version, OldSchema: oldSchema}); err != nil && !errors.Is(err, model.ErrSystemTaskLockLost) {
		common.SysError("更新数据库还原任务状态失败: " + err.Error())
	}
	return databaseRestoreResult{
		Version: version, Tables: tables, OldSchema: oldSchema, Duration: time.Since(start).Milliseconds(),
	}, nil
}
