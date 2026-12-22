package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"
)

const (
	databaseCompactTask          = "database_compact"
	databaseMaintenanceActiveKey = model.DatabaseMaintenanceActiveKey
	databaseCompactInterval      = int64(24 * time.Hour / time.Second)
	databaseCompactMinBytes      = int64(8 << 20)
	databaseCompactTimeout       = 2 * time.Hour
	databaseCompactStopGrace     = 30 * time.Second
	databaseCompactStderrLimit   = 4096
	databaseCompactWaitSeconds   = 300
	databaseCompactMaxAttempts   = 3
)

var databaseCompactRetryDelay = 10 * time.Second

var (
	pgPasswordAssignmentPattern = regexp.MustCompile(`(?i)(password\s*=\s*)('(?:\\.|[^'])*'|\S+)`)
	pgURLPasswordPattern        = regexp.MustCompile(`(?i)(postgres(?:ql)?://[^:/@\s]+:)[^@\s]+@`)
)

type databaseCompactResult struct {
	FreedBytes int64    `json:"freed_bytes"`
	Tables     []string `json:"tables"`
	Failed     []string `json:"failed,omitempty"`
	Skipped    string   `json:"skipped,omitempty"`
}

type databaseCompactTarget struct {
	table   model.DatabaseCleanupTable
	db      *gorm.DB
	dialect common.DatabaseType
	source  string
}

type pgRepackDSN struct {
	sanitized string
	password  string
}

type pgTableIdentity struct {
	OID       int64
	Schema    string
	Name      string
	Qualified string
	Bytes     int64
}

type limitedBuffer struct {
	buf            bytes.Buffer
	limit          int
	markers        []string
	tail           string
	matched        bool
	matchedContext string
	invalidIndex   bool
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if len(b.markers) > 0 {
		combined := b.tail + string(p)
		if strings.Contains(combined, "Invalid index:") {
			b.invalidIndex = true
		}
		if !b.matched {
			for _, marker := range b.markers {
				if index := strings.Index(combined, marker); index >= 0 {
					b.matched = true
					runes := []rune(combined)
					markerStart := len([]rune(combined[:index]))
					start := max(0, markerStart-100)
					end := min(len(runes), markerStart+len([]rune(marker))+200)
					b.matchedContext = string(runes[start:end])
					break
				}
			}
		}
		if len(combined) > 64 {
			combined = combined[len(combined)-64:]
		}
		b.tail = combined
	}
	if b.limit > 0 {
		if remaining := b.limit - b.buf.Len(); remaining > 0 {
			if len(p) > remaining {
				b.buf.Write(p[:remaining])
			} else {
				b.buf.Write(p)
			}
		}
	}
	return len(p), nil
}

func (b *limitedBuffer) String() string {
	return b.buf.String()
}

