package model

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

// ExportDatabaseSnapshot 只在源库事务内读取并交给 emit 暂存原始块。上传和发布
// 由调用方在本函数成功返回后进行。未刷新的层完整继承上次的表和时间。
func ExportDatabaseSnapshot(ctx context.Context, previous *SnapshotInfo, daily, usage bool, summaryDays int, emit func([]byte) (string, error)) (*SnapshotInfo, error) {
	if DB == nil || LOG_DB == nil || emit == nil {
		return nil, errors.New("数据库或快照块写入函数未初始化")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	info := &SnapshotInfo{Main: common.MainDatabaseType(), Log: common.LogDatabaseType(), Separate: DB != LOG_DB}
	if string(info.Main) != DB.Dialector.Name() || string(info.Log) != LOG_DB.Dialector.Name() || !snapshotSQLType(info.Main) || (!snapshotSQLType(info.Log) && info.Log != common.DatabaseTypeClickHouse) {
		return nil, errors.New("当前数据库类型与连接不匹配")
	}
	specs, err := snapshotCatalog(info.Main, info.Log)
	if err != nil {
		return nil, err
	}
	var inherited map[snapshotKey]SnapshotTable
	if previous == nil || previous.Main != info.Main || previous.Log != info.Log || previous.Separate != info.Separate {
		daily, usage = true, true
	} else if !daily || !usage {
		inherited, err = previous.validate(specs)
		if err != nil {
			return nil, fmt.Errorf("无法继承上次快照: %w", err)
		}
		info.DailyAt, info.UsageAt = previous.DailyAt, previous.UsageAt
	}
	if daily && (summaryDays <= 0 || summaryDays > common.MaxLogRetentionDays) {
		return nil, errors.New("汇总保留天数无效")
	}
	main, err := beginSnapshotSource(ctx, DB, info.Main, "users")
	if err != nil {
		return nil, fmt.Errorf("打开主库只读快照失败: %w", err)
	}
	defer main.close()
	info.CreatedAt, info.LogAt = main.at, main.at
	logs := main
	if info.Separate {
		logs, err = beginSnapshotSource(ctx, LOG_DB, info.Log, "logs")
		if err != nil {
			return nil, fmt.Errorf("打开日志库只读快照失败: %w", err)
		}
		defer logs.close()
		info.LogAt = logs.at
	}
	if daily {
		info.DailyAt = info.CreatedAt
	}
	// 与恢复共用关联检查，在读视图内发现账务冲突，避免坏版本进入轮转。
	state := newSnapshotState(info)
	for _, spec := range specs {
		if spec.isLog() {
			continue
		}
		// 已删除渠道的最后一个引用消失时，刷新日更数据，防止沿用删除前的配置。
		if _, channel := spec.model.(*Channel); channel && !daily && spec.scope == snapshotCore {
			for _, id := range previous.MissingChannelIDs {
				if !state.channels[id] {
					daily = true
					info.DailyAt = info.CreatedAt
					break
				}
			}
		}
		if !daily && spec.scope == snapshotDaily {
			info.Tables = append(info.Tables, inherited[spec.snapshotKey])
			continue
		}
		encoder := &snapshotEncoder{spec: spec, table: spec.table(), emit: emit}
		if err := main.exportTable(ctx, encoder, state, daily, summaryDays); err != nil {
			return nil, fmt.Errorf("导出 %s/%s 失败: %w", spec.scope, spec.name, sanitizeDBError(err))
		}
		info.Tables = append(info.Tables, encoder.table)
		// 分组由每轮核心快照保存。分组变更时同步刷新引用分组的日更渠道和路由。
		if _, group := spec.model.(*Group); group && !daily && !slices.Equal(encoder.table.Blocks, inherited[spec.snapshotKey].Blocks) {
			daily = true
			info.DailyAt = info.CreatedAt
		}
	}
	info.MissingChannelIDs = state.missingChannels()
	// 独立库已经固定读视图，此时可提前释放主库，避免在扫描大日志时占用 WAL。
	if info.Separate {
		main.close()
	}
	if info.Log == common.DatabaseTypeClickHouse {
		info.LogAt = time.Now().Unix()
	}
	if usage {
		info.UsageAt = info.LogAt
	}
	core := &snapshotEncoder{spec: specs[len(specs)-2], emit: emit}
	core.table = core.spec.table()
	var window *snapshotEncoder
	if usage {
		window = &snapshotEncoder{spec: specs[len(specs)-1], emit: emit}
		window.table = window.spec.table()
	}
	if err := logs.exportLogs(ctx, core, window, &state.snapshotDependencies, info.LogAt); err != nil {
		return nil, fmt.Errorf("导出日志失败: %w", sanitizeDBError(err))
	}
	info.Tables = append(info.Tables, core.table)
	if window != nil {
		info.Tables = append(info.Tables, window.table)
	} else if info.UsageAt != 0 {
		info.Tables = append(info.Tables, inherited[snapshotKey{snapshotUsage, core.spec.name}])
	}
	if _, err := info.validate(specs); err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return info, nil
}

type snapshotQuery interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

type snapshotSource struct {
	snapshotQuery
	tx                *sql.Tx
	at                int64
	hasSQLiteSequence bool
}

func beginSnapshotSource(ctx context.Context, db *gorm.DB, dialect common.DatabaseType, first string) (*snapshotSource, error) {
	pool, err := db.DB()
	if err != nil {
		return nil, err
	}
	if dialect == common.DatabaseTypeClickHouse {
		return &snapshotSource{snapshotQuery: pool}, nil
	}
	options := &sql.TxOptions{ReadOnly: true}
	if dialect != common.DatabaseTypeSQLite {
		options.Isolation = sql.LevelRepeatableRead
	}
	tx, err := pool.BeginTx(ctx, options)
	if err != nil {
		return nil, sanitizeDBError(err)
	}
	src := &snapshotSource{snapshotQuery: tx, tx: tx, at: time.Now().Unix()}
	// MySQL 与 SQLite 到首个业务 SELECT 才固定读视图，分库时先后紧邻地打开两个视图。
	var marker int
	err = tx.QueryRowContext(ctx, "SELECT 1 FROM "+first+" LIMIT 1").Scan(&marker)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		src.close()
		return nil, sanitizeDBError(err)
	}
	if dialect == common.DatabaseTypeSQLite {
		err = tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence')").Scan(&src.hasSQLiteSequence)
		if err != nil {
			src.close()
			return nil, err
		}
	}
	return src, nil
}

