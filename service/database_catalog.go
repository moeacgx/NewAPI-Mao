package service

import (
	"context"
	"errors"
	"regexp"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

var backupSitePattern = regexp.MustCompile("^[0-9a-f]{32}$")

// 清单中的相同表仅存一份。每个恢复点直接引用完整的表清单，淘汰中间版本不会断链。
type backupCatalog struct {
	Format  int
	SiteID  string
	Points  []backupPoint
	Tables  map[string]model.SnapshotTable
	Usage   []model.SnapshotTable
	UsageAt int64
	etag    string
}

type backupPoint struct {
	Version       string
	Header        model.SnapshotInfo
	TableIDs      []string
	Sequences     []int64
	UploadedBytes int64
	DurationMS    int64
}

type DatabaseBackupVersion struct {
	Version       string `json:"version"`
	CreatedAt     int64  `json:"created_at"`
	DailyAt       int64  `json:"daily_at"`
	UsageAt       int64  `json:"usage_at"`
	LogAt         int64  `json:"log_at"`
	UploadedBytes int64  `json:"uploaded_bytes"`
	DurationMS    int64  `json:"duration_ms"`
	Rows          int64  `json:"rows"`
}

func (s *backupStore) catalog(ctx context.Context, siteID string) (*backupCatalog, error) {
	data, etag, err := s.read(ctx, backupCatalogKey)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 {
		s.blockPrefix = "blocks/" + siteID + "/"
		return &backupCatalog{Format: 1, SiteID: siteID, Tables: make(map[string]model.SnapshotTable)}, nil
	}
	raw, err := s.decoder.DecodeAll(data, nil)
	var catalog backupCatalog
	if err != nil || common.Unmarshal(raw, &catalog) != nil || catalog.Format != 1 || !backupSitePattern.MatchString(catalog.SiteID) || len(catalog.Points) == 0 || len(catalog.Tables) == 0 {
		return nil, errors.New("备份目录损坏或版本不兼容")
	}
	if siteID != "" && catalog.SiteID != siteID {
		return nil, errors.New("该 R2 前缀已由其他站点使用，请为当前站点选择独立前缀")
	}
	for key, table := range catalog.Tables {
		body, err := common.Marshal(table)
		if err != nil || requestArchiveBytesDigest(body) != key || table.Scope == "usage" {
			return nil, errors.New("备份表清单校验失败")
		}
		if err := validateBackupBlocks(table); err != nil {
			return nil, err
		}
	}
	for _, point := range catalog.Points {
		if len(point.Header.Tables) != 0 || len(point.TableIDs) == 0 || len(point.Sequences) != len(point.TableIDs) || !backupVersionPattern.MatchString(point.Version) {
			return nil, errors.New("恢复点格式无效")
		}
		for _, key := range point.TableIDs {
			if _, ok := catalog.Tables[key]; !ok {
				return nil, errors.New("恢复点引用的表清单缺失")
			}
		}
	}
	for _, table := range catalog.Usage {
		if table.Scope != "usage" {
			return nil, errors.New("滚动用量清单无效")
		}
		if err := validateBackupBlocks(table); err != nil {
			return nil, err
		}
	}
	catalog.etag = etag
	s.blockPrefix = "blocks/" + catalog.SiteID + "/"
	return &catalog, nil
}

// 清单里即将淘汰的旧块也参与回收。任何对象名进入读写和删除路径之前均须核对。
func validateBackupBlocks(table model.SnapshotTable) error {
	for _, hash := range table.Blocks {
		if !validBackupHash(hash) {
			return errors.New("备份目录包含无效的数据块标识")
		}
	}
	return nil
}

func (c *backupCatalog) snapshot(point backupPoint) *model.SnapshotInfo {
	info := point.Header
	info.Tables = make([]model.SnapshotTable, 0, len(point.TableIDs)+len(c.Usage))
	for i, key := range point.TableIDs {
		table := c.Tables[key]
		table.Sequence = point.Sequences[i]
		info.Tables = append(info.Tables, table)
	}
	// 历史恢复不能将较新的消费写入旧账。过期的明细独立于业务快照。
	if c.UsageAt == info.UsageAt {
		info.Tables = append(info.Tables, c.Usage...)
	} else {
		info.UsageAt = 0
	}
	return &info
}

func (c *backupCatalog) versions() []DatabaseBackupVersion {
	versions := make([]DatabaseBackupVersion, 0, len(c.Points))
	for _, p := range c.Points {
		versions = append(versions, c.summary(p))
	}
	return versions
}

func (c *backupCatalog) summary(p backupPoint) DatabaseBackupVersion {
	result := DatabaseBackupVersion{
		Version: p.Version, CreatedAt: p.Header.CreatedAt, DailyAt: p.Header.DailyAt,
		LogAt: p.Header.LogAt, UploadedBytes: p.UploadedBytes, DurationMS: p.DurationMS,
	}
	for _, key := range p.TableIDs {
		result.Rows += c.Tables[key].Rows
	}
	if p.Header.UsageAt == c.UsageAt {
		result.UsageAt = c.UsageAt
		for _, t := range c.Usage {
			result.Rows += t.Rows
		}
	}
	return result
}

func DatabaseBackupHistory(ctx context.Context) ([]DatabaseBackupVersion, error) {
	config, err := model.LoadDatabaseManagement(ctx)
	if err != nil {
		return nil, err
	}
	store, err := openBackupStore(config)
	if err != nil {
		return nil, err
	}
	defer store.close()
	catalog, err := store.catalog(ctx, config.SiteID)
	if err != nil {
		return nil, err
	}
	return catalog.versions(), nil
}

func (c *backupCatalog) publish(ctx context.Context, store *backupStore, info *model.SnapshotInfo, start time.Time, uploaded int64, days int) error {
	point := backupPoint{Version: time.Unix(info.CreatedAt, 0).UTC().Format("20060102T150405Z") + "-" + common.GetUUID(), Header: *info, UploadedBytes: uploaded}
	point.Header.Tables = nil
	c.Usage = nil
	c.UsageAt = info.UsageAt
	for _, table := range info.Tables {
		if table.Scope == "usage" {
			c.Usage = append(c.Usage, table)
			continue
		}
		// 登录等排除项也会推进序列，不能仅因序号变化就复制整张表的块列表。
		point.Sequences = append(point.Sequences, table.Sequence)
		table.Sequence = 0
		raw, err := common.Marshal(table)
		if err != nil {
			return err
		}
		digest := requestArchiveBytesDigest(raw)
		c.Tables[digest] = table
		point.TableIDs = append(point.TableIDs, digest)
	}
	point.DurationMS = time.Since(start).Milliseconds()
	c.Points = append([]backupPoint{point}, c.Points...)
	c.retain(info.CreatedAt, days)
	raw, err := common.Marshal(c)
	if err != nil || len(raw) > backupMaxRaw {
		return errors.New("备份目录超过限制，请缩短版本保留时间")
	}
	data := store.encoder.EncodeAll(raw, nil)
	return store.write(ctx, backupCatalogKey, data, c.etag)
}

func (c *backupCatalog) retain(now int64, days int) {
	keep := c.Points[:0]
	hourly := make(map[int64]bool)
	used := make(map[string]bool)
	for i, p := range c.Points {
		age := now - p.Header.CreatedAt
		hour := p.Header.CreatedAt / 3600
		if i != 0 && (age >= int64(days)*86400 || age >= 86400 && hourly[hour]) {
			continue
		}
		if age >= 86400 {
			hourly[hour] = true
		}
		keep = append(keep, p)
		for _, id := range p.TableIDs {
			used[id] = true
		}
	}
	c.Points = keep
	for id := range c.Tables {
		if !used[id] {
			delete(c.Tables, id)
		}
	}
}

func (c *backupCatalog) referencedBlocks() map[string]bool {
	blocks := make(map[string]bool)
	for _, table := range c.Tables {
		for _, hash := range table.Blocks {
			blocks[hash] = true
		}
	}
	for _, table := range c.Usage {
		for _, hash := range table.Blocks {
			blocks[hash] = true
		}
	}
	return blocks
}

func (c *backupCatalog) verifyVersion(ctx context.Context, s *backupStore, version string, restoreDir string) (*model.SnapshotInfo, error) {
	for _, p := range c.Points {
		if p.Version == version {
			info := c.snapshot(p)
			err := model.ReadDatabaseSnapshot(ctx, info, func(hash string) ([]byte, error) {
				return s.loadBlock(ctx, hash, restoreDir)
			}, false)
			return info, err
		}
	}
	return nil, errors.New("恢复点不存在或已过期")
}