func (b *limitedBuffer) Matched() bool {
	return b.matched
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

func quotePgIdentifier(identifier string) string {
	return `"` + strings.ReplaceAll(identifier, `"`, `""`) + `"`
}

func quotePgTable(schema, table string) string {
	return quotePgIdentifier(schema) + "." + quotePgIdentifier(table)
}

type dsnPair struct {
	key   string
	value string
}

func parseKeywordDSN(input string) ([]dsnPair, error) {
	var pairs []dsnPair
	isSpace := func(c byte) bool { return c == ' ' || c == '\t' || c == '\r' || c == '\n' }
	for i := 0; i < len(input); {
		for i < len(input) && isSpace(input[i]) {
			i++
		}
		if i >= len(input) {
			break
		}
		start := i
		for i < len(input) && input[i] != '=' && !isSpace(input[i]) {
			i++
		}
		if i == start {
			return nil, errors.New("PostgreSQL 连接串格式无效")
		}
		key := input[start:i]
		for i < len(input) && isSpace(input[i]) {
			i++
		}
		if i >= len(input) || input[i] != '=' {
			return nil, errors.New("PostgreSQL 连接串格式无效")
		}
		i++
		for i < len(input) && isSpace(input[i]) {
			i++
		}
		var value strings.Builder
		if i < len(input) && input[i] == '\'' {
			i++
			closed := false
			for i < len(input) {
				ch := input[i]
				i++
				if ch == '\\' {
					if i >= len(input) {
						return nil, errors.New("PostgreSQL 连接串格式无效")
					}
					value.WriteByte(input[i])
					i++
					continue
				}
				if ch == '\'' {
					closed = true
					break
				}
				value.WriteByte(ch)
			}
			if !closed {
				return nil, errors.New("PostgreSQL 连接串格式无效")
			}
		} else {
			for i < len(input) && !isSpace(input[i]) {
				value.WriteByte(input[i])
				i++
			}
		}
		if i < len(input) && !isSpace(input[i]) {
			return nil, errors.New("PostgreSQL 连接串格式无效")
		}
		pairs = append(pairs, dsnPair{key: key, value: value.String()})
	}
	if len(pairs) == 0 {
		return nil, errors.New("PostgreSQL 连接串格式无效")
	}
	return pairs, nil
}

func quoteDSNValue(value string) string {
	if value == "" {
		return "''"
	}
	if !strings.ContainsAny(value, " \t\r\n'\\") {
		return value
	}
	escaped := strings.ReplaceAll(value, `\`, `\\`)
	escaped = strings.ReplaceAll(escaped, `'`, `\'`)
	return "'" + escaped + "'"
}

var libpqConnectionKeys = map[string]struct{}{
	"host": {}, "hostaddr": {}, "port": {}, "dbname": {}, "user": {}, "passfile": {},
	"channel_binding": {}, "connect_timeout": {}, "client_encoding": {}, "options": {},
	"application_name": {}, "fallback_application_name": {}, "keepalives": {},
	"keepalives_idle": {}, "keepalives_interval": {}, "keepalives_count": {},
	"tcp_user_timeout": {}, "sslmode": {}, "requiressl": {}, "sslcompression": {},
	"sslcert": {}, "sslkey": {}, "sslrootcert": {}, "sslcrl": {}, "sslsni": {},
	"requirepeer": {}, "ssl_min_protocol_version": {}, "ssl_max_protocol_version": {},
	"krbsrvname": {}, "gsslib": {}, "service": {},
	"target_session_attrs": {}, "load_balance_hosts": {},
}

var unsupportedLibpqParams = map[string]string{
	"servicefile":          "请改用 PGSERVICEFILE 环境变量",
	"sslnegotiation":       "当前 pg_repack 客户端不支持该参数",
	"krbspn":               "当前 pg_repack 客户端不支持该参数",
	"min_protocol_version": "当前 pg_repack 客户端不支持该参数",
	"max_protocol_version": "当前 pg_repack 客户端不支持该参数",
}

func normalizePgDSNKey(key string) string {
	key = strings.ToLower(strings.TrimSpace(key))
	if key == "database" {
		return "dbname"
	}
	return key
}

func parsePgURLHosts(hostList string) ([]string, []string, error) {
	var hosts, ports []string
	hasPort, hasNoPort := false, false
	for _, entry := range strings.Split(hostList, ",") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if strings.HasPrefix(entry, "[") {
			if strings.HasSuffix(entry, "]") {
				hosts = append(hosts, strings.Trim(entry, "[]"))
				hasNoPort = true
				continue
			}
			host, port, err := net.SplitHostPort(entry)
			if err != nil {
				return nil, nil, errors.New("PostgreSQL 连接串主机格式无效")
			}
			hosts = append(hosts, host)
			if port == "" {
				hasNoPort = true
			} else {
				ports = append(ports, port)
				hasPort = true
			}
			continue
		}
		if strings.Count(entry, ":") == 1 {
			host, port, err := net.SplitHostPort(entry)
			if err != nil {
				return nil, nil, errors.New("PostgreSQL 连接串主机格式无效")
			}
			hosts = append(hosts, host)
			if port == "" {
				hasNoPort = true
			} else {
				ports = append(ports, port)
				hasPort = true
			}
			continue
		}
		hosts = append(hosts, entry)
		hasNoPort = true
	}
	if hasPort && hasNoPort {
		return nil, nil, errors.New("PostgreSQL 连接串端口配置无效")
	}
	return hosts, ports, nil
}

func sanitizePgRepackDSN(dsn string) (map[string]string, string, error) {
	trimmed := strings.TrimSpace(dsn)
	settings := map[string]string{}
	secret := ""
	add := func(key, value string) error {
		if _, exists := settings[key]; exists {
			return errors.New("PostgreSQL 连接串包含重复参数")
		}
		settings[key] = value
		return nil
	}
	if strings.HasPrefix(trimmed, "postgres://") || strings.HasPrefix(trimmed, "postgresql://") {
		parsed, err := url.Parse(trimmed)
		if err != nil {
			return nil, "", errors.New("PostgreSQL 连接串格式无效")
		}
		if parsed.User != nil {
			if user := parsed.User.Username(); user != "" {
				settings["user"] = user
			}
			if pw, ok := parsed.User.Password(); ok {
				secret = pw
			}
		}
		if parsed.Host != "" {
			hosts, ports, err := parsePgURLHosts(parsed.Host)
			if err != nil {
				return nil, "", err
			}
			if len(hosts) > 0 {
				settings["host"] = strings.Join(hosts, ",")
			}
			if len(ports) > 0 {
				settings["port"] = strings.Join(ports, ",")
			}
		}
		if dbName := strings.TrimPrefix(parsed.Path, "/"); dbName != "" {
			settings["dbname"] = dbName
		}
		if parsed.RawQuery != "" {
			query, err := url.ParseQuery(parsed.RawQuery)
			if err != nil {
				return nil, "", errors.New("PostgreSQL 连接串格式无效")
			}
			for rawKey, values := range query {
				if len(values) != 1 {
					return nil, "", errors.New("PostgreSQL 连接串包含重复参数")
				}
				key := normalizePgDSNKey(rawKey)
				value := values[0]
				if key == "sslpassword" {
					return nil, "", errors.New("PostgreSQL 连接串包含 sslpassword，暂不支持在线压缩")
				}
				if key == "password" {
					if secret != "" {
						return nil, "", errors.New("PostgreSQL 连接串包含重复参数")
					}
					secret = value
					continue
				}
				if reason, unsupported := unsupportedLibpqParams[key]; unsupported {
					return nil, "", fmt.Errorf("PostgreSQL 连接串参数 %s 暂不支持在线压缩（%s）", key, reason)
				}
				if _, ok := libpqConnectionKeys[key]; !ok {
					continue
				}
				if err := add(key, value); err != nil {
					return nil, "", err
				}
			}
		}
		return settings, secret, nil
	}
	pairs, err := parseKeywordDSN(trimmed)
	if err != nil {
		return nil, "", err
	}
	seen := map[string]bool{}
	for _, pair := range pairs {
		key := normalizePgDSNKey(pair.key)
		if key == "" || seen[key] {
			return nil, "", errors.New("PostgreSQL 连接串包含重复参数")
		}
		seen[key] = true
		if key == "sslpassword" {
			return nil, "", errors.New("PostgreSQL 连接串包含 sslpassword，暂不支持在线压缩")
		}
		if key == "password" {
			secret = pair.value
			continue
		}
		if reason, unsupported := unsupportedLibpqParams[key]; unsupported {
			return nil, "", fmt.Errorf("PostgreSQL 连接串参数 %s 暂不支持在线压缩（%s）", key, reason)
		}
		if _, ok := libpqConnectionKeys[key]; !ok {
			continue
		}
		settings[key] = pair.value
	}
	return settings, secret, nil
}

func parsePgRepackDSN(dsn string) (pgRepackDSN, error) {
	cfg, err := pgconn.ParseConfig(dsn)
	if err != nil {
		return pgRepackDSN{}, errors.New("PostgreSQL 连接串格式无效")
	}
	if cfg.Host == "" || cfg.User == "" || cfg.Database == "" {
		return pgRepackDSN{}, errors.New("PostgreSQL 连接串缺少主机、用户名或数据库名")
	}
	settings, dsnPassword, err := sanitizePgRepackDSN(dsn)
	if err != nil {
		return pgRepackDSN{}, err
	}
	if len(settings) == 0 {
		return pgRepackDSN{}, errors.New("PostgreSQL 连接串没有可用的 libpq 连接参数")
	}
	keys := make([]string, 0, len(settings))
	for key := range settings {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		parts = append(parts, key+"="+quoteDSNValue(settings[key]))
	}
	password := cfg.Password
	if dsnPassword != "" {
		password = dsnPassword
	}
	return pgRepackDSN{sanitized: strings.Join(parts, " "), password: password}, nil
}

func pgRepackDSNForSource(source string) (pgRepackDSN, error) {
	for _, name := range []string{"PGSSLPASSWORD", "PGSSLNEGOTIATION", "PGMINPROTOCOLVERSION", "PGMAXPROTOCOLVERSION"} {
		if strings.TrimSpace(os.Getenv(name)) != "" {
			return pgRepackDSN{}, fmt.Errorf("环境变量 %s 暂不支持在线压缩", name)
		}
	}
	envName := "SQL_DSN"
	if source == "log" && strings.TrimSpace(os.Getenv("LOG_SQL_DSN")) != "" {
		envName = "LOG_SQL_DSN"
	}
	dsn := strings.TrimSpace(os.Getenv(envName))
	if dsn == "" {
		return pgRepackDSN{}, fmt.Errorf("%s 未配置 PostgreSQL 连接串", envName)
	}
	parsed, err := parsePgRepackDSN(dsn)
	if err != nil {
		return pgRepackDSN{}, err
	}
	return parsed, nil
}

func pgRepackEnv(password string) []string {
	keep := map[string]bool{
		"PATH": true, "HOME": true, "TMPDIR": true, "TEMP": true, "TMP": true,
		"LANG": true, "LC_ALL": true, "LC_CTYPE": true, "TZ": true,
		"SSL_CERT_FILE": true, "SSL_CERT_DIR": true,
	}
	pgKeep := map[string]bool{
		"PGHOST": true, "PGPORT": true, "PGDATABASE": true, "PGUSER": true,
		"PGPASSFILE": true, "PGSSLMODE": true, "PGSSLKEY": true, "PGSSLCERT": true,
		"PGSSLSNI": true, "PGSSLROOTCERT": true, "PGTARGETSESSIONATTRS": true,
		"PGSERVICE": true, "PGSERVICEFILE": true, "PGOPTIONS": true,
	}
	env := make([]string, 0, 24)
	for _, item := range os.Environ() {
		key, _, _ := strings.Cut(item, "=")
		if keep[key] || pgKeep[key] {
			env = append(env, item)
		}
	}
	env = append(env,
		"PGPASSWORD="+password,
		"PGCONNECT_TIMEOUT=10",
		"PGAPPNAME=new-api-database-compact",
	)
	return env
}

func pgRepackCommand(ctx context.Context, binary string, dsn pgRepackDSN, table string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, binary, "-d", dsn.sanitized, "-t", table, "-D", "-k", "-T", strconv.Itoa(databaseCompactWaitSeconds))
	cmd.Env = pgRepackEnv(dsn.password)
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return nil
		}
		return cmd.Process.Signal(os.Interrupt)
	}
	cmd.WaitDelay = databaseCompactStopGrace
	return cmd
}