func (src *snapshotSource) close() {
	if src.tx != nil {
		_ = src.tx.Rollback()
		src.tx = nil
	}
}

func (s *snapshotSpec) quote(name string) string {
	if s.dialect == common.DatabaseTypePostgreSQL {
		return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
	}
	return "`" + strings.ReplaceAll(name, "`", "``") + "`"
}

func (s *snapshotSpec) bind(index int) string {
	if s.dialect == common.DatabaseTypePostgreSQL {
		return "$" + strconv.Itoa(index)
	}
	return "?"
}

// 取整表最大值和数据库自身的分配位置中较高者。只看导出行会复用清理过的日志、
// 已完成任务或硬删除账户的编号。PostgreSQL 序列不受 MVCC 约束，只允许向前跳号。
func (src *snapshotSource) sequence(ctx context.Context, s *snapshotSpec) (int64, error) {
	if s.auto == "" {
		return 0, nil
	}
	var highest int64
	query := "SELECT COALESCE(MAX(" + s.quote(s.auto) + "),0) FROM " + s.quote(s.name)
	if err := src.QueryRowContext(ctx, query).Scan(&highest); err != nil {
		return 0, err
	}
	var allocated sql.NullInt64
	var err error
	switch s.dialect {
	case common.DatabaseTypeSQLite:
		if src.hasSQLiteSequence {
			err = src.QueryRowContext(ctx, "SELECT MAX(seq) FROM sqlite_sequence WHERE name=?", s.name).Scan(&allocated)
		}
	case common.DatabaseTypeMySQL:
		err = src.QueryRowContext(ctx, "SELECT AUTO_INCREMENT-1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?", s.name).Scan(&allocated)
	case common.DatabaseTypePostgreSQL:
		// pg_get_serial_sequence 会返回正确转义且带 schema 的标识符，兼容 9.6。
		var sequence sql.NullString
		err = src.QueryRowContext(ctx, "SELECT pg_get_serial_sequence($1,$2)", s.quote(s.name), s.auto).Scan(&sequence)
		if err == nil && sequence.Valid {
			err = src.QueryRowContext(ctx, "SELECT CASE WHEN is_called THEN last_value ELSE last_value-1 END FROM "+sequence.String).Scan(&allocated)
		}
	}
	if err != nil {
		return 0, err
	}
	return max(0, highest, allocated.Int64), nil
}

