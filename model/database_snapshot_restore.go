package model

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"gorm.io/driver/clickhouse"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type snapshotDestination struct {
	db      *gorm.DB
	pool    *sql.DB
	tx      *gorm.DB
	dialect common.DatabaseType
	schema  string
}

type snapshotRestoreTable struct {
	spec     *snapshotSpec
	dest     *snapshotDestination
	sequence int64
	rows     int64
}

type snapshotRestore struct {
	main, log *snapshotDestination
	tables    map[string]*snapshotRestoreTable
	order     []*snapshotRestoreTable
}

// 与 chooseDB 的 DSN 规则一致，但 CLI 在 common.InitEnv 和站点迁移之前运行。
// 直接读显式目标，私有连接不修改 DB、LOG_DB、公共方言或准备语句缓存。
func snapshotDialector(dsn string, want common.DatabaseType) (gorm.Dialector, error) {
	var dialector gorm.Dialector
	switch {
	case isClickHouseDSN(dsn):
		dialector = clickhouse.Open(normalizeClickHouseDSN(dsn))
	case strings.HasPrefix(dsn, "postgres://") || strings.HasPrefix(dsn, "postgresql://"):
		dialector = postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
	case dsn == "" || strings.HasPrefix(dsn, "local"):
		path := os.Getenv("SQLITE_PATH")
		if strings.TrimSpace(path) == "" {
			return nil, errors.New("恢复 SQLite 需要显式指定 SQLITE_PATH")
		}
		dialector = sqlite.Open(path)
	default:
		dialector = mysql.Open(dsn)
	}
	if dialector.Name() != string(want) {
		return nil, errors.New("目标数据库类型与快照不匹配")
	}
	return dialector, nil
}

func openSnapshotDestination(ctx context.Context, dialector gorm.Dialector) (*snapshotDestination, error) {
	// 驱动错误和 SQL 跟踪可能携带 DSN、令牌或完整行，恢复不输出原始参数。
	db, err := gorm.Open(dialector, &gorm.Config{Logger: logger.Discard})
	if err != nil {
		if db != nil && db.Config != nil && db.ConnPool != nil {
			_ = closeDB(db)
		}
		return nil, errors.New("无法连接恢复目标，请检查数据库连接参数和权限")
	}
	pool, err := db.DB()
	if err != nil {
		return nil, err
	}
	pool.SetMaxOpenConns(1)
	dest := &snapshotDestination{db: db.WithContext(ctx), pool: pool, dialect: common.DatabaseType(dialector.Name())}
	if err := dest.requireEmpty(ctx); err != nil {
		dest.close()
		return nil, err
	}
	return dest, nil
}

func quoteSnapshotPgIdentifier(identifier string) string {
	return `"` + strings.ReplaceAll(identifier, `"`, `""`) + `"`
}

// openSnapshotSchemaDestination 在已有运行库中为在线还原打开一个独立事务，
// 只在该事务和指定 Schema 内建表、写入和校验，不连接新的空库。
func openSnapshotSchemaDestination(ctx context.Context, schema string) (*snapshotDestination, error) {
	if DB == nil || DB.Dialector.Name() != string(common.DatabaseTypePostgreSQL) {
		return nil, errors.New("在线还原目前仅支持 PostgreSQL")
	}
	tx := DB.WithContext(ctx).Begin()
	if tx.Error != nil {
		return nil, sanitizeDBError(tx.Error)
	}
	dest := &snapshotDestination{db: DB.WithContext(ctx), tx: tx, dialect: common.DatabaseTypePostgreSQL, schema: schema}
	ready := false
	defer func() {
		if !ready {
			_ = tx.Rollback().Error
		}
	}()
	if err := tx.Exec("SET LOCAL search_path TO " + quoteSnapshotPgIdentifier(schema)).Error; err != nil {
		return nil, sanitizeDBError(err)
	}
	if err := dest.requireEmptySchema(ctx); err != nil {
		return nil, err
	}
	ready = true
	return dest, nil
}

