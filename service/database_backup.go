package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"golang.org/x/sync/errgroup"
)

func databaseBackupIntervals(c model.DatabaseManagement, prev *model.SnapshotInfo, now time.Time) (bool, bool) {
	if prev == nil || prev.Main != common.MainDatabaseType() || prev.Log != common.LogDatabaseType() || prev.Separate != (model.DB != model.LOG_DB) {
		return true, true
	}
	daily := time.Date(now.Year(), now.Month(), now.Day(), c.DailyHour, 0, 0, 0, now.Location())
	if daily.After(now) {
		daily = daily.AddDate(0, 0, -1)
	}
	return prev.DailyAt < daily.Unix(), now.Unix()-prev.UsageAt >= int64(c.UsageHours)*3600
}

// 数据库读事务内只比对并暂存本轮新增的压缩块，上传等待移到事务结束后。
func runDatabaseBackup(ctx context.Context, config model.DatabaseManagement, store *backupStore, manual bool, lease func() error) (DatabaseBackupVersion, error) {
	var result DatabaseBackupVersion
	start := time.Now()
	catalog, err := store.catalog(ctx, config.SiteID)
	if err != nil {
		return result, err
	}
	var prev *model.SnapshotInfo
	if len(catalog.Points) > 0 {
		prev = catalog.snapshot(catalog.Points[0])
	} else if config.LastSuccess != 0 {
		return result, errors.New("R2 备份目录缺失，请核对原存储位置")
	}
	daily, usage := databaseBackupIntervals(config, prev, start)
	if manual {
		daily, usage = true, true
	}
	// 高频任务依赖上次成功发布的引用。按小时核对实际对象，补回缺失块并回收中断的上传。
	existing := catalog.referencedBlocks()
	garbage := existing
	if daily || usage {
		inventory, err := store.inventory(ctx)
		if err != nil {
			return result, err
		}
		for hash := range existing {
			if !inventory[hash] {
				delete(existing, hash)
			}
		}
		garbage = inventory
	}
	if prev != nil {
		for _, t := range prev.Tables {
			for _, hash := range t.Blocks {
				if _, ok := existing[hash]; !ok {
					daily, usage = true, true
				}
			}
		}
	}
	dir, err := os.MkdirTemp("", "newapi-backup-*")
	if err != nil {
		return result, errors.New("无法创建备份暂存目录")
	}
	defer func() {
		if os.RemoveAll(dir) != nil {
			common.SysError("备份暂存目录清理失败")
		}
	}()
	staged := make(map[string]bool)
	stage := func(raw []byte) (string, error) {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		if len(raw) == 0 || len(raw) > backupMaxRaw {
			return "", errors.New("备份数据块大小超限")
		}
		hash := requestArchiveBytesDigest(raw)
		if staged[hash] || (!manual && existing[hash]) {
			return hash, nil
		}
		compressed := store.encoder.EncodeAll(raw, nil)
		if err := os.WriteFile(filepath.Join(dir, hash), compressed, 0600); err != nil {
			return "", errors.New("备份暂存空间不足或不可写")
		}
		staged[hash] = true
		return hash, nil
	}
	info, err := model.ExportDatabaseSnapshot(ctx, prev, daily, usage, config.SummaryDays, stage)
	if err != nil {
		return result, fmt.Errorf("数据库快照生成失败: %w", err)
	}
	if prev != nil && info.CreatedAt < prev.CreatedAt {
		return result, errors.New("服务器时间早于上次快照，请校准时间")
	}
	for _, table := range info.Tables {
		for _, hash := range table.Blocks {
			if _, ok := existing[hash]; !ok && !staged[hash] {
				return result, errors.New("快照引用了不存在的数据块")
			}
		}
	}
	var uploaded atomic.Int64
	uploads, uploadCtx := errgroup.WithContext(ctx)
	uploads.SetLimit(3)
	for hash := range staged {
		if uploadCtx.Err() != nil {
			break
		}
		uploads.Go(func() error {
			data, err := os.ReadFile(filepath.Join(dir, hash))
			if err != nil {
				return errors.New("读取暂存数据块失败")
			}
			key := store.blockName(hash)
			// 手动备份逐块比对当前版本，可修复同名对象受损后一直被复用的问题。
			if manual && existing[hash] {
				remote, _, err := store.read(uploadCtx, key)
				if err != nil {
					return err
				}
				if bytes.Equal(remote, data) {
					return nil
				}
			}
			if err := store.write(uploadCtx, key, data, ""); err != nil {
				return err
			}
			uploaded.Add(int64(len(data)))
			return nil
		})
	}
	if err = uploads.Wait(); err != nil {
		return result, err
	}
	if err = lease(); err != nil {
		return result, err
	}
	if err = catalog.publish(ctx, store, info, start, uploaded.Load(), config.RetentionDays); err != nil {
		return result, err
	}
	result = catalog.summary(catalog.Points[0])
	// 新目录确认后才清理旧引用。失败的上传也会在后续轮次被回收。
	live := catalog.referencedBlocks()
	// 回收积压分摊到后续清点，避免清理历史对象占满下一个备份周期。
	deadline := time.Now().Add(20 * time.Second)
	var batch int
	for hash := range garbage {
		if live[hash] {
			continue
		}
		if time.Now().After(deadline) {
			break
		}
		if batch%50 == 0 {
			if err = lease(); err != nil {
				return result, err
			}
		}
		if err = store.remove(ctx, store.blockName(hash)); err != nil {
			return result, err
		}
		batch++
	}
	return result, nil
}
