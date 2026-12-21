package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"
)

const (
	databaseCompactTask     = "database_compact"
	databaseCompactInterval = int64(24 * time.Hour / time.Second)
	databaseCompactMinBytes = int64(8 << 20)
	databaseCompactTimeout  = 2 * time.Hour
)

type databaseCompactResult struct {
	FreedBytes int64    `json:"freed_bytes"`
	Tables     []string `json:"tables"`
}

type databaseCompactTarget struct {
	table   model.DatabaseCleanupTable
	db      *gorm.DB
	dialect common.DatabaseType
	source  string
}

type pgRepackConnection struct {
	host     string
	port     uint16
	user     string
	database string
	Password string
	sslmode  string
}

func databaseCompactSupported() bool {
	return common.UsingMainDatabase(common.DatabaseTypePostgreSQL) || common.UsingLogDatabase(common.DatabaseTypePostgreSQL)
}

func databaseCompactTargets() []databaseCompactTarget {
	return []databaseCompactTarget{
		{table: model.CleanupLogs, db: model.LOG_DB, dialect: common.LogDatabaseType(), source: "log"},
		{table: model.CleanupTasks, db: model.DB, dialect: common.MainDatabaseType(), source: "main"},
		{table: model.CleanupMidjourneys, db: model.DB, dialect: common.MainDatabaseType(), source: "main"},
		{table: model.CleanupQuotaData, db: model.DB, dialect: common.MainDatabaseType(), source: "main"},
		{table: model.CleanupIPRecords, db: model.DB, dialect: common.MainDatabaseType(), source: "main"},
	}
}

func parsePgRepackConnection(dsn string) (pgRepackConnection, error) {
	cfg, err := pgconn.ParseConfig(dsn)
	if err != nil {
		return pgRepackConnection{}, errors.New("PostgreSQL 连接串格式无效")
	}
	conn := pgRepackConnection{
		host: cfg.Host, port: cfg.Port, user: cfg.User,
		database: cfg.Database, Password: cfg.Password, sslmode: pgDSNSSLMode(dsn),
	}
	if conn.port == 0 {
		conn.port = 5432
	}
	if conn.host == "" || conn.user == "" || conn.database == "" {
		return pgRepackConnection{}, errors.New("PostgreSQL 连接串缺少主机、用户名或数据库名")
	}
	return conn, nil
}

func pgDSNSSLMode(dsn string) string {
	trimmed := strings.TrimSpace(dsn)
	if strings.HasPrefix(trimmed, "postgres://") || strings.HasPrefix(trimmed, "postgresql://") {
		parsed, err := url.Parse(trimmed)
		if err != nil {
			return ""
		}
		return parsed.Query().Get("sslmode")
	}
	for _, field := range strings.Fields(trimmed) {
		key, value, ok := strings.Cut(field, "=")
		if ok && strings.EqualFold(key, "sslmode") {
			return strings.Trim(value, "'\"")
		}
	}
	return ""
}

func pgRepackConnectionForSource(source string) (pgRepackConnection, error) {
	envName := "SQL_DSN"
	if source == "log" && strings.TrimSpace(os.Getenv("LOG_SQL_DSN")) != "" {
		envName = "LOG_SQL_DSN"
	}
	dsn := strings.TrimSpace(os.Getenv(envName))
	if dsn == "" {
		return pgRepackConnection{}, fmt.Errorf("%s 未配置 PostgreSQL 连接串", envName)
	}
	return parsePgRepackConnection(dsn)
}

func pgRepackCommand(ctx context.Context, binary string, conn pgRepackConnection, table string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, binary,
		"-h", conn.host,
		"-p", strconv.Itoa(int(conn.port)),
		"-U", conn.user,
		"-d", conn.database,
		"-t", table,
		"-D",
		"-k",
	)
	env := make([]string, 0, len(os.Environ())+4)
	for _, item := range os.Environ() {
		key, _, _ := strings.Cut(item, "=")
		switch key {
		case "PGPASSWORD", "PGSSLMODE", "PGCONNECT_TIMEOUT", "PGAPPNAME":
			continue
		}
		env = append(env, item)
	}
	env = append(env,
		"PGPASSWORD="+conn.Password,
		"PGCONNECT_TIMEOUT=10",
		"PGAPPNAME=new-api-database-compact",
	)
	if conn.sslmode != "" {
		env = append(env, "PGSSLMODE="+conn.sslmode)
	}
	cmd.Env = env
	return cmd
}