func (dest *snapshotDestination) requireEmpty(ctx context.Context) error {
	// SQLite 和 PostgreSQL 的建表与数据同事务，MySQL 建表隐式提交，单独在建表后开写事务。
	reader := dest.db.Statement.ConnPool
	if dest.dialect == common.DatabaseTypeSQLite || dest.dialect == common.DatabaseTypePostgreSQL {
		dest.tx = dest.db.Begin()
		if dest.tx.Error != nil {
			return sanitizeDBError(dest.tx.Error)
		}
		reader = dest.tx.Statement.ConnPool
	}
	var query string
	switch dest.dialect {
	case common.DatabaseTypeSQLite:
		var file string
		if err := reader.QueryRowContext(ctx, "SELECT file FROM pragma_database_list WHERE name='main'").Scan(&file); err != nil || file == "" {
			return errors.New("SQLite 恢复需要可持久化的目标文件")
		}
		query = "SELECT COUNT(*) FROM sqlite_master WHERE name NOT GLOB 'sqlite_*'"
	case common.DatabaseTypePostgreSQL:
		query = `SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','f','v','m','S')`
	case common.DatabaseTypeMySQL:
		var name string
		if err := reader.QueryRowContext(ctx, "SELECT DATABASE()").Scan(&name); err != nil || name == "" {
			return errors.New("MySQL 恢复需要明确指定数据库")
		}
		query = "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()"
	case common.DatabaseTypeClickHouse:
		query = "SELECT count() FROM system.tables WHERE database=currentDatabase()"
	default:
		return errors.New("不支持该恢复目标")
	}
	var count int64
	if err := reader.QueryRowContext(ctx, query).Scan(&count); err != nil {
		return fmt.Errorf("检查目标空库失败: %w", sanitizeDBError(err))
	}
	if count != 0 {
		return errors.New("目标数据库非空，请使用全新的空库；中断的恢复不能原地重试")
	}
	return nil
}

func (dest *snapshotDestination) requireEmptySchema(ctx context.Context) error {
	var count int64
	if err := dest.tx.WithContext(ctx).Raw(
		`SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		 WHERE n.nspname = ? AND c.relkind IN ('r','p','f','v','m','S')`, dest.schema,
	).Scan(&count).Error; err != nil {
		return fmt.Errorf("检查恢复目标 Schema 失败: %w", sanitizeDBError(err))
	}
	if count != 0 {
		return errors.New("恢复目标 Schema 非空")
	}
	return nil
}

func (dest *snapshotDestination) close() {
	if dest == nil {
		return
	}
	if dest.tx != nil {
		_ = dest.tx.Rollback().Error
	}
	if dest.pool != nil {
		_ = dest.pool.Close()
	}
}

func (target *snapshotRestore) close() {
	if target.log != target.main {
		target.log.close()
	}
	target.main.close()
}

func (target *snapshotRestore) prepareTables(info *SnapshotInfo, specs []*snapshotSpec, tables map[snapshotKey]SnapshotTable) {
	for _, spec := range specs {
		table := target.tables[spec.name]
		if table == nil {
			table = &snapshotRestoreTable{spec: spec, dest: target.main}
			if spec.isLog() {
				table.dest = target.log
			}
			target.tables[spec.name] = table
			target.order = append(target.order, table)
		}
		table.sequence = max(table.sequence, tables[spec.snapshotKey].Sequence)
		if _, channel := spec.model.(*Channel); channel && len(info.MissingChannelIDs) > 0 {
			// 防止恢复后新建的渠道取得旧任务仍在引用的编号。
			table.sequence = max(table.sequence, info.MissingChannelIDs[len(info.MissingChannelIDs)-1])
		}
	}
}

func (target *snapshotRestore) createSnapshotTables(ctx context.Context) error {
	for _, table := range target.order {
		if err := table.dest.create(ctx, table.spec.model, table.sequence); err != nil {
			return fmt.Errorf("创建 %s 失败: %w", table.spec.name, sanitizeDBError(err))
		}
	}
	return nil
}

