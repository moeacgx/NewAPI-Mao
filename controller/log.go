package controller

import (
	"fmt"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

func GetAllLogs(c *gin.Context) {
	skill := c.Query("skill")
	if skill != "" && skill != "used" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid skill filter"})
		return
	}
	query := model.LogQueryOptions{Skill: skill, Context: c.Request.Context()}

	pageInfo := common.GetPageQuery(c)
	logType, _ := strconv.Atoi(c.Query("type"))
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)
	username := c.Query("username")
	userIDQuery := c.Query("user_id")
	userId := parseLogUserID(userIDQuery)
	if userIDQuery != "" && userId < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "用户 ID 无效"})
		return
	}
	tokenName := c.Query("token_name")
	modelName := c.Query("model_name")
	channel, _ := strconv.Atoi(c.Query("channel"))
	group := c.Query("group")
	requestId := c.Query("request_id")
	upstreamRequestId := c.Query("upstream_request_id")
	logs, total, err := model.GetAllLogsByUserID(logType, startTimestamp, endTimestamp, modelName, username, userId, tokenName, pageInfo.GetStartIdx(), pageInfo.GetPageSize(), channel, group, requestId, upstreamRequestId, query)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	if c.GetInt("role") < common.RoleRootUser {
		for _, entry := range logs {
			var other map[string]interface{}
			if common.UnmarshalJsonStr(entry.Other, &other) == nil {
				delete(other, "root_info")
				entry.Other = common.MapToJsonStr(other)
			}
		}
	}
	pageInfo.SetItems(logs)
	common.ApiSuccess(c, pageInfo)
	return
}

func GetUserLogs(c *gin.Context) {
	skill := c.Query("skill")
	if skill != "" && skill != "used" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid skill filter"})
		return
	}
	query := model.LogQueryOptions{Skill: skill, Context: c.Request.Context()}

	pageInfo := common.GetPageQuery(c)
	userId := c.GetInt("id")
	logType, _ := strconv.Atoi(c.Query("type"))
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)
	tokenName := c.Query("token_name")
	modelName := c.Query("model_name")
	group := c.Query("group")
	requestId := c.Query("request_id")
	upstreamRequestId := c.Query("upstream_request_id")
	logs, total, err := model.GetUserLogs(userId, logType, startTimestamp, endTimestamp, modelName, tokenName, pageInfo.GetStartIdx(), pageInfo.GetPageSize(), group, requestId, upstreamRequestId, query)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(logs)
	common.ApiSuccess(c, pageInfo)
	return
}

// Deprecated: SearchAllLogs 已废弃，前端未使用该接口。
func SearchAllLogs(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"success": false,
		"message": "该接口已废弃",
	})
}

// Deprecated: SearchUserLogs 已废弃，前端未使用该接口。
func SearchUserLogs(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"success": false,
		"message": "该接口已废弃",
	})
}

func GetLogByKey(c *gin.Context) {
	tokenId := c.GetInt("token_id")
	if tokenId == 0 {
		c.JSON(200, gin.H{
			"success": false,
			"message": "无效的令牌",
		})
		return
	}
	logs, err := model.GetLogByTokenId(tokenId)
	if err != nil {
		c.JSON(200, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}
	c.JSON(200, gin.H{
		"success": true,
		"message": "",
		"data":    logs,
	})
}

func GetLogsStat(c *gin.Context) {
	skill := c.Query("skill")
	if skill != "" && skill != "used" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid skill filter"})
		return
	}
	query := model.LogQueryOptions{Skill: skill, Context: c.Request.Context()}

	logType, _ := strconv.Atoi(c.Query("type"))
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)
	tokenName := c.Query("token_name")
	username := c.Query("username")
	userIDQuery := c.Query("user_id")
	userId := parseLogUserID(userIDQuery)
	if userIDQuery != "" && userId < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "用户 ID 无效"})
		return
	}
	modelName := c.Query("model_name")
	channel, _ := strconv.Atoi(c.Query("channel"))
	group := c.Query("group")
	stat, err := model.SumUsedQuotaByUserID(logType, startTimestamp, endTimestamp, modelName, username, userId, tokenName, channel, group, query)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	//tokenNum := model.SumUsedToken(logType, startTimestamp, endTimestamp, modelName, username, "")
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"quota": stat.Quota,
			"rpm":   stat.Rpm,
			"tpm":   stat.Tpm,
		},
	})
	return
}

// parseLogUserID 将管理员日志筛选中的用户 ID 规范化；非法 ID 使用 -1 交由控制器返回 400。
func parseLogUserID(raw string) int {
	if raw == "" {
		return 0
	}
	userId, err := strconv.Atoi(raw)
	if err != nil || userId <= 0 {
		return -1
	}
	return userId
}

