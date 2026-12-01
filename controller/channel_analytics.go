package controller

import (
	"context"
	"errors"
	"net/http"
	"strconv"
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
		query, err := service.ParseChannelObservabilityQuery(c.Request.URL.Query(), endpoint)
		if err != nil {
			writeChannelAnalyticsError(c, http.StatusBadRequest, err.Error())
			return
		}
		queryContext, cancel := context.WithTimeout(c.Request.Context(), 12*time.Second)
		defer cancel()
		query.Context = queryContext
		var data any
		switch endpoint {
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
