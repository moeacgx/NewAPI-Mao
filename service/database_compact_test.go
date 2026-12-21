package service

import (
	"context"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParsePgRepackConnectionFromURLDSN(t *testing.T) {
	conn, err := parsePgRepackConnection("postgresql://api:pw-test@db.internal:5433/gateway?sslmode=require")
	require.NoError(t, err)
	assert.Equal(t, "db.internal", conn.host)
	assert.Equal(t, uint16(5433), conn.port)
	assert.Equal(t, "api", conn.user)
	assert.Equal(t, "gateway", conn.database)
	assert.Equal(t, "pw-test", conn.Password)
	assert.Equal(t, "require", conn.sslmode)
}

func TestParsePgRepackConnectionFromKeywordDSN(t *testing.T) {
	conn, err := parsePgRepackConnection("host=127.0.0.1 port=5432 user=postgres dbname=zzapi sslmode=disable")
	require.NoError(t, err)
	assert.Equal(t, "127.0.0.1", conn.host)
	assert.Equal(t, uint16(5432), conn.port)
	assert.Equal(t, "postgres", conn.user)
	assert.Equal(t, "zzapi", conn.database)
	assert.Equal(t, "disable", conn.sslmode)
}

func TestParsePgRepackConnectionRejectsInvalidDSNWithoutLeakingPassword(t *testing.T) {
	_, err := parsePgRepackConnection("postgresql://api:pw-test@db.internal:99999/gateway")
	require.Error(t, err)
	assert.NotContains(t, err.Error(), "pw-test")
}

func TestPgRepackCommandKeepsPasswordInEnvironment(t *testing.T) {
	t.Setenv("PGPASSWORD", "stale-pg-password")
	conn := pgRepackConnection{
		host: "db.internal", port: 5432, user: "api", database: "gateway",
		Password: "pw-test", sslmode: "require",
	}
	cmd := pgRepackCommand(context.Background(), "pg_repack", conn, "logs")
	require.Equal(t, "pg_repack", cmd.Args[0])
	assert.Contains(t, cmd.Args, "-t")
	assert.Contains(t, cmd.Args, "logs")
	assert.Contains(t, cmd.Args, "-D")
	assert.Contains(t, cmd.Args, "-k")
	assert.NotContains(t, strings.Join(cmd.Args, " "), "pw-test")
	assert.Contains(t, cmd.Env, "PGPASSWORD=pw-test")
	assert.Contains(t, cmd.Env, "PGSSLMODE=require")
	assert.NotContains(t, cmd.Env, "PGPASSWORD=stale-pg-password")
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
