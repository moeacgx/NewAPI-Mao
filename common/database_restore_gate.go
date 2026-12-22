package common

import "sync/atomic"

var databaseRestoreMaintenance atomic.Bool

// SetDatabaseRestoreMaintenance 控制全节点数据库还原维护门禁。
func SetDatabaseRestoreMaintenance(active bool) {
	databaseRestoreMaintenance.Store(active)
}

func DatabaseRestoreMaintenanceActive() bool {
	return databaseRestoreMaintenance.Load()
}