func openSnapshotSchemaRestore(ctx context.Context, info *SnapshotInfo, specs []*snapshotSpec, tables map[snapshotKey]SnapshotTable, schema string) (*snapshotRestore, error) {
	if info.Separate || info.Main != common.DatabaseTypePostgreSQL || info.Log != common.DatabaseTypePostgreSQL {
		return nil, errors.New("在线还原需要主库和日志库共用同一 PostgreSQL 数据库")
	}
	main, err := openSnapshotSchemaDestination(ctx, schema)
	if err != nil {
		return nil, fmt.Errorf("主库: %w", err)
	}
	target := &snapshotRestore{main: main, log: main, tables: make(map[string]*snapshotRestoreTable)}
	ready := false
	defer func() {
		if !ready {
			target.close()
		}
	}()
	target.prepareTables(info, specs, tables)
	if err := target.createSnapshotTables(ctx); err != nil {
		return nil, err
	}
	ready = true
	return target, nil
}

func openSnapshotRestore(ctx context.Context, info *SnapshotInfo, specs []*snapshotSpec, tables map[snapshotKey]SnapshotTable, schema string) (*snapshotRestore, error) {
	if schema != "" {
		return openSnapshotSchemaRestore(ctx, info, specs, tables, schema)
	}
	mainDSN, logDSN := os.Getenv("SQL_DSN"), os.Getenv("LOG_SQL_DSN")
	if info.Separate != (logDSN != "") {
		return nil, errors.New("LOG_SQL_DSN 与快照的分库布局不匹配")
	}
	mainDialect, err := snapshotDialector(mainDSN, info.Main)
	if err != nil {
		return nil, err
	}
	var logDialect gorm.Dialector
	if info.Separate {
		logDialect, err = snapshotDialector(logDSN, info.Log)
		if err != nil {
			return nil, err
		}
	}
	main, err := openSnapshotDestination(ctx, mainDialect)
	if err != nil {
		return nil, fmt.Errorf("主库: %w", err)
	}
	target := &snapshotRestore{main: main, log: main, tables: make(map[string]*snapshotRestoreTable)}
	ready := false
	defer func() {
		if !ready {
			target.close()
		}
	}()
	// 两个 local 连接按项目契约都指向 SQLITE_PATH，只能持有一个写事务。
	if info.Separate && mainDSN != logDSN && !(info.Main == common.DatabaseTypeSQLite && info.Log == common.DatabaseTypeSQLite) {
		target.log, err = openSnapshotDestination(ctx, logDialect)
		if err != nil {
			return nil, fmt.Errorf("日志库: %w", err)
		}
	}
	// 先完成两个目标的空库检查，再进行任何 DDL。不同分段合并到一张物理表。
	target.prepareTables(info, specs, tables)
	if err := target.createSnapshotTables(ctx); err != nil {
		return nil, err
	}
	for _, model := range snapshotEmptyModels {
		if err := target.main.create(ctx, model, 0); err != nil {
			return nil, fmt.Errorf("创建空表 %T 失败: %w", model, sanitizeDBError(err))
		}
	}
	for _, dest := range []*snapshotDestination{target.main, target.log} {
		if dest.dialect != common.DatabaseTypeMySQL || dest.tx != nil {
			continue
		}
		dest.tx = dest.db.Begin()
		if dest.tx.Error != nil {
			return nil, sanitizeDBError(dest.tx.Error)
		}
		// 禁止非严格模式静默截断。显式写入的 0 主键必须保留原值。
		_, err = dest.tx.Statement.ConnPool.ExecContext(ctx, "SET SESSION sql_mode=CONCAT_WS(',',NULLIF(@@sql_mode,''),'STRICT_ALL_TABLES','NO_AUTO_VALUE_ON_ZERO')")
		if err != nil {
			return nil, sanitizeDBError(err)
		}
	}
	ready = true
	return target, nil
}

