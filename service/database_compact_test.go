package service

import (
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParsePgRepackDSNURLCanonicalizesOptionsAndStripsPassword(t *testing.T) {
	dsn, err := parsePgRepackDSN("postgresql://postgres:postgres@db.internal:5433/gateway?sslmode=verify-full&search_path=tenant_a&default_query_exec_mode=simple_protocol")
	require.NoError(t, err)
	assert.Equal(t, "postgres", dsn.password)
	assert.Contains(t, dsn.sanitized, "user=postgres")
	assert.Contains(t, dsn.sanitized, "host=db.internal")
	assert.Contains(t, dsn.sanitized, "port=5433")
	assert.Contains(t, dsn.sanitized, "dbname=gateway")
	assert.Contains(t, dsn.sanitized, "sslmode=verify-full")
	assert.NotContains(t, dsn.sanitized, "password=")
	assert.NotContains(t, dsn.sanitized, "search_path")
	assert.NotContains(t, dsn.sanitized, "default_query_exec_mode")
}

func TestParsePgRepackDSNURLOptionsPreserveSpaces(t *testing.T) {
	dsn, err := parsePgRepackDSN("postgresql://api:secret@db.internal/gateway?options=-c%20lock_timeout%3D5000")
	require.NoError(t, err)
	assert.Equal(t, "secret", dsn.password)
	assert.NotContains(t, dsn.sanitized, "secret")
	assert.Contains(t, dsn.sanitized, "options='-c lock_timeout=5000'")
	assert.NotContains(t, dsn.sanitized, "+")
}

func TestParsePgRepackDSNKeywordPreservesLibpqOptions(t *testing.T) {
	dsn, err := parsePgRepackDSN("host=db.internal port=5432 user=postgres dbname=zzapi sslmode=disable password='p w' options='-c lock_timeout=5000' application_name=app timezone=UTC")
	require.NoError(t, err)
	assert.Equal(t, "p w", dsn.password)
	assert.NotContains(t, dsn.sanitized, "p w")
	assert.Contains(t, dsn.sanitized, "host=db.internal")
	assert.Contains(t, dsn.sanitized, "dbname=zzapi")
	assert.Contains(t, dsn.sanitized, "options='-c lock_timeout=5000'")
	assert.Contains(t, dsn.sanitized, "application_name=app")
	assert.NotContains(t, dsn.sanitized, "timezone")
}

func TestParsePgRepackDSNRejectsInvalidWithoutLeakingPassword(t *testing.T) {
	_, err := parsePgRepackDSN("postgresql://api:secret999@db.internal:99999/gateway")
	require.Error(t, err)
	assert.NotContains(t, err.Error(), "secret999")
}

func TestParsePgRepackDSNRejectsSSLPassword(t *testing.T) {
	for _, dsn := range []string{
		"postgresql://api@db.internal/gateway?sslpassword=topsecret",
		"host=db.internal user=api dbname=gateway sslpassword=topsecret",
	} {
		_, err := parsePgRepackDSN(dsn)
		require.Error(t, err)
		assert.Contains(t, err.Error(), "sslpassword")
		assert.NotContains(t, err.Error(), "topsecret")
	}
}

func TestParsePgRepackDSNRejectsDuplicateParameters(t *testing.T) {
	for _, dsn := range []string{
		"host=db1 host=db2 user=postgres dbname=gateway",
		"postgresql://postgres@db1/gateway?host=db2",
		"postgresql://postgres@db1/gateway?sslmode=disable&sslmode=require",
	} {
		_, err := parsePgRepackDSN(dsn)
		require.Error(t, err)
		assert.Contains(t, err.Error(), "重复")
	}
}

func TestParsePgRepackDSNRejectsUnsupportedLibpqParams(t *testing.T) {
	cases := map[string]string{
		"servicefile=/tmp/pg_service.conf": "servicefile",
		"sslnegotiation=direct":            "sslnegotiation",
		"krbspn=spn.example.com":           "krbspn",
		"min_protocol_version=3.0":         "min_protocol_version",
		"max_protocol_version=3.0":         "max_protocol_version",
	}
	for dsn, param := range cases {
		_, err := parsePgRepackDSN("host=db.internal user=api dbname=gateway " + dsn)
		require.Error(t, err)
		assert.Contains(t, err.Error(), param)
	}
	_, err := parsePgRepackDSN("postgresql://api@db.internal/gateway?sslnegotiation=direct")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "sslnegotiation")
}

