package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpdateDatabaseManagementForTaskRequiresLiveLease(t *testing.T) {
	require.NoError(t, DB.AutoMigrate(&DatabaseManagement{}, &SystemTask{}, &SystemTaskLock{}))
	t.Cleanup(func() {
		DB.Exec("DELETE FROM database_management")
		DB.Exec("DELETE FROM system_task_locks")
		DB.Exec("DELETE FROM system_tasks")
	})
	DB.Exec("DELETE FROM database_management")
	DB.Exec("DELETE FROM system_task_locks")
	DB.Exec("DELETE FROM system_tasks")
	require.NoError(t, DB.Create(&DatabaseManagement{ID: 1, Revision: 1}).Error)

	task, err := CreateSystemTask("test_compact_lease", nil, nil)
	require.NoError(t, err)
	_, claimed, err := ClaimSystemTask(task.ID, task.Type, "runner-a", common.GetTimestamp()+60)
	require.NoError(t, err)
	require.True(t, claimed)

	require.NoError(t, UpdateDatabaseManagementForTask(t.Context(), 1, task.TaskID, "runner-a", map[string]any{"compact_error": "first"}))
	var row DatabaseManagement
	require.NoError(t, DB.First(&row, 1).Error)
	assert.Equal(t, "first", row.CompactError)

	require.ErrorIs(t, UpdateDatabaseManagementForTask(t.Context(), 1, task.TaskID, "runner-b", map[string]any{"compact_error": "second"}), ErrSystemTaskLockLost)
	require.NoError(t, DB.First(&row, 1).Error)
	assert.Equal(t, "first", row.CompactError)
}

func TestUpdateDatabaseManagementCompactPendingRejectsStaleSnapshot(t *testing.T) {
	require.NoError(t, DB.AutoMigrate(&DatabaseManagement{}))
	t.Cleanup(func() {
		DB.Exec("DELETE FROM database_management")
	})
	DB.Exec("DELETE FROM database_management")
	require.NoError(t, DB.Create(&DatabaseManagement{ID: 1, Revision: 1, CompactPending: `["logs"]`}).Error)

	updated, err := UpdateDatabaseManagementCompactPending(t.Context(), `["old"]`, `["tasks"]`)
	require.NoError(t, err)
	assert.False(t, updated)
	latest, err := LoadDatabaseManagement(t.Context())
	require.NoError(t, err)
	assert.Equal(t, `["logs"]`, latest.CompactPending)

	updated, err = UpdateDatabaseManagementCompactPending(t.Context(), `["logs"]`, `["tasks"]`)
	require.NoError(t, err)
	assert.True(t, updated)
	latest, err = LoadDatabaseManagement(t.Context())
	require.NoError(t, err)
	assert.Equal(t, `["tasks"]`, latest.CompactPending)
}
