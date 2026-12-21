package model

import (
	"os"
	"testing"

	"github.com/QuantumNous/new-api/setting/channel_metrics_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

type channelMetricNamedDialector struct {
	gorm.Dialector
	name string
}

func (dialector channelMetricNamedDialector) Name() string {
	return dialector.name
}

func TestChannelMetricPortableDialectsBuildBoundQueries(t *testing.T) {
	tests := []struct {
		name      string
		dialector gorm.Dialector
	}{
		{name: "sqlite", dialector: sqlite.Open(":memory:")},
		{name: "mysql", dialector: mysql.New(mysql.Config{DSN: "gorm:gorm@tcp(localhost:9910)/gorm?charset=utf8mb4&parseTime=True&loc=Local", SkipInitializeWithVersion: true})},
		{name: "postgres", dialector: postgres.New(postgres.Config{DSN: "host=localhost user=gorm password=gorm dbname=gorm port=9920 sslmode=disable", PreferSimpleProtocol: true})},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			db, err := gorm.Open(test.dialector, &gorm.Config{DryRun: true, DisableAutomaticPing: true})
			require.NoError(t, err)
			assert.True(t, ChannelAnalyticsLogDBSupported(db))

			query, err := applyChannelMetricBucketFilter(db.Model(&ChannelMetricBucket{}), ChannelMetricBucketFilter{
				BucketLevel: "5m", StartTs: 300, EndTs: 600,
				ChannelIds: []int{7}, Groups: []string{"default"},
				UpstreamStatusPresent: boolPointerForChannelMetricDialectTest(true),
				UpstreamStatusCodes:   []int{429},
			})
			require.NoError(t, err)
			var rows []ChannelMetricBucket
			statement := query.Find(&rows).Statement
			assert.NotEmpty(t, statement.SQL.String())
			assert.Len(t, statement.Vars, 7)
			if test.name == "postgres" {
				var count int64
				statement := channelMetricPostgresCacheColumnsQuery(db).Count(&count).Statement
				assert.Contains(t, statement.SQL.String(), `"pg_catalog"."pg_attribute"`)
				assert.Contains(t, statement.SQL.String(), "pg_catalog.to_regclass")
				assert.Contains(t, statement.SQL.String(), "count(*)")
				assert.NotContains(t, statement.SQL.String(), "SELECT *")
				assert.Len(t, statement.Vars, len(channelMetricCacheColumns)+1)
			}
			metrics := ChannelMetricBucketFilter{BucketLevel: "5m", StartTs: 300, EndTs: 600, Groups: []string{"route-a"}}
			failures := ChannelFailureEventFilter{StartTs: 300, EndTs: 600, Groups: []string{"route-a"}}
			performance, err := channelPerformanceAggregate(db, metrics, true, true)
			require.NoError(t, err)
			prepared := db.Table("(?) AS perf", performance).Find(&rows).Statement
			assert.Contains(t, prepared.SQL.String(), "generation_output_tokens")
			assert.Len(t, prepared.Vars, 4)
			batchOptions := ChannelPerformanceQuery{
				Display: metrics, Current: metrics, Baseline: metrics, Requested: true,
				Rules: channel_metrics_setting.DefaultSetting(), HealthLevel: -1, CurrentReliable: true, BaselineReliable: true,
				Models: []ChannelPerformanceIdentity{
					{GroupHash: "group-a", ModelHash: "model-a"},
					{GroupHash: "group-b", ModelHash: "model-b"},
				},
			}
			batch, err := channelPerformanceFiltered(db, batchOptions, false)
			require.NoError(t, err)
			batchStatement := orderChannelPerformanceRows(db.Table("(?) AS selected", batch), batchOptions, false).Find(&[]ChannelPerformanceRow{}).Statement
			require.NoError(t, batchStatement.Error)
			assert.NotContains(t, batchStatement.SQL.String(), "group-a")
			assert.Contains(t, batchStatement.Vars, "group-a")
			assert.Contains(t, batchStatement.Vars, "model-b")
			assert.NotContains(t, batchStatement.SQL.String(), "ROW_NUMBER")
			assert.NotContains(t, batchStatement.SQL.String(), "WITH ")
			_, err = ReconcileChannelFailureDimensions(db, ChannelErrorAggregateQuery{Attempts: metrics, Base: failures}, 300)
			require.NoError(t, err)
			_, _, err = QueryChannelErrors(db, ChannelErrorAggregateQuery{Attempts: metrics, Base: failures, Selected: failures,
				UseAttemptCounts: true, Complete: true, View: "matrix", SortBy: "channel_incidence_rate", Limit: 20})
			require.ErrorIs(t, err, gorm.ErrDryRunModeUnsupported)
		})
	}
}