// RestoreDatabaseSnapshotIntoSchema 将恢复点写入已有 PostgreSQL 数据库的新 Schema，
// 由调用方在短暂维护窗口内把新表切换为当前表。它只创建快照表，保留目标库中
// 会话、备份配置、系统任务等运行数据表。
func RestoreDatabaseSnapshotIntoSchema(ctx context.Context, info *SnapshotInfo, load func(string) ([]byte, error), schema string) error {
	if strings.TrimSpace(schema) == "" {
		return errors.New("缺少在线还原目标 Schema")
	}
	if info == nil || load == nil {
		return errors.New("缺少数据库快照或块读取函数")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	specs, err := snapshotCatalog(info.Main, info.Log)
	if err != nil {
		return err
	}
	tables, err := info.validate(specs)
	if err != nil {
		return err
	}
	target, err := openSnapshotSchemaRestore(ctx, info, specs, tables, schema)
	if err != nil {
		return err
	}
	defer target.close()
	return readDatabaseSnapshotTables(ctx, info, specs, tables, load, target)
}

// 使用 CreateTable 而非站点初始化流程，避免配置种子、分组迁移和账号钩子抢占原主键。
// 所有引擎都要求表不存在；并发恢复即使同时通过前置检查也只有一个能成功建表。
func (dest *snapshotDestination) create(ctx context.Context, model any, sequence int64) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	db := dest.tx
	switch dest.dialect {
	case common.DatabaseTypeClickHouse:
		ddl := strings.Replace(clickHouseLogCreateTableSQL(0), "CREATE TABLE IF NOT EXISTS", "CREATE TABLE", 1)
		_, err := dest.pool.ExecContext(ctx, ddl)
		return err
	case common.DatabaseTypeMySQL:
		// MySQL 5.7 和部分 8.0 版本拒绝在 TEXT 上声明字面量默认值。
		// 只调整本次建表的私有元数据，恢复时显式绑定原有字段值。
		stmt := &gorm.Statement{DB: dest.db}
		if err := stmt.Parse(model); err != nil {
			return err
		}
		for _, field := range stmt.Schema.Fields {
			if field.DataType == "text" && field.HasDefaultValue && field.DefaultValueInterface == "" {
				field.HasDefaultValue = false
				defer func() { field.HasDefaultValue = true }()
			}
		}
		options := "ENGINE=InnoDB"
		if sequence > 0 {
			if sequence == math.MaxInt64 {
				return errors.New("自增序列已耗尽")
			}
			options += " AUTO_INCREMENT=" + strconv.FormatInt(sequence+1, 10)
		}
		db = dest.db.Set("gorm:table_options", options)
	case common.DatabaseTypeSQLite:
		// 当前 SQLite 方言把自增主键生成为普通 INTEGER PRIMARY KEY，无法保留
		// 过滤掉的最高编号。仅在本次恢复私有 GORM 缓存内为单列主键启用序列表。
		stmt := &gorm.Statement{DB: db}
		if err := stmt.Parse(model); err != nil {
			return err
		}
		field := stmt.Schema.PrioritizedPrimaryField
		if field != nil && field.AutoIncrement && len(stmt.Schema.PrimaryFields) == 1 {
			original := field.DataType
			field.DataType = "integer PRIMARY KEY AUTOINCREMENT"
			defer func() { field.DataType = original }()
		}
	}
	return db.Migrator().CreateTable(model)
}

func (target *snapshotRestore) write(ctx context.Context, s *snapshotSpec, rows [][]any) error {
	table := target.tables[s.name]
	cols := make([]string, len(s.columns))
	for i, name := range s.columns {
		cols[i] = s.quote(name)
	}
	prefix := "INSERT INTO " + s.quote(s.name) + " (" + strings.Join(cols, ",") + ")"
	if s.dialect == common.DatabaseTypeClickHouse {
		if err := table.dest.writeClickHouse(ctx, prefix, rows); err != nil {
			return sanitizeDBError(err)
		}
		table.rows += int64(len(rows))
		return nil
	}
	// 参数由驱动绑定，不走 GORM Create 的默认值填充、关联写入和时间钩子。
	limit := 4096
	if s.dialect == common.DatabaseTypeSQLite {
		limit = 900
	}
	for len(rows) > 0 {
		n := min(len(rows), max(1, limit/len(cols)))
		var query strings.Builder
		query.WriteString(prefix)
		query.WriteString(" VALUES ")
		params := make([]any, 0, n*len(cols))
		for i, row := range rows[:n] {
			if i > 0 {
				query.WriteByte(',')
			}
			query.WriteByte('(')
			for j, v := range row {
				if j > 0 {
					query.WriteByte(',')
				}
				params = append(params, v)
				query.WriteString(s.bind(len(params)))
			}
			query.WriteByte(')')
		}
		result, err := table.dest.tx.Statement.ConnPool.ExecContext(ctx, query.String(), params...)
		if err != nil {
			return sanitizeDBError(err)
		}
		affected, err := result.RowsAffected()
		if err != nil || affected != int64(n) {
			return errors.New("数据库写入行数与批次不符")
		}
		table.rows += affected
		rows = rows[n:]
	}
	return nil
}

