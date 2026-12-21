package model

import (
	"context"
	"errors"
	"fmt"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"gorm.io/gorm"
)

type DatabaseCleanupTable string

const (
	CleanupLogs        DatabaseCleanupTable = "logs"
	CleanupTasks       DatabaseCleanupTable = "tasks"
	CleanupMidjourneys DatabaseCleanupTable = "midjourneys"
	CleanupQuotaData   DatabaseCleanupTable = "quota_data"
	CleanupIPRecords   DatabaseCleanupTable = "user_ip_records"

	DatabaseCleanupBatchSize = 5000
)

// 图片任务以公开任务号关联原消费和订阅预扣。退款入账后 quota 会先清零，
// 此时对账标记仍决定是否需要留下两份凭证，旧记录可能仅有 JSON 标记。
func imageTasksNeedingBillingEvidence(db *gorm.DB) *gorm.DB {
	cast := "TEXT"
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		cast = "CHAR"
	}
	return db.Model(&Task{}).
		Where("platform IN ? AND task_id <> ''", constant.ImageTaskPlatforms()).
		Where("status IS NULL OR status NOT IN ? OR refund_reconciliation_state <> ? OR "+
			"(status = ? AND (quota IS NULL OR quota <> 0 OR CAST(private_data AS "+cast+") LIKE ?))",
			[]TaskStatus{TaskStatusSuccess, TaskStatusFailure}, TaskRefundReconciliationStateNone,
			TaskStatusFailure, `%"refund_reconciliation"%`)
}

// 新旧入口共用白名单，保留充值、退款、管理、系统赠送、未知类型和待核账的报错。
func oldLogFilter(ctx context.Context, before int64) (string, []any, error) {
	if DB == nil || LOG_DB == nil {
		return "", nil, errors.New("数据库尚未初始化")
	}
	filter := `created_at > 0 AND created_at < ? AND type IN ?
		AND (type <> ? OR other IS NULL OR other NOT LIKE ?)`
	args := []any{before, []int{LogTypeLogin, LogTypeConsume, LogTypeError}, LogTypeError, `%"settlement_pending"%`}

	// 图片任务崩溃恢复需要按请求 ID 找到原消费记录。分库时也从主库读取这些 ID。
	// 兼容历史毫秒提交时间，分库积压时也按同一秒级时间选取保护下界。
	const submitted = "CASE WHEN submit_time >= 1000000000000 THEN submit_time / 1000 ELSE COALESCE(submit_time, 0) END"
	active := imageTasksNeedingBillingEvidence(DB.WithContext(ctx)).Where(submitted+" < ?", before)
	const preserveCharges = " AND (type <> ? OR quota <= 0 OR request_id IS NULL OR request_id NOT IN (?))"
	if DB == LOG_DB {
		return filter + preserveCharges, append(args, LogTypeConsume, active.Select("task_id")), nil
	}
	// 限制跨库 SQL 的大小。积压过多时，先只清理最早未完成任务之前的扣费记录。
	const maxActiveIDs = 1000
	var pending []struct {
		TaskID     string
		SubmitTime int64
	}
	err := active.Select("task_id, submit_time").Order(submitted).
		Limit(maxActiveIDs + 1).Find(&pending).Error
	if err != nil {
		return "", nil, err
	}
	if len(pending) > maxActiveIDs {
		earliest := pending[0].SubmitTime
		if earliest >= 1_000_000_000_000 {
			earliest /= 1000
		}
		filter += " AND (type <> ? OR quota <= 0 OR created_at < ?)"
		return filter, append(args, LogTypeConsume, earliest), nil
	}
	ids := make([]string, 0, len(pending))
	for _, task := range pending {
		ids = append(ids, task.TaskID)
	}
	if len(ids) != 0 {
		filter += preserveCharges
		args = append(args, LogTypeConsume, ids)
	}
	return filter, args, nil
}

// 旧任务的完成时间可能来自上游毫秒值，新任务及超时处理使用秒。两段范围都保留索引条件。
func finishedBefore(query *gorm.DB, before int64) *gorm.DB {
	return query.Where("progress = ?", "100%").
		Where("(finish_time > 0 AND finish_time < ?) OR (finish_time >= ? AND finish_time < ?)",
			before, int64(1_000_000_000_000), before*1000)
}

