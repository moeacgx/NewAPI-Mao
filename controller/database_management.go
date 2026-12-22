package controller

import (
	"context"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func databaseResponse(c *gin.Context, data any, err error) {
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, data)
}

func GetDatabaseConfig(c *gin.Context) {
	config, err := service.DatabaseConfig(c.Request.Context())
	databaseResponse(c, config, err)
}

func UpdateDatabaseConfig(c *gin.Context) {
	var input service.DatabaseConfigInput
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
	if c.ShouldBindJSON(&input) != nil {
		common.ApiErrorMsg(c, "数据库管理配置格式无效")
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 45*time.Second)
	defer cancel()
	if c.Request.Method == http.MethodPost {
		databaseResponse(c, nil, service.ProbeDatabaseStorage(ctx, input))
		return
	}
	config, err := service.SaveDatabaseConfig(ctx, input)
	databaseResponse(c, config, err)
}

func GetDatabaseStatus(c *gin.Context) {
	status, err := service.DatabaseManagementStatus(c.Request.Context())
	databaseResponse(c, status, err)
}

func GetDatabaseHistory(c *gin.Context) {
	history, err := service.DatabaseBackupHistory(c.Request.Context())
	databaseResponse(c, history, err)
}

func GetDatabaseStats(c *gin.Context) {
	data, err := service.DatabaseStats(c.Request.Context())
	if err != nil {
		common.ApiErrorMsg(c, "暂时无法读取数据库占用")
		return
	}
	common.ApiSuccess(c, data)
}

func PreviewDatabaseCleanup(c *gin.Context) {
	data, err := service.DatabaseCleanupPreview(c.Request.Context())
	databaseResponse(c, data, err)
}

func StartDatabaseTask(action string) gin.HandlerFunc {
	return func(c *gin.Context) {
		var input struct {
			Version   string `json:"version"`
			Revision  *int64 `json:"revision"`
			PreviewAt int64  `json:"preview_at"`
		}
		var revision int64
		if action == "cleanup" || action == "verify" || action == "restore" {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
			if c.ShouldBindJSON(&input) != nil {
				common.ApiErrorMsg(c, "任务参数无效")
				return
			}
		}
		if action == "cleanup" {
			if input.Revision == nil {
				common.ApiErrorMsg(c, "请先预览清理规则")
				return
			}
			revision = *input.Revision
			input.Version = ""
		}
		task, err := service.StartDatabaseTask(c.Request.Context(), action, input.Version, revision, input.PreviewAt)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		common.ApiSuccess(c, gin.H{"task_id": task.TaskID})
	}
}