// 自动清理删除大量日志后，autovacuum 可能长时间持有 ShareUpdateExclusiveLock，
// 与 pg_repack 所需的 AccessExclusiveLock 冲突。取消这一轮 autovacuum 是安全的，
// pg_repack 会在重建结束时重新分析表；普通业务连接仍由等待和重试处理，不主动终止。
func cancelAutovacuumForTable(ctx context.Context, db *gorm.DB, identity *pgTableIdentity) {
	var serverVersion int
	if err := db.WithContext(ctx).Raw("SELECT current_setting('server_version_num')::int").Scan(&serverVersion).Error; err != nil || serverVersion < 120000 {
		return
	}
	var pids []int64
	err := db.WithContext(ctx).Raw(
		`SELECT a.pid FROM pg_stat_progress_vacuum p
		 JOIN pg_stat_activity a ON a.pid = p.pid
		 WHERE p.datname = current_database() AND p.relid = ?::oid AND a.query LIKE 'autovacuum:%'`,
		identity.OID,
	).Scan(&pids).Error
	if err != nil {
		return
	}
	for _, pid := range pids {
		var cancelled bool
		if err := db.WithContext(ctx).Raw("SELECT pg_cancel_backend(?)", pid).Scan(&cancelled).Error; err == nil && cancelled {
			common.SysLog(fmt.Sprintf("数据库在线压缩已取消冲突的自动清理进程，表=%s", identity.Name))
		}
	}
}

