package controller

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
)

// ChannelAnalyticsRequiredPermission is the route integration contract. Every
// analytics GET requires the same fine-grained channel read capability.
func ChannelAnalyticsRequiredPermission() authz.Permission {
	return authz.ChannelRead
}

func GetChannelAnalyticsSummary(c *gin.Context) {
	query, ok := parseChannelAnalyticsQuery(c)
	if !ok {
		return
	}
	response, err := service.GetChannelAnalyticsSummary(query)
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelSpeedMonitorConfig(c *gin.Context) {
	response, err := service.GetChannelSpeedMonitorConfigView(c.GetInt("role") == common.RoleRootUser)
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelSpeedMonitorOptions(c *gin.Context) {
	groupID := 0
	var groupErr error
	if c.Query("group_id") != "" {
		groupID, groupErr = parseOptionalPositiveInt(c.Query("group_id"), "group_id")
	}
	page, pageErr := parseOptionalPositiveInt(c.DefaultQuery("page", "1"), "page")
	pageSize, pageSizeErr := parseOptionalPositiveInt(c.DefaultQuery("page_size", "30"), "page_size")
	if groupErr != nil || pageErr != nil || pageSizeErr != nil {
		writeChannelAnalyticsError(c, http.StatusBadRequest, service.ErrInvalidChannelAnalyticsQuery.Error())
		return
	}
	response, err := service.GetChannelSpeedMonitorOptions(groupID, c.DefaultQuery("model_dimension", "requested"), c.Query("q"), page, pageSize)
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelSpeedMonitor(c *gin.Context) {
	page, pageErr := parseOptionalPositiveInt(c.DefaultQuery("page", "1"), "page")
	pageSize, pageSizeErr := parseOptionalPositiveInt(c.DefaultQuery("page_size", "100"), "page_size")
	if pageErr != nil || pageSizeErr != nil {
		writeChannelAnalyticsError(c, http.StatusBadRequest, service.ErrInvalidChannelAnalyticsQuery.Error())
		return
	}
	filter := dto.ChannelSpeedMonitorFilter{Dimension: c.Query("model_dimension"), ModelHash: c.Query("model_hash"), Search: strings.TrimSpace(c.Query("q"))}
	if raw, ok := c.GetQuery("window_end"); ok {
		end, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || end <= 0 {
			writeChannelAnalyticsError(c, http.StatusBadRequest, service.ErrInvalidChannelAnalyticsQuery.Error())
			return
		}
		filter.WindowEnd = end
	}
	if raw := c.Query("group_id"); raw != "" {
		groupID, err := parseOptionalPositiveInt(raw, "group_id")
		if err != nil {
			writeChannelAnalyticsError(c, http.StatusBadRequest, service.ErrInvalidChannelAnalyticsQuery.Error())
			return
		}
		filter.GroupId = groupID
	}
	if raw := c.Query("channel_id"); raw != "" {
		channelID, err := parseOptionalPositiveInt(raw, "channel_id")
		if err != nil {
			writeChannelAnalyticsError(c, http.StatusBadRequest, service.ErrInvalidChannelAnalyticsQuery.Error())
			return
		}
		filter.ChannelId = channelID
	}
	response, err := service.GetChannelSpeedMonitorData(page, pageSize, filter)
	writeChannelAnalyticsResponse(c, response, err)
}

func UpdateChannelSpeedMonitorConfig(c *gin.Context) {
	if c.GetInt("role") != common.RoleRootUser {
		writeChannelAnalyticsError(c, http.StatusForbidden, "no permission")
		return
	}
	var request struct {
		dto.ChannelSpeedMonitorConfigResponse
		Red    *float64 `json:"output_speed_red_yellow" binding:"required"`
		Yellow *float64 `json:"output_speed_yellow_green" binding:"required"`
		Green  *float64 `json:"output_speed_green_deep" binding:"required"`
		Fast   *float64 `json:"ttft_deep_green_seconds" binding:"required"`
		Medium *float64 `json:"ttft_green_yellow_seconds" binding:"required"`
		Slow   *float64 `json:"ttft_yellow_red_seconds" binding:"required"`
		Speed  *float64 `json:"alert_output_speed_below" binding:"required"`
		Wait   *float64 `json:"alert_ttft_above_seconds" binding:"required"`
	}
	if !decodeNotificationRequest(c, &request, "渠道速度监控设置无效") {
		return
	}
	request.OutputSpeedRedYellow, request.OutputSpeedYellowGreen, request.OutputSpeedGreenDeep = *request.Red, *request.Yellow, *request.Green
	request.TTFTDeepGreenSeconds, request.TTFTGreenYellowSeconds, request.TTFTYellowRedSeconds = *request.Fast, *request.Medium, *request.Slow
	request.AlertOutputSpeedBelow, request.AlertTTFTAboveSeconds = *request.Speed, *request.Wait
	response, err := service.SaveChannelSpeedMonitorConfig(request.ChannelSpeedMonitorConfigResponse)
	if errors.Is(err, service.ErrInvalidChannelAnalyticsQuery) {
		writeChannelAnalyticsError(c, http.StatusBadRequest, err.Error())
		return
	}
	writeChannelAnalyticsResponse(c, response, err)
}

func parseOptionalPositiveInt(raw, field string) (int, error) {
	value, err := strconv.Atoi(raw)
	if err != nil || value < 1 || value > 1000000 {
		return 0, errors.New(field + " is invalid")
	}
	return value, nil
}

func GetChannelAnalyticsTrend(c *gin.Context) {
	query, ok := parseChannelAnalyticsQuery(c)
	if !ok {
		return
	}
	response, err := service.GetChannelAnalyticsTrend(query)
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelAnalyticsChannels(c *gin.Context) {
	query, ok := parseChannelAnalyticsQuery(c)
	if !ok {
		return
	}
	response, err := service.GetChannelAnalyticsChannels(query)
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelAnalyticsModels(c *gin.Context) {
	channelID, err := strconv.Atoi(c.Param("id"))
	if err != nil || channelID <= 0 {
		writeChannelAnalyticsError(c, http.StatusBadRequest, service.ErrInvalidChannelAnalyticsQuery.Error())
		return
	}
	query, ok := parseChannelAnalyticsQuery(c)
	if !ok {
		return
	}
	response, err := service.GetChannelAnalyticsModels(channelID, query)
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelAnalyticsStability(c *gin.Context) {
	query, err := service.ParseChannelAnalyticsStabilityQuery(c.Request.URL.Query())
	if err != nil {
		writeChannelAnalyticsError(c, http.StatusBadRequest, err.Error())
		return
	}
	response, err := service.GetChannelAnalyticsStability(query)
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelAnalyticsStatusCodes(c *gin.Context) {
	query, ok := parseChannelAnalyticsQuery(c)
	if !ok {
		return
	}
	response, err := service.GetChannelAnalyticsStatusCodes(query)
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelAnalyticsFailures(c *gin.Context) {
	query, err := service.ParseChannelAnalyticsFailureQuery(c.Request.URL.Query())
	if err != nil {
		writeChannelAnalyticsError(c, http.StatusBadRequest, err.Error())
		return
	}
	response, err := service.GetChannelAnalyticsFailures(query)
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelAnalyticsFilters(c *gin.Context) {
	response, err := service.GetChannelAnalyticsFilters()
	writeChannelAnalyticsResponse(c, response, err)
}

func GetChannelAnalyticsFilterModels(c *gin.Context) {
	query, err := service.ParseChannelAnalyticsFilterModelsQuery(c.Request.URL.Query())
	if err != nil {
		writeChannelAnalyticsError(c, http.StatusBadRequest, err.Error())
		return
	}
	response, err := service.GetChannelAnalyticsFilterModels(query)
	writeChannelAnalyticsResponse(c, response, err)
}

func ChannelObservabilityHandler(endpoint string) gin.HandlerFunc {
	return func(c *gin.Context) {
		values := c.Request.URL.Query()
		if endpoint == service.ChannelObservabilityImpact {
			parsed, parseErr := url.ParseQuery(c.Request.URL.RawQuery)
			if parseErr != nil {
				writeChannelAnalyticsError(c, http.StatusBadRequest, service.ErrInvalidChannelAnalyticsQuery.Error())
				return
			}
			values = parsed
		}
		query, err := service.ParseChannelObservabilityQuery(values, endpoint)
		if err != nil {
			writeChannelAnalyticsError(c, http.StatusBadRequest, err.Error())
			return
		}
		queryContext, cancel := context.WithTimeout(c.Request.Context(), 12*time.Second)
		defer cancel()
		query.Context = queryContext
		var data any
		switch endpoint {
		case service.ChannelObservabilityImpact:
			data, err = service.GetChannelImpact(query)
		case service.ChannelObservabilityModels:
			data, err = service.GetChannelModelPerformance(query)
		case service.ChannelObservabilityTrend:
			data, err = service.GetChannelPerformanceTrend(query)
		case service.ChannelObservabilityHealth:
			data, err = service.GetChannelHealthOverview(query)
		case service.ChannelObservabilityIssues, service.ChannelObservabilityErrors:
			data, err = service.GetChannelErrorReport(query, endpoint == service.ChannelObservabilityIssues)
		case service.ChannelObservabilityErrorTrend:
			data, err = service.GetChannelErrorTrend(query)
		}
		writeChannelAnalyticsResponse(c, data, err)
	}
}

func parseChannelAnalyticsQuery(c *gin.Context) (query dto.ChannelAnalyticsQuery, ok bool) {
	query, err := service.ParseChannelAnalyticsQuery(c.Request.URL.Query())
	if err != nil {
		writeChannelAnalyticsError(c, http.StatusBadRequest, err.Error())
		return query, false
	}
	return query, true
}

func writeChannelAnalyticsResponse(c *gin.Context, data interface{}, err error) {
	if err == nil {
		common.ApiSuccess(c, data)
		return
	}
	if errors.Is(err, service.ErrInvalidChannelAnalyticsQuery) {
		writeChannelAnalyticsError(c, http.StatusBadRequest, err.Error())
		return
	}
	if errors.Is(err, service.ErrChannelAnalyticsUnavailable) {
		writeChannelAnalyticsError(c, http.StatusServiceUnavailable, "渠道统计服务暂不可用")
		return
	}
	writeChannelAnalyticsError(c, http.StatusInternalServerError, "渠道统计查询失败")
}

func writeChannelAnalyticsError(c *gin.Context, status int, message string) {
	if message == "" {
		message = "渠道统计查询失败"
	}
	c.JSON(status, gin.H{
		"success": false,
		"message": message,
	})
}
