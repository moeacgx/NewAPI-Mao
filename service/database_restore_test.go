package service

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDatabaseRestoreTaskUsesBackupKeyAndNeverSchedules(t *testing.T) {
	handler := databaseTaskHandler{kind: databaseRestoreTask}
	assert.Equal(t, databaseBackupTask, handler.ActiveKey())
	assert.False(t, handler.Enabled())
}

func TestStartDatabaseTaskRestoreValidatesSupportVersionAndTarget(t *testing.T) {
	require.NoError(t, model.DB.AutoMigrate(&model.DatabaseManagement{}))
	t.Cleanup(func() {
		model.DB.Exec("DELETE FROM database_management")
	})
	model.DB.Exec("DELETE FROM database_management")

	savedMain, savedLog := common.MainDatabaseType(), common.LogDatabaseType()
	savedLogDB := model.LOG_DB
	t.Cleanup(func() {
		common.SetDatabaseTypes(savedMain, savedLog)
		model.LOG_DB = savedLogDB
	})
	model.LOG_DB = model.DB
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	_, err := StartDatabaseTask(t.Context(), "restore", "20261221T220000Z-abcdef0123456789abcdef0123456789", 0, 0)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "仅支持")

	common.SetDatabaseTypes(common.DatabaseTypePostgreSQL, common.DatabaseTypePostgreSQL)
	_, err = StartDatabaseTask(t.Context(), "restore", "bad-version", 0, 0)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "恢复点编号无效")

	_, err = StartDatabaseTask(t.Context(), "restore", "20261221T220000Z-abcdef0123456789abcdef0123456789", 0, 0)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "bucket")
}