// SQLite 表可能由旧版手写 DDL 创建。仅为已知新增列提供与迁移一致的默认值，
// 其他缺列必须中止，不能静默地用零值填补资金字段。
func (src *snapshotSource) projection(ctx context.Context, s *snapshotSpec) (string, map[string]bool, error) {
	var existing map[string]bool
	if s.dialect == common.DatabaseTypeSQLite {
		existing = make(map[string]bool)
		rows, err := src.QueryContext(ctx, "SELECT name FROM pragma_table_info(?)", s.name)
		if err != nil {
			return "", nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var name string
			if err := rows.Scan(&name); err != nil {
				return "", nil, err
			}
			existing[strings.ToLower(name)] = true
		}
		if err := rows.Err(); err != nil {
			return "", nil, err
		}
	}
	projection := make([]string, len(s.columns))
	for i, name := range s.columns {
		expr := s.quote(name)
		field := s.fields[i]
		switch s.dialect {
		case common.DatabaseTypeSQLite:
			// 一元 + 不改变存储类型，并阻止驱动把历史 DATETIME 文本自动解析为时间。
			if field.GORMDataType == schema.Time {
				expr = "+" + expr
			}
			if !existing[name] {
				switch s.name + "." + name {
				case "logs.idempotency_key":
					expr = "NULL"
				case "tasks.refund_reconciliation_state", "subscription_plans.downgrade_group", "subscription_plans.waffo_pancake_product_id":
					expr = "''"
				case "subscription_plans.allow_balance_pay", "subscription_plans.allow_wallet_overflow":
					expr = "1"
				default:
					return "", nil, fmt.Errorf("SQLite 缺少列 %s.%s", s.name, name)
				}
			}
		case common.DatabaseTypePostgreSQL:
			// pgx 简单协议把 []byte 当作 bytea；JSON 要以原始文本传回 json/jsonb。
			if field.DataType == "json" || field.DataType == "jsonb" {
				expr = "CAST(" + expr + " AS TEXT)"
			}
		case common.DatabaseTypeMySQL:
			if field.GORMDataType == schema.Time {
				expr = "CAST(" + expr + " AS CHAR)"
			}
		}
		projection[i] = expr
	}
	return strings.Join(projection, ","), existing, nil
}

func (src *snapshotSource) scan(ctx context.Context, s *snapshotSpec, query string, args []any, visit func(snapshotRow) error) error {
	rows, err := src.QueryContext(ctx, query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	row := snapshotRow{s, make([]any, len(s.columns))}
	pointers := make([]any, len(row.values))
	for i := range pointers {
		pointers[i] = &row.values[i]
	}
	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := rows.Scan(pointers...); err != nil {
			return err
		}
		if s.dialect == common.DatabaseTypeMySQL {
			// MySQL 有无绑定参数时分别使用二进制和文本协议。统一整数的表示，
			// 避免仅因本轮刷新了消费窗口就改变资金日志的块摘要。
			for i, field := range s.fields {
				data, ok := row.values[i].([]byte)
				if !ok {
					continue
				}
				switch field.GORMDataType {
				case schema.Int, schema.Uint, schema.Bool:
					if n, err := strconv.ParseInt(string(data), 10, 64); err == nil {
						row.values[i] = n
					}
				}
				if field.DataType == "json" {
					row.values[i] = string(data)
				}
			}
		}
		if err := visit(row); err != nil {
			return err
		}
	}
	return rows.Err()
}