func TestChannelMetricCacheColumnsReadyDuringSQLiteAddColumn(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.Exec("CREATE TABLE channel_metric_buckets (id INTEGER PRIMARY KEY, bucket_level TEXT, bucket_ts INTEGER, dimension_hash TEXT)").Error)

	ready, err := channelMetricCacheColumnsReady(db)
	require.NoError(t, err)
	assert.False(t, ready)
	for index, column := range channelMetricCacheColumns {
		require.NoError(t, db.Exec("ALTER TABLE channel_metric_buckets ADD COLUMN "+column+" INTEGER NOT NULL DEFAULT 0").Error)
		ready, err = channelMetricCacheColumnsReady(db)
		require.NoError(t, err)
		assert.Equal(t, index == len(channelMetricCacheColumns)-1, ready)
	}
}

func TestChannelMetricClickHouseMigrationDegradesWithoutMutation(t *testing.T) {
	db, err := gorm.Open(channelMetricNamedDialector{
		Dialector: sqlite.Open(":memory:"),
		name:      "clickhouse",
	}, &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.Exec("CREATE TABLE logs (id INTEGER PRIMARY KEY, content TEXT)").Error)
	require.NoError(t, db.Exec("INSERT INTO logs (id, content) VALUES (?, ?)", 1, "retained").Error)

	assert.False(t, ChannelAnalyticsLogDBSupported(db))
	require.NoError(t, MigrateChannelAnalyticsLogDB(db))
	assert.False(t, db.Migrator().HasTable(&ChannelMetricBucket{}))
	assert.False(t, ChannelAnalyticsLogDBReady(db))
	var logCount int64
	require.NoError(t, db.Table("logs").Count(&logCount).Error)
	assert.EqualValues(t, 1, logCount)
}

func TestChannelMetricMigrationOnExternalSQLDialects(t *testing.T) {
	tests := []struct {
		name      string
		env       string
		dialector func(string) gorm.Dialector
	}{
		{name: "mysql", env: "TEST_MYSQL_DSN", dialector: func(dsn string) gorm.Dialector {
			return mysql.New(mysql.Config{DSN: dsn, SkipInitializeWithVersion: true})
		}},
		{name: "postgres", env: "TEST_POSTGRES_DSN", dialector: func(dsn string) gorm.Dialector {
			return postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			dsn := os.Getenv(test.env)
			if dsn == "" {
				t.Skip(test.env + " is not configured")
			}
			db, err := gorm.Open(test.dialector(dsn), &gorm.Config{})
			require.NoError(t, err)
			require.NoError(t, MigrateChannelAnalyticsLogDB(db))
			assert.True(t, db.Migrator().HasTable(&ChannelMetricBucket{}))
			assert.True(t, db.Migrator().HasTable(&ChannelFailureEvent{}))
			assert.True(t, db.Migrator().HasTable(&ChannelMetricFlush{}))
			assert.True(t, db.Migrator().HasTable(&ChannelMetricBackfillJob{}))
		})
	}
}

func boolPointerForChannelMetricDialectTest(value bool) *bool {
	return &value
}