func compactFailureRetryable(runErr error, output *limitedBuffer) bool {
	if output != nil && (output.invalidIndex || strings.Contains(output.String(), "Invalid index:") || strings.Contains(output.matchedContext, "Invalid index:")) {
		return false
	}
	var parts []string
	if runErr != nil {
		parts = append(parts, runErr.Error())
	}
	if output != nil {
		parts = append(parts, output.String(), output.matchedContext)
	}
	text := strings.ToLower(strings.Join(parts, "\n"))
	return strings.Contains(text, "timed out") ||
		strings.Contains(text, "timeout") ||
		strings.Contains(text, "skipping repack ") ||
		strings.Contains(text, "lock timeout") ||
		strings.Contains(text, "could not obtain lock")
}

func waitDatabaseCompactRetry(ctx context.Context) error {
	timer := time.NewTimer(databaseCompactRetryDelay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func parsePgRepackVersion(output string) (string, error) {
	fields := strings.Fields(strings.TrimSpace(output))
	if len(fields) < 2 || fields[0] != "pg_repack" {
		return "", errors.New("无法识别 pg_repack 版本")
	}
	return fields[1], nil
}

func pgRepackClientVersion(ctx context.Context, binary string) (string, error) {
	cmd := exec.CommandContext(ctx, binary, "--version")
	cmd.Env = []string{"PATH=" + os.Getenv("PATH")}
	output, err := cmd.Output()
	if err != nil {
		return "", errors.New("无法执行 pg_repack 客户端")
	}
	return parsePgRepackVersion(string(output))
}

func pgRepackReady(ctx context.Context, db *gorm.DB, binary, clientVersion string) error {
	var extVersion string
	if err := db.WithContext(ctx).Raw("SELECT COALESCE((SELECT extversion FROM pg_extension WHERE extname = 'pg_repack'), '')").Scan(&extVersion).Error; err != nil {
		return errors.New("无法读取 PostgreSQL 扩展信息")
	}
	if extVersion == "" {
		return errors.New("PostgreSQL 尚未安装 pg_repack 扩展，请安装后重试")
	}
	var libraryVersion string
	if err := db.WithContext(ctx).Raw("SELECT repack.version()").Scan(&libraryVersion).Error; err != nil {
		common.SysError("pg_repack 扩展不可用: " + err.Error())
		return errors.New("PostgreSQL 的 pg_repack 扩展不可用，请检查扩展文件是否已安装")
	}
	serverVersion, err := parsePgRepackVersion(libraryVersion)
	if err != nil {
		return errors.New("无法识别 PostgreSQL 的 pg_repack 扩展版本")
	}
	if serverVersion != extVersion {
		return fmt.Errorf("pg_repack 版本不一致（扩展目录 %s，服务端库 %s）", extVersion, serverVersion)
	}
	if clientVersion == "" {
		cmd := exec.CommandContext(ctx, binary, "--version")
		cmd.Env = []string{"PATH=" + os.Getenv("PATH")}
		output, err := cmd.Output()
		if err != nil {
			return errors.New("无法执行 pg_repack 客户端")
		}
		clientVersion, err = parsePgRepackVersion(string(output))
		if err != nil {
			return err
		}
	}
	if clientVersion != extVersion {
		return fmt.Errorf("pg_repack 版本不一致（客户端 %s，扩展 %s）", clientVersion, extVersion)
	}
	return nil
}

func postgresTableIdentity(ctx context.Context, db *gorm.DB, table string) (*pgTableIdentity, error) {
	var row struct {
		OID    int64  `gorm:"column:oid"`
		Schema string `gorm:"column:schema_name"`
		Name   string `gorm:"column:table_name"`
		Bytes  int64  `gorm:"column:bytes"`
	}
	err := db.WithContext(ctx).Raw(`SELECT c.oid::bigint AS oid, n.nspname AS schema_name, c.relname AS table_name,
		COALESCE(pg_total_relation_size(c.oid), -1) AS bytes
		FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.oid = to_regclass(?)`, table).Scan(&row).Error
	if err != nil {
		return nil, err
	}
	if row.OID == 0 {
		return nil, nil
	}
	return &pgTableIdentity{
		OID: row.OID, Schema: row.Schema, Name: row.Name,
		Qualified: quotePgTable(row.Schema, row.Name), Bytes: row.Bytes,
	}, nil
}

func postgresTableBytes(ctx context.Context, db *gorm.DB, schema, table string) (int64, error) {
	var size int64
	err := db.WithContext(ctx).Raw(`SELECT COALESCE((
		SELECT pg_total_relation_size(c.oid)
		FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = ? AND c.relname = ?
	), -1)`, schema, table).Scan(&size).Error
	return size, err
}

func postgresRepackResiduals(ctx context.Context, db *gorm.DB, identity *pgTableIdentity) (bool, error) {
	var count int64
	err := db.WithContext(ctx).Raw(`SELECT
		(SELECT count(*) FROM pg_trigger WHERE tgrelid = ?::oid AND tgname = 'repack_trigger') +
		(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		 WHERE n.nspname = 'repack' AND c.relname IN (?, ?))`,
		identity.OID, fmt.Sprintf("log_%d", identity.OID), fmt.Sprintf("table_%d", identity.OID)).Scan(&count).Error
	return count > 0, err
}

func pgRepackResidualReport(ctx context.Context, db *gorm.DB, identity *pgTableIdentity) string {
	checkCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	residual, err := postgresRepackResiduals(checkCtx, db, identity)
	if err != nil {
		return "无法检查 pg_repack 残留对象，请人工确认 repack 临时表和触发器"
	}
	if residual {
		return "检测到 pg_repack 残留对象，请检查 repack 临时表或触发器"
	}
	return "已检查未发现 pg_repack 残留对象"
}

func redactPgMessage(text, password string) string {
	if password != "" {
		text = strings.ReplaceAll(text, password, "***")
	}
	text = pgPasswordAssignmentPattern.ReplaceAllString(text, "${1}***")
	text = pgURLPasswordPattern.ReplaceAllString(text, "${1}***")
	return strings.TrimSpace(text)
}

func compactFailureMessage(err error, stderr, password string) string {
	detail := redactPgMessage(strings.TrimSpace(stderr), password)
	if detail == "" {
		detail = redactPgMessage(err.Error(), password)
	}
	if runes := []rune(detail); len(runes) > 300 {
		detail = string(runes[:300])
	}
	return detail
}

func databaseCompactEligibleTables(ctx context.Context, deletedTables map[string]int64) ([]string, error) {
	eligible := make([]string, 0)
	for _, target := range databaseCompactTargets() {
		if target.db == nil || target.dialect != common.DatabaseTypePostgreSQL {
			continue
		}
		if len(deletedTables) > 0 && deletedTables[string(target.table)] <= 0 {
			continue
		}
		identity, err := postgresTableIdentity(ctx, target.db, string(target.table))
		if err != nil {
			return nil, err
		}
		if identity != nil && identity.Bytes >= databaseCompactMinBytes {
			eligible = append(eligible, string(target.table))
		}
	}
	return eligible, nil
}

func parseCompactPending(raw string) ([]string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	var tables []string
	if err := common.UnmarshalJsonStr(raw, &tables); err != nil {
		return nil, err
	}
	return tables, nil
}

func mergeTableNames(groups ...[]string) []string {
	seen := map[string]bool{}
	merged := make([]string, 0)
	for _, group := range groups {
		for _, table := range group {
			if table != "" && !seen[table] {
				seen[table] = true
				merged = append(merged, table)
			}
		}
	}
	return merged
}

func addCompactTableDelta(result *databaseCompactResult, netFreed *int64, before, after int64) {
	*netFreed += before - after
	if *netFreed > 0 {
		result.FreedBytes = *netFreed
	} else {
		result.FreedBytes = 0
	}
}

func encodeCompactPending(tables []string) (string, error) {
	if len(tables) == 0 {
		return "", nil
	}
	encoded, err := common.Marshal(tables)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

func mutateCompactPending(ctx context.Context, mutate func([]string) []string) error {
	for attempt := 0; attempt < 5; attempt++ {
		latest, err := model.LoadDatabaseManagement(ctx)
		if err != nil {
			return err
		}
		currentRaw := latest.CompactPending
		current, err := parseCompactPending(currentRaw)
		if err != nil {
			return err
		}
		nextRaw, err := encodeCompactPending(mutate(current))
		if err != nil {
			return err
		}
		if strings.TrimSpace(currentRaw) == nextRaw {
			return nil
		}
		updated, err := model.UpdateDatabaseManagementCompactPending(ctx, currentRaw, nextRaw)
		if err != nil {
			return err
		}
		if updated {
			return nil
		}
	}
	return errors.New("更新待压缩表失败")
}

func addCompactPendingTables(ctx context.Context, tables []string) error {
	return mutateCompactPending(ctx, func(current []string) []string {
		return mergeTableNames(current, tables)
	})
}

func removeCompactPendingTables(ctx context.Context, tables []string) error {
	remove := make(map[string]bool, len(tables))
	for _, table := range tables {
		remove[table] = true
	}
	return mutateCompactPending(ctx, func(current []string) []string {
		kept := make([]string, 0, len(current))
		for _, table := range current {
			if !remove[table] {
				kept = append(kept, table)
			}
		}
		return kept
	})
}

func databaseCompactOnCooldown(c model.DatabaseManagement, now int64) bool {
	return c.LastCompact != 0 && now-c.LastCompact < databaseCompactInterval
}

func runDatabaseCompact(ctx context.Context, lease func() error, tables []string, manual bool) (databaseCompactResult, error) {
	result := databaseCompactResult{Tables: make([]string, 0)}
	if !databaseCompactSupported() {
		return result, errors.New("在线压缩目前仅支持 PostgreSQL 数据库")
	}
	if !manual && len(tables) == 0 {
		return result, errors.New("自动在线压缩任务缺少目标表，已跳过")
	}
	binary, err := exec.LookPath("pg_repack")
	if err != nil {
		return result, errors.New("当前应用环境缺少 pg_repack 客户端")
	}
	clientVersion, err := pgRepackClientVersion(ctx, binary)
	if err != nil {
		return result, err
	}
	allowed := map[string]bool{}
	for _, table := range tables {
		allowed[table] = true
	}
	checkedDBs := map[*gorm.DB]bool{}
	connections := map[string]pgRepackDSN{}
	var failures []string
	var netFreed int64
	for _, target := range databaseCompactTargets() {
		if target.db == nil || target.dialect != common.DatabaseTypePostgreSQL {
			continue
		}
		if len(allowed) > 0 && !allowed[string(target.table)] {
			continue
		}
		if err := lease(); err != nil {
			return result, err
		}
		identity, err := postgresTableIdentity(ctx, target.db, string(target.table))
		if err != nil {
			return result, fmt.Errorf("解析 %s 表身份失败: %w", target.table, err)
		}
		if identity == nil || identity.Bytes < databaseCompactMinBytes {
			continue
		}
		if !checkedDBs[target.db] {
			if err := pgRepackReady(ctx, target.db, binary, clientVersion); err != nil {
				return result, err
			}
			checkedDBs[target.db] = true
		}
		dsn, ok := connections[target.source]
		if !ok {
			dsn, err = pgRepackDSNForSource(target.source)
			if err != nil {
				return result, err
			}
			connections[target.source] = dsn
		}
		var failureDetail string
		attempts := 0
		for attempts < databaseCompactMaxAttempts {
			attempts++
			cancelAutovacuumForTable(ctx, target.db, identity)
			cmd := pgRepackCommand(ctx, binary, dsn, identity.Qualified)
			output := &limitedBuffer{
				limit:   databaseCompactStderrLimit,
				markers: []string{"Skipping repack ", "Invalid index:"},
			}
			cmd.Stderr = output
			runErr := cmd.Run()
			skipped := output.Matched()
			if runErr == nil && !skipped {
				failureDetail = ""
				break
			}
			if leaseErr := lease(); leaseErr != nil {
				report := pgRepackResidualReport(ctx, target.db, identity)
				common.SysError("数据库在线压缩租约失效: " + report)
				return result, fmt.Errorf("%w；%s", leaseErr, report)
			}
			if runErr == nil {
				runErr = errors.New("pg_repack skipped table")
			}
			matchText := output.matchedContext
			if matchText == "" {
				matchText = output.String()
			}
			failureDetail = compactFailureMessage(runErr, matchText, dsn.password)
			report := pgRepackResidualReport(ctx, target.db, identity)
			if ctx.Err() != nil {
				return result, fmt.Errorf("%s 在线压缩中断: %s；%s", target.table, failureDetail, report)
			}
			if strings.HasPrefix(report, "检测到") {
				failureDetail += "；" + report
				break
			}
			if strings.HasPrefix(report, "无法") {
				failureDetail += "；" + report
				break
			}
			if attempts >= databaseCompactMaxAttempts || !compactFailureRetryable(runErr, output) {
				break
			}
			if err := waitDatabaseCompactRetry(ctx); err != nil {
				return result, err
			}
		}
		if failureDetail != "" {
			if attempts > 1 {
				failureDetail += fmt.Sprintf("（已执行 %d 次均失败）", attempts)
			}
			failures = append(failures, fmt.Sprintf("%s: %s", target.table, failureDetail))
			result.Failed = append(result.Failed, string(target.table))
			continue
		}
		if leaseErr := lease(); leaseErr != nil {
			return result, leaseErr
		}
		after, err := postgresTableBytes(ctx, target.db, identity.Schema, identity.Name)
		if err != nil || after < 0 {
			failures = append(failures, fmt.Sprintf("%s: 读取压缩后占用失败", target.table))
			result.Failed = append(result.Failed, string(target.table))
			continue
		}
		addCompactTableDelta(&result, &netFreed, identity.Bytes, after)
		result.Tables = append(result.Tables, string(target.table))
	}
	if len(failures) > 0 {
		return result, fmt.Errorf("在线压缩未全部完成: %s", strings.Join(failures, "; "))
	}
	return result, nil
}

func saveDatabaseCompactResult(ctx context.Context, taskID, runnerID string, result databaseCompactResult, runErr error) error {
	latest, err := model.LoadDatabaseManagement(ctx)
	if err != nil {
		return err
	}
	message := ""
	if runErr != nil {
		message = runErr.Error()
	}
	updates := map[string]any{"compact_error": message}
	if len(result.Tables) > 0 {
		updates["last_compact"] = time.Now().Unix()
		updates["last_compacted"] = result.FreedBytes
	}
	return model.UpdateDatabaseManagementForTask(ctx, latest.Revision, taskID, runnerID, updates)
}

func executeDatabaseCompact(ctx context.Context, task *model.SystemTask, runnerID string, tables []string, manual bool) (any, error) {
	lease := func() error { return model.CheckSystemTaskLeaseOwner(ctx, task.TaskID, runnerID) }
	if err := lease(); err != nil {
		return nil, err
	}
	if err := acquireDatabaseCleanup(ctx); err != nil {
		return nil, err
	}
	defer logRetentionCleanupRunning.Store(false)
	if err := lease(); err != nil {
		return nil, err
	}
	if !manual {
		latest, err := model.LoadDatabaseManagement(ctx)
		if err != nil {
			return nil, err
		}
		if databaseCompactOnCooldown(latest, time.Now().Unix()) {
			if err := addCompactPendingTables(ctx, tables); err != nil {
				return nil, fmt.Errorf("在线压缩处于冷却期，且保存待压缩表失败: %w", err)
			}
			return databaseCompactResult{Tables: []string{}, Skipped: "cooldown"}, nil
		}
	}
	runCtx, cancel := context.WithTimeout(ctx, databaseCompactTimeout)
	defer cancel()
	result, runErr := runDatabaseCompact(runCtx, lease, tables, manual)
	if ctx.Err() != nil {
		return result, runErr
	}
	if len(result.Failed) > 0 {
		if err := addCompactPendingTables(ctx, result.Failed); err != nil {
			common.SysError("记录失败待压缩表失败: " + err.Error())
			if runErr == nil {
				runErr = fmt.Errorf("记录失败待压缩表失败: %w", err)
			}
		}
	}
	if saveErr := saveDatabaseCompactResult(ctx, task.TaskID, runnerID, result, runErr); saveErr != nil {
		if errors.Is(saveErr, model.ErrSystemTaskLockLost) {
			return result, saveErr
		}
		if runErr == nil {
			return result, saveErr
		}
	} else if len(result.Tables) > 0 {
		if err := removeCompactPendingTables(ctx, result.Tables); err != nil {
			common.SysError("清除已完成待压缩表失败: " + err.Error())
		}
	}
	return result, runErr
}

func persistDeletedCompactTables(ctx context.Context, deletedTables map[string]int64) error {
	if !databaseCompactSupported() || len(deletedTables) == 0 {
		return nil
	}
	dialects := map[string]common.DatabaseType{}
	for _, target := range databaseCompactTargets() {
		dialects[string(target.table)] = target.dialect
	}
	names := make([]string, 0)
	for table, count := range deletedTables {
		if count > 0 && dialects[table] == common.DatabaseTypePostgreSQL {
			names = append(names, table)
		}
	}
	if len(names) == 0 {
		return nil
	}
	sort.Strings(names)
	if err := addCompactPendingTables(ctx, names); err != nil {
		return err
	}
	return nil
}

func schedulePendingDatabaseCompact(ctx context.Context, c model.DatabaseManagement) {
	restore, err := model.GetActiveSystemTask(databaseRestoreTask)
	if err != nil || restore != nil {
		return
	}
	pending, err := parseCompactPending(c.CompactPending)
	if err != nil {
		common.SysError("解析待压缩表失败: " + err.Error())
		return
	}
	if len(pending) == 0 || databaseCompactOnCooldown(c, time.Now().Unix()) {
		return
	}
	deletedMap := make(map[string]int64, len(pending))
	for _, table := range pending {
		deletedMap[table] = 1
	}
	eligible, err := databaseCompactEligibleTables(ctx, deletedMap)
	if err != nil {
		common.SysError("数据库在线压缩检查表占用失败: " + err.Error())
		return
	}
	if len(eligible) == 0 {
		if err := removeCompactPendingTables(ctx, pending); err != nil {
			common.SysError("清除无需压缩表失败: " + err.Error())
		}
		return
	}
	_, created, err := EnqueueSystemTaskWithActiveKey(databaseCompactTask, databaseMaintenanceActiveKey, databaseTaskInput{Tables: eligible})
	if err != nil {
		common.SysError("恢复数据库在线压缩任务失败: " + err.Error())
		return
	}
	if created {
		common.SysLog("数据库在线压缩任务已入队，目标表保留到执行时认领")
	}
}

func resumePendingDatabaseCompact(ctx context.Context) {
	latest, err := model.LoadDatabaseManagement(ctx)
	if err != nil {
		common.SysError("读取数据库配置失败: " + err.Error())
		return
	}
	schedulePendingDatabaseCompact(ctx, latest)
}
