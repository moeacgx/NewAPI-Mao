package controller

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func channelEventFeedError(c *gin.Context, err error) {
	status, code := http.StatusServiceUnavailable, "feed_unavailable"
	switch {
	case errors.Is(err, service.ErrChannelEventUnauthorized):
		status, code = http.StatusUnauthorized, "invalid_feed_credential"
		c.Header("WWW-Authenticate", "Bearer")
	case errors.Is(err, service.ErrChannelEventFilter):
		status, code = http.StatusBadRequest, "invalid_feed_filter"
	case errors.Is(err, service.ErrChannelEventCursor):
		status, code = http.StatusBadRequest, "invalid_feed_cursor"
	case errors.Is(err, service.ErrChannelEventGrantChanged):
		status, code = http.StatusConflict, "feed_grant_changed"
	case errors.Is(err, gorm.ErrRecordNotFound):
		status, code = http.StatusNotFound, "feed_grant_not_found"
	}
	c.JSON(status, gin.H{"error": code})
}

func GetChannelEventFeed(c *gin.Context) {
	auth := c.Request.Header.Values("Authorization")
	if len(auth) != 1 || len(auth[0]) < 7 || !strings.EqualFold(auth[0][:7], "Bearer ") {
		channelEventFeedError(c, service.ErrChannelEventUnauthorized)
		return
	}
	query, err := url.ParseQuery(c.Request.URL.RawQuery)
	if err != nil || len(query["cursor"]) > 1 || len(query["limit"]) > 1 ||
		(len(query["cursor"]) == 1 && query.Get("cursor") == "") {
		channelEventFeedError(c, service.ErrChannelEventFilter)
		return
	}
	filter := model.ChannelEventFilter{
		Instances: query["instance_id"], Sources: query["traffic_source"], Results: query["result"],
	}
	for key, values := range query {
		switch key {
		case "instance_id", "traffic_source", "result", "limit", "cursor":
		case "channel_id", "group_id":
			if len(values) > 100 {
				channelEventFeedError(c, service.ErrChannelEventFilter)
				return
			}
			for _, value := range values {
				id, err := strconv.Atoi(value)
				if err != nil || id <= 0 {
					channelEventFeedError(c, service.ErrChannelEventFilter)
					return
				}
				if key == "channel_id" {
					filter.Channels = append(filter.Channels, id)
				} else {
					filter.Groups = append(filter.Groups, id)
				}
			}
		default:
			channelEventFeedError(c, service.ErrChannelEventFilter)
			return
		}
	}
	limit := 100
	if values := query["limit"]; len(values) == 1 {
		parsed, err := strconv.Atoi(values[0])
		if err != nil {
			channelEventFeedError(c, service.ErrChannelEventFilter)
			return
		}
		limit = parsed
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 3*time.Second)
	defer cancel()
	page, err := service.GetChannelEventFeed(ctx, auth[0][7:], query.Get("cursor"), filter, limit)
	if err != nil {
		channelEventFeedError(c, err)
		return
	}
	status := http.StatusOK
	if page.Coverage.State == "expired" {
		status = http.StatusGone
	}
	if page.Coverage.State == "stream_changed" {
		status = http.StatusConflict
	}
	c.JSON(status, page)
}

func ListChannelEventGrants(c *gin.Context) {
	grants, err := service.ListChannelEventGrants(c.Request.Context(), c.Query("after"))
	if err != nil {
		channelEventFeedError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"grants": grants})
}

func decodeChannelEventGrant(reader io.Reader, input *service.ChannelEventGrantInput) error {
	return common.DecodeUniqueJSONObject(reader, map[string]any{
		"name": &input.Name, "instance_ids": &input.Instances, "channel_ids": &input.Channels,
		"group_ids": &input.Groups, "traffic_sources": &input.Sources,
		"results": &input.Results, "include_unknown": &input.IncludeUnknown,
	})
}

func CreateChannelEventGrant(c *gin.Context) {
	var input service.ChannelEventGrantInput
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
	if err := decodeChannelEventGrant(c.Request.Body, &input); err != nil {
		channelEventFeedError(c, service.ErrChannelEventFilter)
		return
	}
	grant, token, err := service.CreateChannelEventGrant(c.Request.Context(), input)
	if err != nil {
		channelEventFeedError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"grant": grant, "token": token})
}

func UpdateChannelEventGrant(c *gin.Context) {
	var input service.ChannelEventGrantInput
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
	if err := decodeChannelEventGrant(c.Request.Body, &input); err != nil {
		channelEventFeedError(c, service.ErrChannelEventFilter)
		return
	}
	grant, _, err := service.MutateChannelEventGrant(c.Request.Context(), c.Param("id"), &input, "update")
	if err != nil {
		channelEventFeedError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"grant": grant})
}

func RotateChannelEventGrant(c *gin.Context) {
	grant, token, err := service.MutateChannelEventGrant(c.Request.Context(), c.Param("id"), nil, "rotate")
	if err != nil {
		channelEventFeedError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"grant": grant, "token": token})
}

func RevokeChannelEventGrant(c *gin.Context) {
	grant, _, err := service.MutateChannelEventGrant(c.Request.Context(), c.Param("id"), nil, "revoke")
	if err != nil {
		channelEventFeedError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"grant": grant})
}
