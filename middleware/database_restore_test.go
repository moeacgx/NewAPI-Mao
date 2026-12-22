package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func runDatabaseRestoreGuard(t *testing.T, method, requestPath, accept string) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	engine.Use(DatabaseRestoreGuard())
	engine.NoRoute(func(c *gin.Context) { c.String(http.StatusOK, "allowed") })
	req := httptest.NewRequest(method, requestPath, nil)
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, req)
	return recorder
}

func TestDatabaseRestoreGuardTogglesMaintenanceResponses(t *testing.T) {
	t.Cleanup(func() { common.SetDatabaseRestoreMaintenance(false) })
	common.SetDatabaseRestoreMaintenance(false)
	assert.Equal(t, http.StatusOK, runDatabaseRestoreGuard(t, http.MethodPost, "/v1/chat/completions", "application/json").Code)

	common.SetDatabaseRestoreMaintenance(true)
	blocked := runDatabaseRestoreGuard(t, http.MethodPost, "/v1/chat/completions", "application/json")
	assert.Equal(t, http.StatusServiceUnavailable, blocked.Code)
	assert.Equal(t, "5", blocked.Header().Get("Retry-After"))
	assert.JSONEq(t, `{"error":{"message":"common.database_restore_in_progress","type":"service_unavailable","code":"database_restore_in_progress"}}`, blocked.Body.String())

	apiBlocked := runDatabaseRestoreGuard(t, http.MethodPost, "/api/user/self", "application/json")
	assert.Equal(t, http.StatusServiceUnavailable, apiBlocked.Code)
	assert.JSONEq(t, `{"success":false,"code":"DATABASE_RESTORE_IN_PROGRESS","message":"common.database_restore_in_progress"}`, apiBlocked.Body.String())
}

func TestDatabaseRestoreGuardAllowsAdminPollingAndStaticPages(t *testing.T) {
	require.True(t, common.DatabaseRestoreMaintenanceActive() == false)
	t.Cleanup(func() { common.SetDatabaseRestoreMaintenance(false) })
	common.SetDatabaseRestoreMaintenance(true)

	for _, test := range []struct {
		method string
		path   string
		accept string
	}{
		{http.MethodPost, "/api/database/restore", "application/json"},
		{http.MethodGet, "/api/database/status", "application/json"},
		{http.MethodGet, "/api/system-task/systask_test", "application/json"},
		{http.MethodGet, "/api/status", "application/json"},
		{http.MethodGet, "/api/user/self", "application/json"},
		{http.MethodGet, "/static/js/index.js", "*/*"},
		{http.MethodGet, "/", "text/html"},
		{http.MethodOptions, "/v1/chat/completions", "*/*"},
	} {
		assert.Equal(t, http.StatusOK, runDatabaseRestoreGuard(t, test.method, test.path, test.accept).Code, test.method+" "+test.path)
	}
	for _, test := range []struct {
		method string
		path   string
		accept string
	}{
		{http.MethodGet, "/v1/models", "application/json"},
		{http.MethodPost, "/api/user/self", "application/json"},
		{http.MethodGet, "/mj/jobs", "application/json"},
		{http.MethodGet, "/unknown-relay", "*/*"},
	} {
		assert.Equal(t, http.StatusServiceUnavailable, runDatabaseRestoreGuard(t, test.method, test.path, test.accept).Code, test.method+" "+test.path)
	}
}