// 旧库可能只有 JSON 内的退款标记。代理下载、插件结果和未确认结算的插件快照仍依赖任务行。
func taskCleanupPrivateDataFilter() string {
	switch common.MainDatabaseType() {
	case common.DatabaseTypePostgreSQL:
		return `private_data IS NULL OR (json_typeof(private_data::json) = 'object'
			AND private_data->'refund_reconciliation' IS NULL AND private_data->'settlement_pending' IS NULL
			AND private_data->'result_url' IS NULL AND private_data->'plugin_result_url' IS NULL
			AND private_data->'plugin_data' IS NULL AND private_data->'plugin_immediate' IS NULL
			AND private_data->'plugin_state' IS NULL AND private_data->'execution' IS NULL
			AND (status = ? OR (private_data->'upstream_task_id' IS NULL AND private_data->'key' IS NULL)))`
	case common.DatabaseTypeMySQL:
		return `private_data IS NULL OR (JSON_TYPE(private_data) = 'OBJECT' AND JSON_CONTAINS_PATH(private_data, 'one',
			'$.refund_reconciliation', '$.settlement_pending', '$.result_url', '$.plugin_result_url',
			'$.plugin_data', '$.plugin_immediate', '$.plugin_state', '$.execution') = 0
			AND (status = ? OR JSON_CONTAINS_PATH(private_data, 'one', '$.upstream_task_id', '$.key') = 0))`
	default:
		return `private_data IS NULL OR CASE WHEN json_valid(private_data) THEN
			json_type(private_data) = 'object' AND json_type(private_data, '$.refund_reconciliation') IS NULL
			AND json_type(private_data, '$.settlement_pending') IS NULL AND json_type(private_data, '$.result_url') IS NULL
			AND json_type(private_data, '$.plugin_result_url') IS NULL AND json_type(private_data, '$.plugin_data') IS NULL
			AND json_type(private_data, '$.plugin_immediate') IS NULL AND json_type(private_data, '$.plugin_state') IS NULL
			AND json_type(private_data, '$.execution') IS NULL
			AND (status = ? OR (json_type(private_data, '$.upstream_task_id') IS NULL AND json_type(private_data, '$.key') IS NULL))
			ELSE 0 END`
	}
}

func (table DatabaseCleanupTable) eligible(ctx context.Context, before int64) (*gorm.DB, error) {
	switch table {
	case CleanupLogs:
		filter, args, err := oldLogFilter(ctx, before)
		if err != nil {
			return nil, err
		}
		return LOG_DB.WithContext(ctx).Model(&Log{}).Where(filter, args...), nil
	case CleanupTasks:
		// 退款认领会暂时清零 quota 并更新 updated_at，近期有变动的旧任务也要留下。
		// 有效图片由原有保留任务先清空正文，避免提前截断可下载时间。
		return finishedBefore(DB.WithContext(ctx).Model(&Task{}), before).
			Where("updated_at < ? AND refund_reconciliation_state = ?", before, TaskRefundReconciliationStateNone).
			Where("(status = ? AND quota = 0) OR (status = ? AND quota >= 0 AND data IS NULL AND COALESCE(fail_reason, '') = '')",
				TaskStatusFailure, TaskStatusSuccess).
			Where(taskCleanupPrivateDataFilter(), TaskStatusFailure), nil
	case CleanupMidjourneys:
		return finishedBefore(DB.WithContext(ctx).Model(&Midjourney{}), before).
			Where("(status = ? AND quota = 0) OR (status = ? AND quota >= 0 AND COALESCE(fail_reason, '') = '')",
				TaskStatusFailure, TaskStatusSuccess).
			Where("COALESCE(image_url, '') = '' AND COALESCE(video_url, '') = ''").
			Where("COALESCE(video_urls, '') IN ('', '[]', 'null') AND COALESCE(buttons, '') IN ('', '[]', 'null')"), nil
	case CleanupQuotaData:
		return DB.WithContext(ctx).Model(&QuotaData{}).Where("created_at > 0 AND created_at < ?", before), nil
	case CleanupIPRecords:
		return DB.WithContext(ctx).Model(&UserIPRecord{}).Where("created_at > 0 AND created_at < ?", before), nil
	default:
		return nil, fmt.Errorf("不支持清理表 %q", table)
	}
}