// 快速迁移的旧库可能从未启用过权限模块。只接受确实不存在的权限表，
// 已存在但不可读的数据必须报错，由管理员核对授权。
func (src *snapshotSource) hasPermissionTable(ctx context.Context, s *snapshotSpec) (bool, error) {
	var query string
	switch s.dialect {
	case common.DatabaseTypeSQLite:
		query = "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?"
	case common.DatabaseTypeMySQL:
		query = "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?"
	case common.DatabaseTypePostgreSQL:
		query = "SELECT COUNT(*) FROM pg_class WHERE oid=to_regclass($1)"
	}
	var count int
	err := src.QueryRowContext(ctx, query, s.name).Scan(&count)
	return count > 0, err
}

func (src *snapshotSource) exportTable(ctx context.Context, out *snapshotEncoder, state *snapshotState, daily bool, summaryDays int) error {
	s := out.spec
	var filter string
	var args []any
	var selected map[int64]bool
	idColumn := "id"
	switch s.model.(type) {
	case *AuthzRole, *CasbinRule:
		exists, err := src.hasPermissionTable(ctx, s)
		if err != nil || !exists {
			return err
		}
	case *QuotaData:
		out.table.SummaryDays = summaryDays
		filter = "created_at BETWEEN " + s.bind(1) + " AND " + s.bind(2)
		args = []any{src.at - int64(summaryDays)*snapshotDay, src.at}
	case *Task, *Midjourney:
		filter = "(status IS NULL OR status NOT IN ('SUCCESS','FAILURE') OR (status='FAILURE' AND (quota IS NULL OR quota<>0)))"
	case *Channel, *ChannelGroupBinding, *Ability, *Vendor:
		if s.scope == snapshotCore {
			// 本次已经完整读取当日渠道。
			if daily {
				return nil
			}
			selected = state.channels
			switch s.model.(type) {
			case *ChannelGroupBinding, *Ability:
				idColumn = "channel_id"
			case *Vendor:
				selected = state.vendors
			}
			if len(selected) == 0 {
				return nil
			}
			// 超过单次绑定限制时在扫描回调内筛选，以免拆批打乱主键顺序。
			if len(selected) <= 500 {
				binds := make([]string, 0, len(selected))
				for id := range selected {
					args = append(args, id)
					binds = append(binds, s.bind(len(args)))
				}
				filter = s.quote(idColumn) + " IN (" + strings.Join(binds, ",") + ")"
			}
		}
	}
	projection, existing, err := src.projection(ctx, s)
	if err != nil {
		return err
	}
	if _, task := s.model.(*Task); task {
		if existing == nil || existing["refund_reconciliation_state"] {
			filter += " OR refund_reconciliation_state<>''"
		}
		cast := "TEXT"
		if s.dialect == common.DatabaseTypeMySQL {
			cast = "CHAR"
		}
		filter += " OR CAST(private_data AS " + cast + ") LIKE '%refund_reconciliation%' OR CAST(private_data AS " + cast + ") LIKE '%settlement_pending%'"
	}
	out.table.Sequence, err = src.sequence(ctx, s)
	if err != nil {
		return err
	}
	query := "SELECT " + projection + " FROM " + s.quote(s.name)
	if filter != "" {
		query += " WHERE " + filter
	}
	order := make([]string, len(s.primary))
	for i, column := range s.primary {
		order[i] = s.quote(column)
	}
	query += " ORDER BY " + strings.Join(order, ",")
	err = src.scan(ctx, s, query, args, func(r snapshotRow) error {
		if selected != nil && !selected[r.number(idColumn)] {
			return nil
		}
		switch s.model.(type) {
		case *TokenGroupBinding, *TokenPromptBinding:
			// 永久删除用户时会硬删令牌，历史库可能仍有对应的孤立绑定。
			if !state.ids["Token"][r.number("token_id")] {
				return nil
			}
		case *ChannelGroupBinding, *Ability:
			if !state.ids["Channel"][r.number("channel_id")] {
				return nil
			}
		case *Option:
			if snapshotOptionScope(r.text("key")) != s.scope {
				return nil
			}
		case *Task, *Midjourney:
			if !r.pendingTask() {
				return nil
			}
		}
		keep, err := state.accept(r, summaryDays, nil)
		if err != nil || !keep {
			return err
		}
		return out.append(r)
	})
	if err != nil {
		return err
	}
	return out.flush()
}