func TestPgRepackDSNForSourceRejectsSSLPasswordEnv(t *testing.T) {
	t.Setenv("SQL_DSN", "postgresql://api:dbsecret@db.internal/gateway")
	t.Setenv("PGSSLPASSWORD", "keysecret")
	_, err := pgRepackDSNForSource("main")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "PGSSLPASSWORD")
	assert.NotContains(t, err.Error(), "keysecret")
}

func TestStripPgDSNPasswordRejectsMalformedKeywordDSN(t *testing.T) {
	_, err := parsePgRepackDSN("host=db password='unterminated")
	require.Error(t, err)
}

func TestPgRepackCommandUsesSanitizedDSNMinimalEnv(t *testing.T) {
	t.Setenv("SQL_DSN", "postgresql://app:appsecret@db.internal/gateway")
	t.Setenv("LOG_SQL_DSN", "postgresql://app:logsecret@log.internal/logs")
	t.Setenv("CRYPTO_SECRET", "cryptosecret")
	t.Setenv("PGPASSWORD", "stale-pg-password")
	t.Setenv("PGSSLMODE", "verify-full")
	t.Setenv("PGHOSTADDR", "192.0.2.10")
	t.Setenv("PGSSLPASSWORD", "pg-ssl-secret")
	dsn := pgRepackDSN{
		sanitized: "host=db.internal port=5432 user=app dbname=gateway sslmode=verify-full",
		password:  "cmd-secret",
	}
	cmd := pgRepackCommand(t.Context(), "pg_repack", dsn, `"tenant_a"."logs"`)
	require.Equal(t, []string{
		"pg_repack", "-d", dsn.sanitized, "-t", `"tenant_a"."logs"`, "-D", "-k", "-T", "300",
	}, cmd.Args)
	joinedArgs := strings.Join(cmd.Args, " ")
	assert.NotContains(t, joinedArgs, "cmd-secret")
	assert.Contains(t, cmd.Env, "PGPASSWORD=cmd-secret")
	assert.Contains(t, cmd.Env, "PGSSLMODE=verify-full")
	assert.Contains(t, cmd.Env, "PGAPPNAME=new-api-database-compact")
	assert.NotContains(t, cmd.Env, "PGPASSWORD=stale-pg-password")
	for _, item := range cmd.Env {
		assert.False(t, strings.HasPrefix(item, "SQL_DSN="))
		assert.False(t, strings.HasPrefix(item, "LOG_SQL_DSN="))
		assert.False(t, strings.HasPrefix(item, "CRYPTO_SECRET="))
		assert.False(t, strings.HasPrefix(item, "PGHOSTADDR="))
		assert.False(t, strings.HasPrefix(item, "PGSSLPASSWORD="))
	}
	require.NotNil(t, cmd.Cancel)
	assert.Equal(t, databaseCompactStopGrace, cmd.WaitDelay)
}

func TestCompactFailureMessageRedactsSecretsAndTruncates(t *testing.T) {
	raw := "password=topsecret postgresql://api:urlsecret@db.internal/zzapi " + strings.Repeat("失败", 500)
	message := compactFailureMessage(assert.AnError, raw, "topsecret")
	assert.NotContains(t, message, "topsecret")
	assert.NotContains(t, message, "urlsecret")
	assert.Contains(t, message, "***")
	assert.LessOrEqual(t, utf8.RuneCountInString(message), 300)
}

func TestLimitedBufferCapsOutputAndDetectsMarkersAcrossWrites(t *testing.T) {
	buffer := &limitedBuffer{limit: 100}
	n, err := buffer.Write([]byte(strings.Repeat("x", 5000)))
	require.NoError(t, err)
	assert.Equal(t, 5000, n)
	assert.Len(t, buffer.String(), 100)
	assert.False(t, buffer.Matched())

	markerBuffer := &limitedBuffer{limit: 16, markers: []string{"Skipping repack "}}
	_, err = markerBuffer.Write([]byte(strings.Repeat("y", 5000)))
	require.NoError(t, err)
	_, err = markerBuffer.Write([]byte("Skipping rep"))
	require.NoError(t, err)
	assert.False(t, markerBuffer.Matched())
	_, err = markerBuffer.Write([]byte("ack table"))
	require.NoError(t, err)
	assert.True(t, markerBuffer.Matched())
	assert.Contains(t, markerBuffer.matchedContext, "Skipping repack ")
	assert.Len(t, markerBuffer.String(), 16)
}