func (table DatabaseCleanupTable) CountBefore(ctx context.Context, before int64) (int64, error) {
	query, err := table.eligible(ctx, before)
	if err != nil {
		return 0, err
	}
	var count int64
	err = query.Count(&count).Error
	return count, err
}

// 在同一次扫描里统计积压量和最早时间。旧任务表可以同时存在秒和毫秒值。
func (table DatabaseCleanupTable) PreviewBefore(ctx context.Context, before int64) (int64, int64, error) {
	query, err := table.eligible(ctx, before)
	if err != nil {
		return 0, 0, err
	}
	stamp := "created_at"
	if table == CleanupTasks || table == CleanupMidjourneys {
		stamp = "CASE WHEN finish_time >= 1000000000000 THEN finish_time / 1000 ELSE finish_time END"
		if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
			stamp = "CASE WHEN finish_time >= 1000000000000 THEN finish_time DIV 1000 ELSE finish_time END"
		}
	}
	var summary struct {
		Eligible int64
		Oldest   int64
	}
	err = query.Select("COUNT(*) AS eligible, COALESCE(MIN(" + stamp + "), 0) AS oldest").Scan(&summary).Error
	return summary.Eligible, summary.Oldest, err
}

func (table DatabaseCleanupTable) DeleteBatch(ctx context.Context, before int64, limit int) (int64, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	if limit <= 0 {
		limit = 100
	}
	limit = min(limit, DatabaseCleanupBatchSize)
	if table == CleanupLogs && common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		return deleteClickHouseLogBatch(ctx, before, limit)
	}
	query, err := table.eligible(ctx, before)
	if err != nil {
		return 0, err
	}
	order := "created_at, id"
	if table == CleanupTasks || table == CleanupMidjourneys {
		order = "finish_time, id"
	}
	// 仅给选取 ID 的副本加 LIMIT，删除时在同一组条件下复核，防止并发更新后误删。
	var ids []int64
	err = query.Session(&gorm.Session{}).Order(order).Limit(limit).Pluck("id", &ids).Error
	if err != nil || len(ids) == 0 {
		return 0, err
	}
	result := query.Where("id IN ?", ids).Delete(query.Statement.Model)
	if result.Error != nil {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}

func deleteClickHouseLogBatch(ctx context.Context, before int64, limit int) (int64, error) {
	filter, args, err := oldLogFilter(ctx, before)
	if err != nil {
		return 0, err
	}
	// MergeTree 的 id 默认是 0。按排序键多读一条，边界有重复时将整组留给下一批。
	var keys []struct {
		CreatedAt int64
		RequestID string
	}
	db := LOG_DB.WithContext(ctx)
	err = db.Model(&Log{}).Select("created_at, request_id").Where(filter, args...).
		Order("created_at, request_id").Limit(limit + 1).Scan(&keys).Error
	if err != nil || len(keys) == 0 {
		return 0, err
	}
	if len(keys) > limit {
		boundary := keys[limit]
		for len(keys) > 0 && keys[len(keys)-1] == boundary {
			keys = keys[:len(keys)-1]
		}
		if len(keys) == 0 {
			return 0, errors.New("ClickHouse 同一排序键的日志超过单批上限，已暂停清理")
		}
	}
	// 只提交已选中的键，避免将期间补写的历史日志一并删除。为查询长度和跨库条件预留空间。
	const maxMutationKeys = 1500
	pairs := make([][]any, 0, min(len(keys), maxMutationKeys))
	for i, key := range keys {
		if i > 0 && key == keys[i-1] {
			continue
		}
		if len(pairs) == maxMutationKeys {
			keys = keys[:i]
			break
		}
		pairs = append(pairs, []any{key.CreatedAt, key.RequestID})
	}
	statement := "ALTER TABLE logs DELETE WHERE " + filter +
		" AND (created_at, request_id) IN ? SETTINGS mutations_sync = 1"
	if err := db.Exec(statement, append(args, pairs)...).Error; err != nil {
		return 0, err
	}
	return int64(len(keys)), nil
}