func GetLogsSelfStat(c *gin.Context) {
	skill := c.Query("skill")
	if skill != "" && skill != "used" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid skill filter"})
		return
	}
	query := model.LogQueryOptions{Skill: skill, Context: c.Request.Context()}

	logType, _ := strconv.Atoi(c.Query("type"))
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)
	tokenName := c.Query("token_name")
	modelName := c.Query("model_name")
	channel, _ := strconv.Atoi(c.Query("channel"))
	group := c.Query("group")
	quotaNum, err := model.SumUsedQuotaByUserID(logType, startTimestamp, endTimestamp, modelName, "", c.GetInt("id"), tokenName, channel, group, query)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	//tokenNum := model.SumUsedToken(logType, startTimestamp, endTimestamp, modelName, username, tokenName)
	c.JSON(200, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"quota": quotaNum.Quota,
			"rpm":   quotaNum.Rpm,
			"tpm":   quotaNum.Tpm,
			//"token": tokenNum,
		},
	})
	return
}

// logFilterFromQuery reads the log search shared by the log list and the log
// export. Username and channel are read only for administrators. Skill must be
// empty or "used" to match the log list filtering rules.
func logFilterFromQuery(c *gin.Context, admin bool) (model.LogFilter, error) {
	logType, _ := strconv.Atoi(c.Query("type"))
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)

	// Skill must be empty or "used", matching log list validation (model/log_skill_filter.go)
	skill := c.Query("skill")
	if skill != "" && skill != "used" {
		return model.LogFilter{}, fmt.Errorf("invalid skill filter")
	}

	filter := model.LogFilter{
		Type:              logType,
		StartTimestamp:    startTimestamp,
		EndTimestamp:      endTimestamp,
		ModelName:         c.Query("model_name"),
		TokenName:         c.Query("token_name"),
		Group:             c.Query("group"),
		RequestId:         c.Query("request_id"),
		UpstreamRequestId: c.Query("upstream_request_id"),
		Skill:             skill,
	}
	if admin {
		filter.Username = c.Query("username")
		filter.Channel, _ = strconv.Atoi(c.Query("channel"))
		userIDQuery := c.Query("user_id")
		if userIDQuery != "" {
			userId, err := strconv.Atoi(userIDQuery)
			if err == nil {
				filter.UserId = userId
			}
		}
	}
	return filter, nil
}

// limitLogTimeRange returns the start of a log or dashboard search kept within
// the longest log time range. A missing start reaches back the whole range, and
// time after now does not count toward it.
func limitLogTimeRange(startTimestamp int64, endTimestamp int64) (int64, error) {
	maxRange := operation_setting.GetLogSetting().MaxRangeSeconds()
	end := common.GetTimestamp()
	if endTimestamp != 0 {
		end = min(end, endTimestamp)
	}
	if startTimestamp == 0 {
		return end - maxRange, nil
	}
	if end-startTimestamp > maxRange {
		days := maxRange / (24 * 60 * 60)
		return 0, fmt.Errorf("The time range cannot exceed %d days", days)
	}
	return startTimestamp, nil
}

// ExportAllLogs streams every user's logs matching the search.
func ExportAllLogs(c *gin.Context) {
	exportLogs(c, true)
}

// ExportUserLogs streams the caller's own logs matching the search.
func ExportUserLogs(c *gin.Context) {
	if c.GetInt("role") < common.RoleAdminUser && !operation_setting.GetLogSetting().UserExportEnabled {
		common.ApiErrorI18n(c, i18n.MsgLogExportDisabled)
		return
	}
	exportLogs(c, false)
}

// exportLogs writes one JSON log per line, newest first, and ends with an API
// response object: success with the log count, or the failure. Each user runs
// one export at a time, and every export stays within the longest log time
// range.
func exportLogs(c *gin.Context, all bool) {
	filter, err := logFilterFromQuery(c, all)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	startTimestamp, err := limitLogTimeRange(filter.StartTimestamp, filter.EndTimestamp)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	filter.StartTimestamp = startTimestamp

	userId := c.GetInt("id")
	release, ok, err := service.AcquireLogExportLock(userId)
	if err != nil {
		common.SysError(fmt.Sprintf("failed to lock log export: %s", err.Error()))
		common.ApiErrorI18n(c, i18n.MsgLogExportFailed)
		return
	}
	if !ok {
		common.ApiErrorI18n(c, i18n.MsgLogExportAlreadyRunning)
		return
	}
	defer release()

	c.Header("Content-Type", "application/x-ndjson; charset=utf-8")
	c.Header("Cache-Control", "no-store")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	count := 0
	writeLog := func(log *model.Log) error {
		line, err := common.Marshal(log)
		if err != nil {
			return err
		}
		if _, err := c.Writer.Write(append(line, '\n')); err != nil {
			return err
		}
		count++
		return nil
	}
	ctx := c.Request.Context()
	if all {
		err = model.StreamAllLogs(ctx, filter, c.GetInt("role"), writeLog)
	} else {
		err = model.StreamUserLogs(ctx, userId, filter, writeLog)
	}
	if ctx.Err() != nil {
		return
	}
	// The status is already sent, so the result object becomes the last line.
	if err != nil {
		common.SysError(fmt.Sprintf("failed to export logs: %s", err.Error()))
		common.ApiErrorI18n(c, i18n.MsgLogExportFailed)
		return
	}
	common.ApiSuccess(c, gin.H{"count": count})
}