func TestCompactFailureRetryableDistinguishesTimeoutFromInvalidIndex(t *testing.T) {
	timeoutOutput := &limitedBuffer{matched: true, matchedContext: "Skipping repack public.logs due to timeout"}
	assert.True(t, compactFailureRetryable(assert.AnError, timeoutOutput))

	lockOutput := &limitedBuffer{matched: true, matchedContext: "WARNING: could not obtain lock on relation"}
	assert.True(t, compactFailureRetryable(assert.AnError, lockOutput))

	invalidIndex := &limitedBuffer{matched: true, matchedContext: "Invalid index: public.logs_pkey"}
	assert.False(t, compactFailureRetryable(assert.AnError, invalidIndex))

	permission := &limitedBuffer{}
	assert.False(t, compactFailureRetryable(assert.AnError, permission))
}

func TestLimitedBufferTracksInvalidIndexAfterSkipMarker(t *testing.T) {
	buffer := &limitedBuffer{limit: 4096, markers: []string{"Skipping repack ", "Invalid index:"}}
	_, err := buffer.Write([]byte("WARNING: could not obtain lock\nSkipping repack public.logs due to timeout\n"))
	require.NoError(t, err)
	require.True(t, buffer.Matched())
	_, err = buffer.Write([]byte("ERROR: Invalid index: public.logs_pkey\n"))
	require.NoError(t, err)
	assert.True(t, buffer.invalidIndex)
	assert.False(t, compactFailureRetryable(assert.AnError, buffer))
}

func TestParseCompactPending(t *testing.T) {
	tables, err := parseCompactPending(`["logs","tasks"]`)
	require.NoError(t, err)
	assert.Equal(t, []string{"logs", "tasks"}, tables)
	tables, err = parseCompactPending("")
	require.NoError(t, err)
	assert.Empty(t, tables)
	_, err = parseCompactPending("{bad")
	require.Error(t, err)
}

func TestAddCompactTableDeltaTracksPartialAndNetChange(t *testing.T) {
	result := databaseCompactResult{}
	var netFreed int64
	addCompactTableDelta(&result, &netFreed, 500, 100)
	assert.Equal(t, int64(400), result.FreedBytes)
	addCompactTableDelta(&result, &netFreed, 100, 250)
	assert.Equal(t, int64(250), result.FreedBytes)
	addCompactTableDelta(&result, &netFreed, 100, 350)
	assert.Equal(t, int64(0), result.FreedBytes)
}

func TestRunDatabaseCompactRejectsAutomaticTaskWithoutTables(t *testing.T) {
	savedMain, savedLog := common.MainDatabaseType(), common.LogDatabaseType()
	t.Cleanup(func() {
		common.SetDatabaseTypes(savedMain, savedLog)
	})
	common.SetDatabaseTypes(common.DatabaseTypePostgreSQL, common.DatabaseTypePostgreSQL)
	_, err := runDatabaseCompact(t.Context(), func() error { return nil }, nil, false)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "缺少目标表")
}

func TestDatabaseCompactOnCooldown(t *testing.T) {
	now := int64(2_000_000_000)
	assert.False(t, databaseCompactOnCooldown(model.DatabaseManagement{}, now))
	assert.True(t, databaseCompactOnCooldown(model.DatabaseManagement{LastCompact: now - 3600}, now))
	assert.False(t, databaseCompactOnCooldown(model.DatabaseManagement{LastCompact: now - databaseCompactInterval}, now))
}

func TestCompactPendingAddAndRemoveWithCompareAndSwap(t *testing.T) {
	require.NoError(t, model.DB.AutoMigrate(&model.DatabaseManagement{}))
	t.Cleanup(func() {
		model.DB.Exec("DELETE FROM database_management")
	})
	model.DB.Exec("DELETE FROM database_management")
	require.NoError(t, model.DB.Create(&model.DatabaseManagement{ID: 1, Revision: 1}).Error)

	require.NoError(t, addCompactPendingTables(t.Context(), []string{"logs", "tasks"}))
	require.NoError(t, addCompactPendingTables(t.Context(), []string{"logs", "quota_data"}))
	require.NoError(t, removeCompactPendingTables(t.Context(), []string{"logs"}))

	latest, err := model.LoadDatabaseManagement(t.Context())
	require.NoError(t, err)
	pending, err := parseCompactPending(latest.CompactPending)
	require.NoError(t, err)
	assert.Equal(t, []string{"tasks", "quota_data"}, pending)
}

