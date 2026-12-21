package model

import (
	"context"
	"errors"
	"fmt"
	"sort"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type DatabaseStorageStats struct {
	TotalBytes int64                `json:"total_bytes"`
	Tables     []DatabaseTableStats `json:"tables"`
}

type DatabaseTableStats struct {
	Database   string `json:"database"`
	Name       string `json:"name"`
	Bytes      int64  `json:"bytes" gorm:"column:table_bytes"`
	IndexBytes int64  `json:"index_bytes"`
	Rows       int64  `json:"rows" gorm:"column:row_estimate"`
}

// 表占用已包含索引，行数取数据库统计值。两个库共用连接时只统计一次。
func ReadDatabaseStats(ctx context.Context) (*DatabaseStorageStats, error) {
	if DB == nil {
		return nil, errors.New("主数据库尚未初始化")
	}
	result := &DatabaseStorageStats{Tables: make([]DatabaseTableStats, 0)}
	sources := []struct {
		name    string
		db      *gorm.DB
		dialect common.DatabaseType
	}{
		{"main", DB, common.MainDatabaseType()},
		{"log", LOG_DB, common.LogDatabaseType()},
	}
	if LOG_DB == nil || LOG_DB.ConnPool == DB.ConnPool {
		sources = sources[:1]
	} else if common.UsingMainDatabase(common.DatabaseTypeSQLite) && common.UsingLogDatabase(common.DatabaseTypeSQLite) {
		// local 类型的两个连接可能实际指向同一 SQLite 文件，独立内存库的路径均为空。
		const fileSQL = "SELECT file FROM pragma_database_list WHERE name = 'main'"
		var mainFile, logFile string
		if err := DB.WithContext(ctx).Raw(fileSQL).Scan(&mainFile).Error; err != nil {
			return nil, err
		}
		if err := LOG_DB.WithContext(ctx).Raw(fileSQL).Scan(&logFile).Error; err != nil {
			return nil, err
		}
		if mainFile != "" && mainFile == logFile {
			sources = sources[:1]
		}
	}
	for _, source := range sources {
		tables, total, err := databaseTableSizes(source.db.WithContext(ctx), source.dialect)
		if err != nil {
			return nil, fmt.Errorf("读取 %s 数据库占用失败: %w", source.name, err)
		}
		for i := range tables {
			tables[i].Database = source.name
		}
		result.Tables = append(result.Tables, tables...)
		if total < 0 || result.TotalBytes < 0 {
			result.TotalBytes = -1
		} else {
			result.TotalBytes += total
		}
	}
	sort.Slice(result.Tables, func(i, j int) bool {
		a, b := result.Tables[i], result.Tables[j]
		if a.Bytes != b.Bytes {
			return a.Bytes > b.Bytes
		}
		if a.Database != b.Database {
			return a.Database < b.Database
		}
		return a.Name < b.Name
	})
	return result, nil
}

func databaseTableSizes(db *gorm.DB, dialect common.DatabaseType) ([]DatabaseTableStats, int64, error) {
	var tables []DatabaseTableStats
	var err error
	switch dialect {
	case common.DatabaseTypePostgreSQL:
		err = db.Raw(`SELECT CASE WHEN n.nspname = current_schema() THEN c.relname::text
				ELSE n.nspname || '.' || c.relname END AS name,
			COALESCE(pg_total_relation_size(c.oid), -1) AS table_bytes,
			COALESCE(pg_indexes_size(c.oid), -1) AS index_bytes,
			COALESCE(c.reltuples::bigint, -1) AS row_estimate
			FROM pg_class c JOIN pg_namespace n ON c.relnamespace = n.oid
			WHERE c.relkind IN ('r', 'p', 'm') AND left(n.nspname, 3) <> 'pg_'
			AND n.nspname <> 'information_schema'`).Scan(&tables).Error
	case common.DatabaseTypeMySQL:
		err = db.Raw(`SELECT table_name AS name,
			COALESCE(CAST(data_length + index_length AS SIGNED), -1) AS table_bytes,
			COALESCE(CAST(index_length AS SIGNED), -1) AS index_bytes,
			COALESCE(CAST(table_rows AS SIGNED), -1) AS row_estimate
			FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`).Scan(&tables).Error
	case common.DatabaseTypeSQLite:
		return sqliteTableSizes(db)
	case common.DatabaseTypeClickHouse:
		// MergeTree 使用活跃数据分片的标记文件与主键内存占用估算索引大小。
		err = db.Raw(`SELECT t.name AS name, ifNull(toInt64(t.total_bytes), -1) AS table_bytes,
			ifNull(toInt64(t.total_rows), -1) AS row_estimate,
			if(endsWith(t.engine, 'MergeTree'), ifNull(p.index_size, 0), -1) AS index_bytes
			FROM system.tables AS t LEFT JOIN (
				SELECT table AS table_name, toInt64(sum(marks_bytes + primary_key_bytes_in_memory)) AS index_size
				FROM system.parts WHERE active AND database = currentDatabase() GROUP BY table
			) AS p ON t.name = p.table_name
			WHERE t.database = currentDatabase() AND t.is_temporary = 0 AND t.engine <> 'View'`).Scan(&tables).Error
		if err != nil {
			// 旧版本或只允许读取 system.tables 时仍提供表大小和行数。
			err = db.Raw(`SELECT name, ifNull(toInt64(total_bytes), -1) AS table_bytes,
				ifNull(toInt64(total_rows), -1) AS row_estimate, -1 AS index_bytes
				FROM system.tables WHERE database = currentDatabase() AND is_temporary = 0 AND engine <> 'View'`).Scan(&tables).Error
		}
	default:
		return nil, -1, fmt.Errorf("未知数据库类型 %q", dialect)
	}
	if err != nil {
		// 没有大小统计权限时只列出表名，不对各业务表逐一执行 COUNT。
		names, listErr := db.Migrator().GetTables()
		if listErr != nil {
			return nil, -1, err
		}
		tables = make([]DatabaseTableStats, 0, len(names))
		for _, name := range names {
			tables = append(tables, DatabaseTableStats{Name: name, Bytes: -1, IndexBytes: -1, Rows: -1})
		}
		return tables, -1, nil
	}
	var total int64
	for _, table := range tables {
		if table.Bytes < 0 {
			return tables, -1, nil
		}
		total += table.Bytes
	}
	return tables, total, nil
}

func sqliteTableSizes(db *gorm.DB) ([]DatabaseTableStats, int64, error) {
	// 文件大小含可重用的空闲页。dbstat 为可选模块，不可用时优先复用已有 ANALYZE 统计。
	var info struct {
		TotalBytes int64
		HasDBStat  bool `gorm:"column:has_dbstat"`
		HasStat1   bool `gorm:"column:has_stat1"`
	}
	err := db.Raw(`SELECT (SELECT page_size FROM pragma_page_size) * (SELECT page_count FROM pragma_page_count) AS total_bytes,
		EXISTS(SELECT 1 FROM pragma_module_list WHERE name = 'dbstat') AS has_dbstat,
		EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_stat1') AS has_stat1`).Scan(&info).Error
	if err != nil {
		return nil, -1, err
	}
	var tables []DatabaseTableStats
	if info.HasDBStat {
		err = db.Raw(`SELECT m.tbl_name AS name, COALESCE(SUM(s.pgsize), -1) AS table_bytes,
			COALESCE(SUM(CASE WHEN m.type = 'index' THEN s.pgsize WHEN s.pgsize IS NOT NULL THEN 0 END), -1) AS index_bytes,
			COALESCE(SUM(CASE WHEN m.type = 'table' AND s.pagetype = 'leaf' THEN s.ncell END), -1) AS row_estimate
			FROM sqlite_master AS m LEFT JOIN dbstat AS s ON s.name = m.name
			WHERE m.type IN ('table', 'index') AND m.tbl_name NOT GLOB 'sqlite_*' GROUP BY m.tbl_name`).Scan(&tables).Error
		if err == nil {
			return tables, info.TotalBytes, nil
		}
	}
	if info.HasStat1 {
		err = db.Raw(`SELECT m.name, -1 AS table_bytes, -1 AS index_bytes,
			COALESCE(MAX(CAST(s.stat AS INTEGER)), -1) AS row_estimate
			FROM sqlite_master AS m LEFT JOIN sqlite_stat1 AS s ON s.tbl = m.name
			WHERE m.type = 'table' AND m.name NOT GLOB 'sqlite_*' GROUP BY m.name`).Scan(&tables).Error
	} else {
		err = db.Raw(`SELECT name, -1 AS table_bytes, -1 AS index_bytes, -1 AS row_estimate
			FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*'`).Scan(&tables).Error
	}
	return tables, info.TotalBytes, err
}
