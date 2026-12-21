package service

import (
	"context"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

type DatabasePolicy struct {
	LogDays     int `json:"log_days"`
	TaskDays    int `json:"task_days"`
	SummaryDays int `json:"summary_days"`
	IPDays      int `json:"ip_days"`
}

type databaseCleanupItem struct {
	Name     model.DatabaseCleanupTable `json:"name"`
	Days     int                        `json:"days"`
	Rows     int64                      `json:"rows"`
	OldestAt int64                      `json:"oldest_at"`
	before   int64
}

func (p DatabasePolicy) cleanupItems(asOf int64) ([]databaseCleanupItem, error) {
	items := []databaseCleanupItem{
		{Name: model.CleanupLogs, Days: p.LogDays},
		{Name: model.CleanupTasks, Days: p.TaskDays},
		{Name: model.CleanupMidjourneys, Days: p.TaskDays},
		{Name: model.CleanupQuotaData, Days: p.SummaryDays},
		{Name: model.CleanupIPRecords, Days: p.IPDays},
	}
	const secondsPerDay = 24 * 60 * 60
	for i := range items {
		item := &items[i]
		if item.Days <= 0 || item.Days > common.MaxLogRetentionDays {
			return nil, fmt.Errorf("%s 保留天数无效", item.Name)
		}
		item.before = asOf - int64(item.Days)*secondsPerDay
	}
	return items, nil
}

func DatabaseStats(ctx context.Context) (any, error) {
	return model.ReadDatabaseStats(ctx)
}

func previewDatabaseCleanup(ctx context.Context, p DatabasePolicy, asOf, revision int64) (any, error) {
	items, err := p.cleanupItems(asOf)
	if err != nil {
		return nil, err
	}
	var total int64
	for i := range items {
		item := &items[i]
		item.Rows, item.OldestAt, err = item.Name.PreviewBefore(ctx, item.before)
		if err != nil {
			return nil, fmt.Errorf("预览 %s 清理范围失败: %w", item.Name, err)
		}
		total += item.Rows
	}
	return struct {
		Revision  int64                 `json:"revision"`
		PreviewAt int64                 `json:"preview_at"`
		Total     int64                 `json:"total"`
		Items     []databaseCleanupItem `json:"items"`
	}{Revision: revision, PreviewAt: asOf, Total: total, Items: items}, nil
}

func waitForCleanupBatch(ctx context.Context) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(100 * time.Millisecond):
		return nil
	}
}

// 同一进程内串行执行新旧清理。旧定时任务遇忙直接跳过，已领到租约的任务可取消等待。
func acquireDatabaseCleanup(ctx context.Context) error {
	for !logRetentionCleanupRunning.CompareAndSwap(false, true) {
		if err := waitForCleanupBatch(ctx); err != nil {
			return err
		}
	}
	return nil
}

func runDatabaseCleanup(ctx context.Context, p DatabasePolicy, asOf int64, lease func() error) (int64, map[string]int64, error) {
	items, err := p.cleanupItems(asOf)
	if err != nil {
		return 0, nil, err
	}
	if err := acquireDatabaseCleanup(ctx); err != nil {
		return 0, nil, err
	}
	defer logRetentionCleanupRunning.Store(false)

	// 固定本轮截止时间，每张表轮流处理一批，避免积压日志长期阻塞其他表。
	var deleted int64
	counts := map[string]int64{}
	for len(items) > 0 {
		pending := items[:0]
		for _, item := range items {
			if err := lease(); err != nil {
				return deleted, counts, err
			}
			count, err := item.Name.DeleteBatch(ctx, item.before, model.DatabaseCleanupBatchSize)
			if err != nil {
				return deleted, counts, fmt.Errorf("清理 %s 失败: %w", item.Name, err)
			}
			if count == 0 {
				continue
			}
			deleted += count
			counts[string(item.Name)] += count
			pending = append(pending, item)
			if err := waitForCleanupBatch(ctx); err != nil {
				return deleted, counts, err
			}
		}
		items = pending
	}
	return deleted, counts, nil
}