// ClickHouse 的 database/sql 事务是单批发送接口；每批明确提交。已发送的批次
// 不能跨批回滚，失败后 logs 表仍在，空库检查会拒绝在原库重放。
func (dest *snapshotDestination) writeClickHouse(ctx context.Context, query string, rows [][]any) error {
	tx, err := dest.pool.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	stmt, err := tx.PrepareContext(ctx, query)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, row := range rows {
		if _, err := stmt.ExecContext(ctx, row...); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (table *snapshotRestoreTable) verify(ctx context.Context) error {
	s := table.spec
	reader := table.dest.db.Statement.ConnPool
	if table.dest.tx != nil {
		reader = table.dest.tx.Statement.ConnPool
	}
	var count int64
	if err := reader.QueryRowContext(ctx, "SELECT COUNT(*) FROM "+s.quote(s.name)).Scan(&count); err != nil {
		return err
	}
	if count != table.rows {
		return fmt.Errorf("预期写入 %d 行，实际 %d 行", table.rows, count)
	}
	if table.sequence == 0 {
		return nil
	}
	switch s.dialect {
	case common.DatabaseTypePostgreSQL:
		var last int64
		err := reader.QueryRowContext(ctx, "SELECT setval(pg_get_serial_sequence($1,$2)::regclass,$3,true)", s.quote(s.name), s.auto, table.sequence).Scan(&last)
		if err != nil {
			return err
		}
		if last != table.sequence {
			return errors.New("PostgreSQL 序列校准失败")
		}
	case common.DatabaseTypeSQLite:
		// 空表也可能有历史序号。sqlite_sequence.name 没有唯一索引，不能用 UPSERT。
		if _, err := reader.ExecContext(ctx, "UPDATE sqlite_sequence SET seq=? WHERE name=?", table.sequence, s.name); err != nil {
			return err
		}
		if _, err := reader.ExecContext(ctx, "INSERT INTO sqlite_sequence(name,seq) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name=?)", s.name, table.sequence, s.name); err != nil {
			return err
		}
	case common.DatabaseTypeMySQL:
		var next int64
		if err := reader.QueryRowContext(ctx, "SELECT AUTO_INCREMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?", s.name).Scan(&next); err != nil {
			return err
		}
		if next <= table.sequence {
			return errors.New("MySQL 自增序号未超过源库分配位置")
		}
	}
	return nil
}

func (target *snapshotRestore) finish(ctx context.Context) error {
	for _, table := range target.order {
		if err := table.verify(ctx); err != nil {
			return fmt.Errorf("恢复后核对 %s 失败: %w", table.spec.name, sanitizeDBError(err))
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	// 先提交独立日志库，再提交主库。若第二次提交异常，已提交库的非空检查
	// 会阻止不确定状态下继续写入。未提交的事务统一由 close 回滚。
	if target.log != target.main && target.log.tx != nil {
		if err := target.log.tx.Commit().Error; err != nil {
			return fmt.Errorf("提交日志库失败，请核对目标并改用全新空库: %w", sanitizeDBError(err))
		}
		target.log.tx = nil
	}
	if err := target.main.tx.Commit().Error; err != nil {
		return fmt.Errorf("提交主库失败，请核对目标并改用全新空库: %w", sanitizeDBError(err))
	}
	target.main.tx = nil
	return nil
}