func pgRepackReady(ctx context.Context, db *gorm.DB) error {
	var version string
	if err := db.WithContext(ctx).Raw("SELECT COALESCE((SELECT extversion FROM pg_extension WHERE extname = 'pg_repack'), '')").Scan(&version).Error; err != nil {
		return errors.New("无法读取 PostgreSQL 扩展信息")
	}
	if version == "" {
		return errors.New("PostgreSQL 尚未安装 pg_repack 扩展，请安装后重试")
	}
	if err := db.WithContext(ctx).Raw("SELECT repack.version()").Scan(&version).Error; err != nil {
		common.SysError("pg_repack 扩展不可用: " + err.Error())
		return errors.New("PostgreSQL 的 pg_repack 扩展不可用，请检查扩展文件是否已安装")
	}
	return nil
}

func postgresTableBytes(ctx context.Context, db *gorm.DB, table string) (int64, error) {
	var size int64
	err := db.WithContext(ctx).Raw("SELECT COALESCE(pg_total_relation_size(to_regclass(?)), -1)", table).Scan(&size).Error
	return size, err
}

func compactFailureMessage(err error, stderr string) string {
	detail := strings.TrimSpace(stderr)
	if runes := []rune(detail); len(runes) > 300 {
		detail = string(runes[:300])
	}
	if detail != "" {
		return detail
	}
	return err.Error()
}

func runDatabaseCompact(ctx context.Context) (databaseCompactResult, error) {
	result := databaseCompactResult{Tables: make([]string, 0)}
	if !databaseCompactSupported() {
		return result, errors.New("在线压缩目前仅支持 PostgreSQL 数据库")
	}
	binary, err := exec.LookPath("pg_repack")
	if err != nil {
		return result, errors.New("当前应用环境缺少 pg_repack 客户端")
	}
	checkedDBs := map[*gorm.DB]bool{}
	connections := map[string]pgRepackConnection{}
	var failures []string
	for _, target := range databaseCompactTargets() {
		if target.db == nil || target.dialect != common.DatabaseTypePostgreSQL {
			continue
		}
		size, err := postgresTableBytes(ctx, target.db, string(target.table))
		if err != nil {
			return result, fmt.Errorf("读取 %s 表占用失败: %w", target.table, err)
		}
		if size < databaseCompactMinBytes {
			continue
		}
		if !checkedDBs[target.db] {
			if err := pgRepackReady(ctx, target.db); err != nil {
				return result, err
			}
			checkedDBs[target.db] = true
		}
		conn, ok := connections[target.source]
		if !ok {
			conn, err = pgRepackConnectionForSource(target.source)
			if err != nil {
				return result, err
			}
			connections[target.source] = conn
		}
		cmd := pgRepackCommand(ctx, binary, conn, string(target.table))
		var stderr bytes.Buffer
		cmd.Stderr = &stderr
		if err := cmd.Run(); err != nil {
			failures = append(failures, fmt.Sprintf("%s: %s", target.table, compactFailureMessage(err, stderr.String())))
			continue
		}
		after, err := postgresTableBytes(ctx, target.db, string(target.table))
		if err != nil {
			failures = append(failures, fmt.Sprintf("%s: 读取压缩后占用失败", target.table))
			continue
		}
		if freed := size - after; freed > 0 {
			result.FreedBytes += freed
		}
		result.Tables = append(result.Tables, string(target.table))
	}
	if len(failures) > 0 {
		return result, fmt.Errorf("在线压缩未全部完成: %s", strings.Join(failures, "; "))
	}
	return result, nil
}

func saveDatabaseCompactResult(ctx context.Context, freed int64, message string) error {
	latest, err := model.LoadDatabaseManagement(ctx)
	if err != nil {
		return err
	}
	return model.UpdateDatabaseManagement(ctx, latest.Revision, map[string]any{
		"last_compact": time.Now().Unix(), "last_compacted": freed, "compact_error": message,
	})
}

func executeDatabaseCompact(ctx context.Context) (any, error) {
	runCtx, cancel := context.WithTimeout(ctx, databaseCompactTimeout)
	defer cancel()
	result, err := runDatabaseCompact(runCtx)
	message := ""
	if err != nil {
		message = err.Error()
	}
	if saveErr := saveDatabaseCompactResult(ctx, result.FreedBytes, message); saveErr != nil {
		return nil, saveErr
	}
	return result, err
}

func maybeScheduleDatabaseCompact(ctx context.Context, c model.DatabaseManagement, deleted int64, cleanupErr error) {
	if cleanupErr != nil || deleted <= 0 || !databaseCompactSupported() {
		return
	}
	if c.LastCompact != 0 && time.Now().Unix()-c.LastCompact < databaseCompactInterval {
		return
	}
	if _, _, err := EnqueueSystemTask(databaseCompactTask, databaseTaskInput{}); err != nil {
		common.SysError("数据库在线压缩任务入队失败: " + err.Error())
	}
}