func TestAutomaticCompactExecutionSkipsDuringCooldownAndKeepsPending(t *testing.T) {
	require.NoError(t, model.DB.AutoMigrate(&model.DatabaseManagement{}))
	t.Cleanup(func() {
		model.DB.Exec("DELETE FROM database_management")
		model.DB.Exec("DELETE FROM system_task_locks")
		model.DB.Exec("DELETE FROM system_tasks")
		logRetentionCleanupRunning.Store(false)
	})
	model.DB.Exec("DELETE FROM database_management")
	model.DB.Exec("DELETE FROM system_task_locks")
	model.DB.Exec("DELETE FROM system_tasks")
	require.NoError(t, model.DB.Create(&model.DatabaseManagement{
		ID: 1, Revision: 1, LastCompact: time.Now().Unix() - 60,
	}).Error)
	task, err := model.CreateSystemTaskWithActiveKey(databaseCompactTask, databaseMaintenanceActiveKey, databaseTaskInput{Tables: []string{"logs"}}, nil)
	require.NoError(t, err)
	claimed, ok, err := model.ClaimSystemTask(task.ID, task.Type, "runner-a", time.Now().Unix()+60)
	require.NoError(t, err)
	require.True(t, ok)

	handler := databaseTaskHandler{kind: databaseCompactTask}
	result, err := handler.execute(t.Context(), claimed, "runner-a")
	require.NoError(t, err)
	compactResult, ok := result.(databaseCompactResult)
	require.True(t, ok)
	assert.Equal(t, "cooldown", compactResult.Skipped)
	assert.Empty(t, compactResult.Tables)

	latest, err := model.LoadDatabaseManagement(t.Context())
	require.NoError(t, err)
	pending, err := parseCompactPending(latest.CompactPending)
	require.NoError(t, err)
	assert.Contains(t, pending, "logs")
}

func TestQuotePgTableEscapesIdentifiers(t *testing.T) {
	assert.Equal(t, `"tenant""a"."logs"`, quotePgTable(`tenant"a`, "logs"))
}

func TestParsePgRepackVersion(t *testing.T) {
	version, err := parsePgRepackVersion("pg_repack 1.5.3\n")
	require.NoError(t, err)
	assert.Equal(t, "1.5.3", version)
	_, err = parsePgRepackVersion("1.5.3")
	require.Error(t, err)
}

func TestDatabaseCompactSupportedOnlyForPostgres(t *testing.T) {
	savedMain, savedLog := common.MainDatabaseType(), common.LogDatabaseType()
	t.Cleanup(func() {
		common.SetDatabaseTypes(savedMain, savedLog)
	})
	common.SetDatabaseTypes(common.DatabaseTypePostgreSQL, common.DatabaseTypeSQLite)
	assert.True(t, databaseCompactSupported())
	common.SetDatabaseTypes(common.DatabaseTypeMySQL, common.DatabaseTypeClickHouse)
	assert.False(t, databaseCompactSupported())
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypePostgreSQL)
	assert.True(t, databaseCompactSupported())
}

func TestDatabaseRestoreSupportedRequiresSinglePostgresDatabase(t *testing.T) {
	savedMain, savedLog := common.MainDatabaseType(), common.LogDatabaseType()
	savedLogDB := model.LOG_DB
	t.Cleanup(func() {
		common.SetDatabaseTypes(savedMain, savedLog)
		model.LOG_DB = savedLogDB
	})
	model.LOG_DB = model.DB
	common.SetDatabaseTypes(common.DatabaseTypePostgreSQL, common.DatabaseTypePostgreSQL)
	assert.True(t, databaseRestoreSupported())
	common.SetDatabaseTypes(common.DatabaseTypePostgreSQL, common.DatabaseTypeClickHouse)
	assert.False(t, databaseRestoreSupported())
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	assert.False(t, databaseRestoreSupported())
}