// 一条有序 SELECT 同时分流两种日志。尤其是 ClickHouse，两个独立查询之间没有
// 可重复读事务。跨库请求 ID 全部通过驱动绑定，积压过多时回退到逐行精确匹配。
func (src *snapshotSource) exportLogs(ctx context.Context, core, window *snapshotEncoder, deps *snapshotDependencies, at int64) error {
	s := core.spec
	projection, _, err := src.projection(ctx, s)
	if err != nil {
		return err
	}
	core.table.Sequence, err = src.sequence(ctx, s)
	if err != nil {
		return err
	}
	var args []any
	kind := s.quote("type")
	filter := fmt.Sprintf("(%s NOT IN (%d,%d,%d) OR %s IS NULL) OR (%s=%d AND other LIKE '%%settlement_pending%%')", kind, LogTypeLogin, LogTypeError, LogTypeConsume, kind, kind, LogTypeError)
	if window != nil {
		window.table.Sequence = core.table.Sequence
		filter += fmt.Sprintf(" OR (%s=%d AND created_at BETWEEN %s AND %s)", kind, LogTypeConsume, s.bind(1), s.bind(2))
		args = append(args, at-snapshotDay, at)
	}
	if len(deps.charges) > 0 {
		filter += fmt.Sprintf(" OR (%s=%d AND quota>0", kind, LogTypeConsume)
		if len(deps.charges) <= 500 {
			ids := make([]string, 0, len(deps.charges))
			for key := range deps.charges {
				ids = append(ids, key.request)
			}
			slices.Sort(ids)
			var binds []string
			for _, id := range slices.Compact(ids) {
				args = append(args, id)
				binds = append(binds, s.bind(len(args)))
			}
			filter += " AND request_id IN (" + strings.Join(binds, ",") + ")"
		} else {
			// 未结任务多时仍可利用时间索引。早于最早提交的消费不会成为本轮凭证。
			earliest := at
			for _, submitted := range deps.charges {
				earliest = min(earliest, submitted)
			}
			if earliest > 0 {
				args = append(args, earliest)
				filter += " AND created_at >= " + s.bind(len(args))
			}
		}
		filter += ")"
	}
	order := s.quote("id")
	if s.dialect == common.DatabaseTypeClickHouse {
		order = "created_at,request_id,cityHash64(tuple(" + projection + "))"
	}
	query := "SELECT " + projection + " FROM " + s.quote(s.name) + " WHERE " + filter + " ORDER BY " + order
	err = src.scan(ctx, s, query, args, func(r snapshotRow) error {
		var out *snapshotEncoder
		switch deps.logScope(r, at) {
		case snapshotCore:
			out = core
		case snapshotUsage:
			out = window
		}
		if out == nil {
			return nil
		}
		metadata := r.text("other")
		clean, err := snapshotLogMetadata(metadata)
		if err != nil {
			return err
		}
		if metadata != clean {
			if err := r.set("other", clean); err != nil {
				return err
			}
		}
		// 未结扣款既是结算凭证，也是当日消费。下次核心快照结清后仍由窗口保留，
		// 两段重叠的行在恢复时由 acceptLog 按扣款内容和次数消重。
		if window != nil && out == core && r.number("type") == LogTypeConsume && r.number("created_at") >= at-snapshotDay && r.number("created_at") <= at {
			if err := window.append(r); err != nil {
				return err
			}
		}
		return out.append(r)
	})
	if err != nil {
		return err
	}
	if err := core.flush(); err != nil {
		return err
	}
	if window != nil {
		return window.flush()
	}
	return nil
}
