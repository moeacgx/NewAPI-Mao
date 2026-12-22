package middleware

import (
	"net/http"
	"path"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"

	"github.com/gin-gonic/gin"
)

// DatabaseRestoreGuard 在数据库还原切换期间暂停普通 API 与中转请求，
// 只保留根管理员的数据库管理页、任务状态轮询以及静态页面访问。
func DatabaseRestoreGuard() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !common.DatabaseRestoreMaintenanceActive() {
			c.Next()
			return
		}
		if c.Request.Method == http.MethodOptions || databaseRestoreRequestAllowed(c) {
			c.Next()
			return
		}
		message := common.TranslateMessage(c, i18n.MsgDatabaseRestoreInProgress)
		c.Header("Retry-After", "5")
		if strings.HasPrefix(c.Request.URL.Path, "/api") {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"success": false,
				"code":    "DATABASE_RESTORE_IN_PROGRESS",
				"message": message,
			})
			return
		}
		c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
			"error": gin.H{
				"message": message,
				"type":    "service_unavailable",
				"code":    "database_restore_in_progress",
			},
		})
	}
}

func databaseRestoreRequestAllowed(c *gin.Context) bool {
	requestPath := c.Request.URL.Path
	if requestPath == "/api/database" || strings.HasPrefix(requestPath, "/api/database/") ||
		requestPath == "/api/system-task" || strings.HasPrefix(requestPath, "/api/system-task/") {
		return true
	}
	if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
		return false
	}
	if requestPath == "/api/status" || strings.HasPrefix(requestPath, "/api/status/") ||
		requestPath == "/api/user/self" || strings.HasPrefix(requestPath, "/api/user/self/") ||
		requestPath == "/api/option" || strings.HasPrefix(requestPath, "/api/option/") {
		return true
	}
	if strings.HasPrefix(requestPath, "/api/") || strings.HasPrefix(requestPath, "/api") {
		return false
	}
	if isRelayRequestPath(requestPath) {
		return false
	}
	if strings.Contains(strings.ToLower(c.GetHeader("Accept")), "text/html") {
		return true
	}
	switch strings.ToLower(path.Ext(requestPath)) {
	case ".js", ".css", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp", ".woff", ".woff2", ".ttf", ".map", ".json", ".txt":
		return true
	}
	return false
}

func isRelayRequestPath(requestPath string) bool {
	for _, prefix := range []string{"/v1", "/v1beta", "/mj", "/suno", "/kling", "/jimeng", "/pg"} {
		if requestPath == prefix || strings.HasPrefix(requestPath, prefix+"/") {
			return true
		}
	}
	return false
}
