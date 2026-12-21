package service

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"github.com/QuantumNous/new-api/setting/channel_metrics_setting"
)

const channelSpeedMonitorOptionLimit = 1000

func GetChannelSpeedMonitorConfigView(canEdit bool) (dto.ChannelSpeedMonitorConfigResponse, error) {
	config, scopes, err := model.GetChannelSpeedMonitorConfig()
	if err != nil {
		return dto.ChannelSpeedMonitorConfigResponse{}, err
	}
	groups, err := model.GetAllGroups(true)
	if err != nil {
		return dto.ChannelSpeedMonitorConfigResponse{}, err
	}
	groupByID := make(map[int]*model.Group, len(groups))
	for _, group := range groups {
		groupByID[group.Id] = group
	}
	channelIDs := make([]int, 0, len(scopes))
	for _, scope := range scopes {
		if scope.ChannelId > 0 {
			channelIDs = append(channelIDs, scope.ChannelId)
		}
	}
	channels := map[int]model.Channel{}
	if len(channelIDs) > 0 {
		var rows []model.Channel
		if err := model.DB.Select("id", "name").Where("id IN ?", channelIDs).Find(&rows).Error; err != nil {
			return dto.ChannelSpeedMonitorConfigResponse{}, err
		}
		for _, channel := range rows {
			channels[channel.Id] = channel
		}
	}
	scopeViews := make([]dto.ChannelSpeedMonitorScope, 0, len(scopes))
	for _, scope := range scopes {
		view := dto.ChannelSpeedMonitorScope{
			Type: scope.Type, GroupId: scope.GroupId, ModelDimension: scope.ModelDimension,
			ModelHash: scope.ModelHash, ModelName: scope.ModelName, ChannelId: scope.ChannelId,
		}
		if group := groupByID[scope.GroupId]; group != nil {
			view.GroupName = group.Name
		}
		if channel := channels[scope.ChannelId]; channel.Id > 0 {
			view.ChannelName = channel.Name
		}
		scopeViews = append(scopeViews, view)
	}
	return dto.ChannelSpeedMonitorConfigResponse{
		Enabled: config.Enabled, ModelDimension: config.ModelDimension,
		OutputSpeedRedYellow: config.OutputSpeedRedYellow, OutputSpeedYellowGreen: config.OutputSpeedYellowGreen,
		OutputSpeedGreenDeep: config.OutputSpeedGreenDeep, TTFTDeepGreenSeconds: config.TTFTDeepGreenSeconds,
		TTFTGreenYellowSeconds: config.TTFTGreenYellowSeconds, TTFTYellowRedSeconds: config.TTFTYellowRedSeconds,
		AlertOutputSpeedBelow: config.AlertOutputSpeedBelow, AlertTTFTAboveSeconds: config.AlertTTFTAboveSeconds,
		AlertWindowMinutes: config.AlertWindowMinutes, AlertSustainMinutes: config.AlertSustainMinutes,
		BucketSeconds: ChannelSpeedBucketSeconds(), AlertMinimumSamples: config.AlertMinimumSamples, AlertCooldownMinutes: config.AlertCooldownMinutes,
		Revision: config.Revision, UpdatedAt: config.UpdatedAt, CanEdit: canEdit, Scopes: scopeViews,
	}, nil
}

func SaveChannelSpeedMonitorConfig(request dto.ChannelSpeedMonitorConfigResponse) (dto.ChannelSpeedMonitorConfigResponse, error) {
	if !finiteMonitorThreshold(request.OutputSpeedRedYellow) || !finiteMonitorThreshold(request.OutputSpeedYellowGreen) || !finiteMonitorThreshold(request.OutputSpeedGreenDeep) ||
		!(request.OutputSpeedRedYellow < request.OutputSpeedYellowGreen && request.OutputSpeedYellowGreen < request.OutputSpeedGreenDeep) {
		return dto.ChannelSpeedMonitorConfigResponse{}, invalidChannelAnalyticsQuery("输出速度分界必须是非负有限数并严格递增")
	}
	if !finiteMonitorThreshold(request.TTFTDeepGreenSeconds) || !finiteMonitorThreshold(request.TTFTGreenYellowSeconds) || !finiteMonitorThreshold(request.TTFTYellowRedSeconds) ||
		!(request.TTFTDeepGreenSeconds < request.TTFTGreenYellowSeconds && request.TTFTGreenYellowSeconds < request.TTFTYellowRedSeconds) {
		return dto.ChannelSpeedMonitorConfigResponse{}, invalidChannelAnalyticsQuery("首字延迟分界必须是非负有限数并严格递增")
	}
	if !finiteMonitorThreshold(request.AlertOutputSpeedBelow) || !finiteMonitorThreshold(request.AlertTTFTAboveSeconds) {
		return dto.ChannelSpeedMonitorConfigResponse{}, invalidChannelAnalyticsQuery("告警门槛必须是非负有限数")
	}
	if request.ModelDimension != "requested" && request.ModelDimension != "upstream" {
		return dto.ChannelSpeedMonitorConfigResponse{}, invalidChannelAnalyticsQuery("监控模型维度无效")
	}
	if request.AlertWindowMinutes < 1 || request.AlertWindowMinutes > 1440 || request.AlertSustainMinutes < 1 || request.AlertSustainMinutes > 10080 ||
		request.AlertMinimumSamples < 1 || request.AlertMinimumSamples > 100000 || request.AlertCooldownMinutes < 1 || request.AlertCooldownMinutes > 10080 {
		return dto.ChannelSpeedMonitorConfigResponse{}, invalidChannelAnalyticsQuery("告警窗口、持续时长、样本数或冷却间隔超出范围")
	}
	if bucket := channelMetricsEffectiveSetting().BucketSeconds; bucket <= 0 || request.AlertWindowMinutes*60%bucket != 0 {
		return dto.ChannelSpeedMonitorConfigResponse{}, invalidChannelAnalyticsQuery("告警均值窗口必须是指标桶窗口的整数倍")
	}
	scopes, err := validateChannelSpeedMonitorScopes(request.Scopes, request.ModelDimension)
	if err != nil {
		return dto.ChannelSpeedMonitorConfigResponse{}, err
	}
	modelScopes := make([]model.ChannelSpeedMonitorScope, 0, len(scopes))
	for _, scope := range scopes {
		modelScopes = append(modelScopes, model.ChannelSpeedMonitorScope{
			Type: scope.Type, GroupId: scope.GroupId, ModelDimension: scope.ModelDimension,
			ModelHash: scope.ModelHash, ModelName: scope.ModelName, ChannelId: scope.ChannelId,
		})
	}
	current, _, err := model.GetChannelSpeedMonitorConfig()
	if err != nil {
		return dto.ChannelSpeedMonitorConfigResponse{}, err
	}
	current.Enabled = request.Enabled
	current.ModelDimension = request.ModelDimension
	current.OutputSpeedRedYellow = request.OutputSpeedRedYellow
	current.OutputSpeedYellowGreen = request.OutputSpeedYellowGreen
	current.OutputSpeedGreenDeep = request.OutputSpeedGreenDeep
	current.TTFTDeepGreenSeconds = request.TTFTDeepGreenSeconds
	current.TTFTGreenYellowSeconds = request.TTFTGreenYellowSeconds
	current.TTFTYellowRedSeconds = request.TTFTYellowRedSeconds
	current.AlertOutputSpeedBelow = request.AlertOutputSpeedBelow
	current.AlertTTFTAboveSeconds = request.AlertTTFTAboveSeconds
	current.AlertWindowMinutes = request.AlertWindowMinutes
	current.AlertSustainMinutes = request.AlertSustainMinutes
	current.AlertMinimumSamples = request.AlertMinimumSamples
	current.AlertCooldownMinutes = request.AlertCooldownMinutes
	current.Revision = request.Revision
	_, err = model.SaveChannelSpeedMonitorConfig(current, modelScopes)
	if err != nil {
		return dto.ChannelSpeedMonitorConfigResponse{}, err
	}
	return GetChannelSpeedMonitorConfigView(true)
}

func finiteMonitorThreshold(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value >= 0
}

func validateChannelSpeedMonitorScopes(scopes []dto.ChannelSpeedMonitorScope, modelDimension string) ([]dto.ChannelSpeedMonitorScope, error) {
	if len(scopes) == 0 {
		return nil, invalidChannelAnalyticsQuery("请选择监控范围")
	}
	if len(scopes) > 100 {
		return nil, invalidChannelAnalyticsQuery("监控范围最多允许 100 项")
	}
	for _, scope := range scopes {
		if scope.Type == model.ChannelSpeedScopeAll {
			if len(scopes) != 1 || scope.GroupId != 0 || scope.ChannelId != 0 || scope.ModelHash != "" {
				return nil, invalidChannelAnalyticsQuery("全部范围必须单独选择")
			}
			return scopes, nil
		}
	}
	groupIDs := make([]int, 0, len(scopes))
	seenGroup := make(map[int]struct{}, len(scopes))
	seenScopes := make(map[string]struct{}, len(scopes))
	for _, scope := range scopes {
		if scope.Type != model.ChannelSpeedScopeGroup && scope.Type != model.ChannelSpeedScopeModel && scope.Type != model.ChannelSpeedScopeChannel {
			return nil, invalidChannelAnalyticsQuery("监控范围类型无效")
		}
		if scope.GroupId <= 0 {
			return nil, invalidChannelAnalyticsQuery("监控范围必须使用有效分组")
		}
		if _, exists := seenGroup[scope.GroupId]; !exists {
			seenGroup[scope.GroupId] = struct{}{}
			groupIDs = append(groupIDs, scope.GroupId)
		}
		key := fmt.Sprintf("%s\x00%d\x00%s\x00%d", scope.Type, scope.GroupId, scope.ModelHash, scope.ChannelId)
		if _, exists := seenScopes[key]; exists {
			return nil, invalidChannelAnalyticsQuery("监控范围不能重复")
		}
		seenScopes[key] = struct{}{}
		switch scope.Type {
		case model.ChannelSpeedScopeGroup:
			if scope.ModelHash != "" || scope.ChannelId != 0 {
				return nil, invalidChannelAnalyticsQuery("分组监控范围不能包含模型或渠道")
			}
		case model.ChannelSpeedScopeModel:
			if len(scope.ModelHash) != 64 || scope.ModelDimension != modelDimension {
				return nil, invalidChannelAnalyticsQuery("模型范围必须包含当前维度的 SHA-256 模型标识")
			}
			if _, err := hex.DecodeString(scope.ModelHash); err != nil {
				return nil, invalidChannelAnalyticsQuery("模型范围哈希无效")
			}
		case model.ChannelSpeedScopeChannel:
			if scope.ChannelId <= 0 || scope.ModelHash != "" {
				return nil, invalidChannelAnalyticsQuery("渠道范围必须包含有效渠道")
			}
		}
	}
	groups, err := model.GetAllGroups(true)
	if err != nil {
		return nil, err
	}
	validGroups := make(map[int]struct{}, len(groups))
	for _, group := range groups {
		if group.Status == model.GroupStatusActive && !model.IsVirtualAutoCode(group.Code) {
			validGroups[group.Id] = struct{}{}
		}
	}
	for _, groupID := range groupIDs {
		if _, exists := validGroups[groupID]; !exists {
			return nil, invalidChannelAnalyticsQuery("监控范围分组不存在或已停用")
		}
	}
	groupCodes, err := model.GetGroupCodesByIds(groupIDs)
	if err != nil {
		return nil, err
	}
	modelScopes := make([]dto.ChannelSpeedMonitorScope, 0)
	channelScopes := make([]dto.ChannelSpeedMonitorScope, 0)
	for _, scope := range scopes {
		switch scope.Type {
		case model.ChannelSpeedScopeModel:
			modelScopes = append(modelScopes, scope)
		case model.ChannelSpeedScopeChannel:
			channelScopes = append(channelScopes, scope)
		}
	}
	if len(modelScopes) > 0 {
		groupHashes, modelHashes := make([]string, 0, len(modelScopes)*2), make([]string, 0, len(modelScopes))
		for _, scope := range modelScopes {
			for _, code := range groupCodes[scope.GroupId] {
				groupHashes = append(groupHashes, channelmetrics.SHA256String(code))
			}
			modelHashes = append(modelHashes, scope.ModelHash)
		}
		modelPrefix := "requested_model_hash"
		if modelDimension == "upstream" {
			modelPrefix = "upstream_model_hash"
		}
		var rows []struct {
			GroupHash string `gorm:"column:group_hash"`
			ModelHash string `gorm:"column:model_hash"`
		}
		if err := model.LOG_DB.Model(&model.ChannelMetricBucket{}).
			Select("group_hash, "+modelPrefix+" AS model_hash").
			Where("metric_scope = ? AND bucket_level = ? AND group_hash IN ? AND "+modelPrefix+" IN ?", string(channelmetrics.ScopeChannelAttempt), channelMetricsEffectiveSetting().BucketLevel, groupHashes, modelHashes).
			Group("group_hash, " + modelPrefix).Find(&rows).Error; err != nil {
			return nil, err
		}
		available := make(map[string]struct{}, len(rows))
		for _, row := range rows {
			available[row.GroupHash+"\x00"+row.ModelHash] = struct{}{}
		}
		for _, scope := range modelScopes {
			matched := false
			for _, code := range groupCodes[scope.GroupId] {
				if _, exists := available[channelmetrics.SHA256String(code)+"\x00"+scope.ModelHash]; exists {
					matched = true
					break
				}
			}
			if !matched {
				return nil, invalidChannelAnalyticsQuery("模型不属于所选分组或暂无可监控样本")
			}
		}
	}
	var channels []model.Channel
	channelIDs := make([]int, 0)
	for _, scope := range scopes {
		if scope.Type == model.ChannelSpeedScopeChannel {
			channelIDs = append(channelIDs, scope.ChannelId)
		}
	}
	if len(channelIDs) > 0 {
		if err := model.DB.Select("id", "status").Where("id IN ?", channelIDs).Find(&channels).Error; err != nil {
			return nil, err
		}
		validChannels := make(map[int]struct{}, len(channels))
		for _, channel := range channels {
			if channel.Status == common.ChannelStatusEnabled {
				validChannels[channel.Id] = struct{}{}
			}
		}
		for _, channelID := range channelIDs {
			if _, exists := validChannels[channelID]; !exists {
				return nil, invalidChannelAnalyticsQuery("监控范围渠道不存在或已停用")
			}
		}
		var bindings []model.ChannelGroupBinding
		if err := model.DB.Where("channel_id IN ? AND group_id IN ?", channelIDs, groupIDs).Find(&bindings).Error; err != nil {
			return nil, err
		}
		bound := make(map[string]struct{}, len(bindings))
		for _, binding := range bindings {
			bound[fmt.Sprintf("%d\x00%d", binding.ChannelId, binding.GroupId)] = struct{}{}
		}
		for _, scope := range channelScopes {
			if _, exists := bound[fmt.Sprintf("%d\x00%d", scope.ChannelId, scope.GroupId)]; !exists {
				return nil, invalidChannelAnalyticsQuery("渠道不属于所选分组")
			}
		}
	}
	return scopes, nil
}

func GetChannelSpeedMonitorOptions(groupID int, modelDimension, search string, page, pageSize int) (dto.ChannelSpeedMonitorOptionsResponse, error) {
	groups, err := model.GetAllGroups(true)
	if err != nil {
		return dto.ChannelSpeedMonitorOptionsResponse{}, err
	}
	groupOptions := make([]dto.ChannelSpeedMonitorGroupOption, 0, len(groups))
	groupByID := make(map[int]*model.Group, len(groups))
	for _, group := range groups {
		groupByID[group.Id] = group
		groupOptions = append(groupOptions, dto.ChannelSpeedMonitorGroupOption{Id: group.Id, Code: group.Code, Name: group.Name})
	}
	channels := make([]dto.ChannelSpeedMonitorChannelOption, 0)
	var channelRows []model.Channel
	if err := model.DB.Model(&model.Channel{}).Select("id", "name").Order("name ASC").Find(&channelRows).Error; err != nil {
		return dto.ChannelSpeedMonitorOptionsResponse{}, err
	}
	for _, channel := range channelRows {
		channels = append(channels, dto.ChannelSpeedMonitorChannelOption{Id: channel.Id, Name: channel.Name})
	}
	if groupID > 0 {
		var bindingIDs []int
		if err := model.DB.Model(&model.ChannelGroupBinding{}).Where("group_id = ?", groupID).Order("position ASC").Pluck("channel_id", &bindingIDs).Error; err != nil {
			return dto.ChannelSpeedMonitorOptionsResponse{}, err
		}
		if len(bindingIDs) == 0 {
			channels = []dto.ChannelSpeedMonitorChannelOption{}
		} else {
			bound := make(map[int]struct{}, len(bindingIDs))
			for _, id := range bindingIDs {
				bound[id] = struct{}{}
			}
			filtered := make([]dto.ChannelSpeedMonitorChannelOption, 0, len(bindingIDs))
			for _, channel := range channels {
				if _, exists := bound[channel.Id]; exists {
					filtered = append(filtered, channel)
				}
			}
			channels = filtered
		}
	}
	response := dto.ChannelSpeedMonitorOptionsResponse{
		Groups: groupOptions, Channels: channels, Models: []dto.ChannelSpeedMonitorModelOption{}, Page: page, PageSize: pageSize,
	}
	if groupID <= 0 {
		return response, nil
	}
	group := groupByID[groupID]
	if group == nil || model.IsVirtualAutoCode(group.Code) {
		return dto.ChannelSpeedMonitorOptionsResponse{}, invalidChannelAnalyticsQuery("监控分组选项无效")
	}
	if modelDimension != "requested" && modelDimension != "upstream" {
		return dto.ChannelSpeedMonitorOptionsResponse{}, invalidChannelAnalyticsQuery("监控模型维度无效")
	}
	if page < 1 || pageSize < 1 || pageSize > 100 {
		return dto.ChannelSpeedMonitorOptionsResponse{}, invalidChannelAnalyticsQuery("模型分页参数无效")
	}
	groupCodes, err := model.GetGroupCodesByIds([]int{groupID})
	if err != nil {
		return dto.ChannelSpeedMonitorOptionsResponse{}, err
	}
	codes := groupCodes[groupID]
	if len(codes) == 0 {
		return response, nil
	}
	setting := channelMetricsEffectiveSetting()
	now := time.Now().Unix()
	filter := model.ChannelMetricBucketFilter{
		StartTs: now - int64(setting.RetentionDays)*86400, EndTs: now,
		BucketLevel: setting.BucketLevel, MetricScopes: []string{string(channelmetrics.ScopeChannelAttempt)},
		TrafficSources: []string{string(channelmetrics.TrafficSourceRelay)}, DataOrigins: []string{string(channelmetrics.DataOriginLive)},
	}
	for _, code := range codes {
		filter.GroupHashes = append(filter.GroupHashes, channelmetrics.SHA256String(code))
	}
	options := model.ChannelPerformanceQuery{
		Display: filter, Requested: modelDimension == "requested", HealthLevel: -1,
		Search: strings.TrimSpace(search), SortBy: "attempts", SortOrder: "desc",
		Limit: pageSize, Offset: (page - 1) * pageSize,
	}
	items, total, err := model.QueryChannelPerformanceModels(model.LOG_DB, options)
	if err != nil {
		return dto.ChannelSpeedMonitorOptionsResponse{}, err
	}
	for _, item := range items {
		response.Models = append(response.Models, dto.ChannelSpeedMonitorModelOption{
			GroupId: groupID, GroupName: group.Name, GroupCode: group.Code,
			ModelDimension: modelDimension, ModelHash: item.ModelHash, ModelName: item.ModelName,
		})
	}
	response.Total = total
	return response, nil
}

func resolveChannelPerformanceMonitorScopes(scopes []model.ChannelSpeedMonitorScope) ([]model.ChannelPerformanceScope, error) {
	if len(scopes) == 0 {
		return []model.ChannelPerformanceScope{}, nil
	}
	for _, scope := range scopes {
		if scope.Type == model.ChannelSpeedScopeAll {
			if len(scopes) != 1 || scope.GroupId != 0 || scope.ChannelId != 0 || scope.ModelHash != "" {
				return []model.ChannelPerformanceScope{}, nil
			}
			return []model.ChannelPerformanceScope{{Type: model.ChannelSpeedScopeAll}}, nil
		}
	}
	groupIDs := make([]int, 0, len(scopes))
	seenIDs := make(map[int]struct{}, len(scopes))
	for _, scope := range scopes {
		if scope.GroupId <= 0 {
			continue
		}
		if _, ok := seenIDs[scope.GroupId]; ok {
			continue
		}
		seenIDs[scope.GroupId] = struct{}{}
		groupIDs = append(groupIDs, scope.GroupId)
	}
	groupCodes, err := model.GetGroupCodesByIds(groupIDs)
	if err != nil {
		return nil, err
	}
	result := make([]model.ChannelPerformanceScope, 0, len(scopes))
	seen := make(map[string]struct{}, len(scopes)*2)
	for _, scope := range scopes {
		codes := groupCodes[scope.GroupId]
		for _, code := range codes {
			hash := channelmetrics.SHA256String(code)
			entry := model.ChannelPerformanceScope{Type: scope.Type, GroupHash: hash, ChannelId: scope.ChannelId, ModelHash: scope.ModelHash}
			appendChannelSpeedScope(&result, seen, entry)
		}
	}
	return result, nil
}

func appendChannelSpeedScope(scopes *[]model.ChannelPerformanceScope, seen map[string]struct{}, scope model.ChannelPerformanceScope) {
	key := fmt.Sprintf("%s\x00%s\x00%s\x00%d", scope.Type, scope.GroupHash, scope.ModelHash, scope.ChannelId)
	if _, exists := seen[key]; exists {
		return
	}
	seen[key] = struct{}{}
	*scopes = append(*scopes, scope)
}

func channelSpeedMonitorMetaQuery(start, end int64, setting channel_metrics_setting.ChannelMetricsSetting) (dto.ChannelAnalyticsQuery, model.ChannelMetricBucketFilter) {
	query := dto.ChannelAnalyticsQuery{
		StartTimestamp: start, EndTimestamp: end,
		BucketLevel: setting.BucketLevel, BucketSeconds: int64(setting.BucketSeconds),
		TrafficSources: []string{string(channelmetrics.TrafficSourceRelay)},
		DataOrigins:    []string{string(channelmetrics.DataOriginLive)},
	}
	return query, channelObservabilityAttemptFilter(query)
}

func GetChannelSpeedMonitorData(page, pageSize int, filters ...dto.ChannelSpeedMonitorFilter) (dto.ChannelSpeedMonitorResponse, error) {
	filter := dto.ChannelSpeedMonitorFilter{}
	if len(filters) > 0 {
		filter = filters[0]
	}
	config, scopes, err := model.GetChannelSpeedMonitorConfig()
	if err != nil {
		return dto.ChannelSpeedMonitorResponse{}, err
	}
	if page < 1 || pageSize < 1 || pageSize > 100 {
		return dto.ChannelSpeedMonitorResponse{}, invalidChannelAnalyticsQuery("分页无效")
	}
	if filter.Dimension != "" && filter.Dimension != config.ModelDimension {
		if filter.Dimension != "requested" && filter.Dimension != "upstream" {
			return dto.ChannelSpeedMonitorResponse{}, invalidChannelAnalyticsQuery("模型维度无效")
		}
		for _, scope := range scopes {
			if scope.Type == model.ChannelSpeedScopeModel {
				return dto.ChannelSpeedMonitorResponse{}, invalidChannelAnalyticsQuery("请先更新模型范围")
			}
		}
		config.ModelDimension = filter.Dimension
	}
	return getChannelSpeedMonitorData(context.Background(), page, pageSize, config.AlertWindowMinutes, filter, scopes, config, time.Now().Unix())
}
func getChannelSpeedMonitorData(ctx context.Context, page, pageSize, windowMinutes int, queryFilter dto.ChannelSpeedMonitorFilter, scopes []model.ChannelSpeedMonitorScope, config model.ChannelSpeedMonitorConfig, now int64) (dto.ChannelSpeedMonitorResponse, error) {
	if err := ensureChannelAnalyticsAvailable(); err != nil {
		return dto.ChannelSpeedMonitorResponse{}, err
	}
	monitorScopes, err := resolveChannelPerformanceMonitorScopes(scopes)
	if err != nil {
		return dto.ChannelSpeedMonitorResponse{}, err
	}
	settings := channelMetricsEffectiveSetting()
	bucketSeconds := int64(settings.BucketSeconds)
	if windowMinutes <= 0 {
		windowMinutes = config.AlertWindowMinutes
	}
	if bucketSeconds <= 0 || int64(windowMinutes)*60%bucketSeconds != 0 {
		return dto.ChannelSpeedMonitorResponse{}, invalidChannelAnalyticsQuery("告警均值窗口必须是渠道指标桶窗口的整数倍")
	}
	stableEnd := floorTimestamp(now-int64(settings.FlushIntervalSeconds*2), bucketSeconds)
	if queryFilter.WindowEnd != 0 {
		if queryFilter.WindowEnd > stableEnd || queryFilter.WindowEnd%bucketSeconds != 0 || queryFilter.WindowEnd-int64(windowMinutes)*60 < now-int64(settings.RetentionDays)*86400 {
			return dto.ChannelSpeedMonitorResponse{}, invalidChannelAnalyticsQuery("invalid window_end")
		}
		stableEnd = queryFilter.WindowEnd
	}
	windowStart := stableEnd - int64(windowMinutes)*60
	if stableEnd <= 0 || windowStart <= 0 {
		return dto.ChannelSpeedMonitorResponse{}, errors.New("channel speed monitor window unavailable")
	}
	query, display := channelSpeedMonitorMetaQuery(windowStart, stableEnd, settings)
	stream := true
	display.Stream = &stream
	meta, err := channelAnalyticsMeta(query, display, false)
	if err != nil {
		return dto.ChannelSpeedMonitorResponse{}, err
	}
	reliable := channelObservabilityMetricReliable(meta, display, settings) && stableEnd <= meta.GeneratedAt-int64(settings.FlushIntervalSeconds*2)
	options := model.ChannelPerformanceQuery{
		Display: display, Requested: config.ModelDimension == "requested", Scopes: monitorScopes,
		HealthLevel: -1, SortBy: "channel_name", SortOrder: "asc", Search: strings.TrimSpace(queryFilter.Search),
		Limit: -1, Offset: 0, DisplayReliable: reliable,
	}
	if queryFilter.GroupId > 0 {
		groupCodes, err := model.GetGroupCodesByIds([]int{queryFilter.GroupId})
		if err != nil {
			return dto.ChannelSpeedMonitorResponse{}, err
		}
		codes := groupCodes[queryFilter.GroupId]
		if len(codes) == 0 {
			configView, err := GetChannelSpeedMonitorConfigView(false)
			if err != nil {
				return dto.ChannelSpeedMonitorResponse{}, err
			}
			return dto.ChannelSpeedMonitorResponse{Items: []dto.ChannelSpeedMonitorItem{}, Page: page, PageSize: pageSize, WindowStart: windowStart, WindowEnd: stableEnd, UpdatedAt: meta.LastFlushedAt, Reliable: reliable, Config: configView, Meta: meta}, nil
		}

		for _, code := range codes {
			options.Display.GroupHashes = append(options.Display.GroupHashes, channelmetrics.SHA256String(code))
		}
	}
	if queryFilter.ModelHash != "" {
		if len(queryFilter.ModelHash) != 64 {
			return dto.ChannelSpeedMonitorResponse{}, invalidChannelAnalyticsQuery("模型哈希无效")
		}
		if _, err := hex.DecodeString(queryFilter.ModelHash); err != nil {
			return dto.ChannelSpeedMonitorResponse{}, invalidChannelAnalyticsQuery("模型哈希无效")
		}
		if options.Requested {
			options.Display.RequestedModelHashes = []string{queryFilter.ModelHash}
		} else {
			options.Display.UpstreamModelHashes = []string{queryFilter.ModelHash}
		}
	}
	if queryFilter.ChannelId > 0 {
		options.Display.ChannelIds = []int{queryFilter.ChannelId}
	}
	if options.Search != "" {
		if len(options.Search) > 191 {
			return dto.ChannelSpeedMonitorResponse{}, invalidChannelAnalyticsQuery("搜索内容不能超过 191 字节")
		}
		var channelIDs []int
		if err := model.DB.Model(&model.Channel{}).Where("LOWER(name) LIKE ?", "%"+strings.ToLower(options.Search)+"%").Limit(801).Pluck("id", &channelIDs).Error; err != nil {
			return dto.ChannelSpeedMonitorResponse{}, err
		}
		if len(channelIDs) > 800 {
			return dto.ChannelSpeedMonitorResponse{}, invalidChannelAnalyticsQuery("匹配渠道过多，请缩小搜索词")
		}
		options.SearchChannelIDs = channelIDs
	}
	// Aggregate closed buckets once; canonicalize historical group aliases before paging.
	var raw []model.ChannelPerformanceRow
	if len(monitorScopes) > 0 {
		raw, err = model.SpeedBucketRows(ctx, options)
		if err != nil {
			return dto.ChannelSpeedMonitorResponse{}, err
		}
	}
	groups, err := model.GetAllGroups(true)
	if err != nil {
		return dto.ChannelSpeedMonitorResponse{}, err
	}
	ids := make([]int, 0, len(groups))
	canonical := map[int]string{}
	byHash := map[string]int{}
	for _, g := range groups {
		if !model.IsVirtualAutoCode(g.Code) {
			ids = append(ids, g.Id)
			canonical[g.Id] = g.Code

		}
	}
	for len(ids) > 0 {
		n := min(len(ids), 500)
		codes, err := model.GetGroupCodesByIds(ids[:n])
		if err != nil {
			return dto.ChannelSpeedMonitorResponse{}, err
		}
		ids = ids[n:]
		for id, list := range codes {
			for _, code := range list {
				hash := channelmetrics.SHA256String(code)
				if old, ok := byHash[hash]; ok && old != id {
					byHash[hash] = -1
				} else {
					byHash[hash] = id
				}
			}
		}
	}
	merged := map[string]model.ChannelPerformanceRow{}
	freshRows := map[string]model.ChannelPerformanceRow{}
	for _, r := range raw {
		if err := ctx.Err(); err != nil {
			return dto.ChannelSpeedMonitorResponse{}, err
		}
		id := byHash[r.GroupHash]
		if id <= 0 || queryFilter.GroupId > 0 && id != queryFilter.GroupId {
			continue
		}
		r.GroupCode = canonical[id]
		r.GroupHash = strconv.Itoa(id)
		key := channelSpeedMetricIdentityKey(r.ChannelPerformanceIdentity, r.ChannelID, r.Stream)
		sum := merged[key]
		addSpeedBucket(&sum, r)
		merged[key] = sum
		if r.BucketTs == stableEnd-bucketSeconds {
			last := freshRows[key]
			addSpeedBucket(&last, r)
			freshRows[key] = last
		}
	}
	rows := make([]model.ChannelPerformanceRow, 0, len(merged))
	for _, r := range merged {
		rows = append(rows, r)
	}
	channelIDs := map[int]struct{}{}
	for _, row := range rows {
		channelIDs[row.ChannelID] = struct{}{}
	}
	channels, err := channelObservabilityChannels(channelIDs)
	if err != nil {
		return dto.ChannelSpeedMonitorResponse{}, err
	}
	sort.Slice(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		an, bn := strings.ToLower(channels[a.ChannelID].Name), strings.ToLower(channels[b.ChannelID].Name)
		if an != bn {
			return an < bn
		}
		if a.ChannelID != b.ChannelID {
			return a.ChannelID < b.ChannelID
		}
		if a.GroupHash != b.GroupHash {
			return a.GroupHash < b.GroupHash
		}
		if a.ModelHash != b.ModelHash {
			return a.ModelHash < b.ModelHash
		}
		return !a.Stream && b.Stream
	})
	total := int64(len(rows))
	if pageSize > 0 {
		start := min((page-1)*pageSize, len(rows))
		rows = rows[start:min(start+pageSize, len(rows))]
	}
	groupNames, err := model.GetGroupDisplayNameMap()
	if err != nil {
		return dto.ChannelSpeedMonitorResponse{}, err
	}

	items := make([]dto.ChannelSpeedMonitorItem, 0, len(rows))
	for _, row := range rows {
		channel := channels[row.ChannelID]
		identity := channelObservabilityIdentity(row.ChannelPerformanceIdentity, groupNames)
		performance := channelPerformanceItem(row, identity, channel, settings, reliable)
		fresh := freshRows[channelSpeedMetricIdentityKey(row.ChannelPerformanceIdentity, row.ChannelID, row.Stream)]
		last := channelPerformanceItem(fresh, identity, channel, settings, reliable)
		coverage := settings.HealthMinimumCoverage
		speedFresh := performance.GenerationCoverage != nil && *performance.GenerationCoverage >= coverage && last.GenerationCoverage != nil && *last.GenerationCoverage >= coverage && fresh.GenerationSamples > 0 && fresh.GenerationMs > 0 && row.GenerationMs > 0 && channel.Id > 0
		ttftFresh := row.Stream && performance.TtftCoverage != nil && *performance.TtftCoverage >= coverage && last.TtftCoverage != nil && *last.TtftCoverage >= coverage && fresh.RealTtftSamples > 0 && fresh.RealTtftMs >= 0 && row.RealTtftMs >= 0 && channel.Id > 0
		var latest int64
		if fresh.GenerationSamples > 0 || fresh.RealTtftSamples > 0 {
			latest = stableEnd - bucketSeconds
		}
		items = append(items, dto.ChannelSpeedMonitorItem{
			ChannelObservabilityIdentity: identity, GroupId: byHash[channelmetrics.SHA256String(row.GroupCode)],
			ChannelId: row.ChannelID, ChannelName: performance.ChannelName, ChannelType: row.ChannelType,
			ChannelTypeName: constant.GetChannelTypeName(row.ChannelType), Stream: row.Stream,
			OutputTokens: row.GenerationTokens, SpeedFresh: speedFresh, TTFTFresh: ttftFresh, StreamTps: performance.StreamTps,
			GenerationSampleCount: row.GenerationSamples, GenerationCandidateCount: row.Candidates,
			GenerationDurationMs: row.GenerationMs, AvgTtftMs: performance.AvgTtftMs, TtftSampleCount: row.RealTtftSamples,
			SpeedSampleSufficient: reliable && speedFresh && row.GenerationSamples >= int64(config.AlertMinimumSamples) && row.GenerationMs > 0,
			TTFTSampleSufficient:  reliable && row.Stream && ttftFresh && row.RealTtftSamples >= int64(config.AlertMinimumSamples) && row.RealTtftMs >= 0,
			LatestBucketTs:        latest,
		})
	}
	var configView dto.ChannelSpeedMonitorConfigResponse
	if pageSize > 0 {
		configView, err = GetChannelSpeedMonitorConfigView(false)
		if configView.Revision != config.Revision {
			return dto.ChannelSpeedMonitorResponse{}, errors.New("monitor settings changed")
		}
	}
	if err != nil {
		return dto.ChannelSpeedMonitorResponse{}, err
	}
	return dto.ChannelSpeedMonitorResponse{
		Items: items, Total: total, Page: page, PageSize: pageSize,
		WindowStart: windowStart, WindowEnd: stableEnd, UpdatedAt: meta.LastFlushedAt,
		Reliable: reliable, Config: configView, Meta: meta,
	}, nil
}

func addSpeedBucket(sum *model.ChannelPerformanceRow, r model.ChannelPerformanceRow) {
	if sum.ChannelID == 0 {
		*sum = r
		return
	}
	sum.Attempts += r.Attempts
	sum.Successes += r.Successes
	sum.V2Attempts += r.V2Attempts
	sum.Candidates += r.Candidates
	sum.GenerationSamples += r.GenerationSamples
	sum.GenerationTokens += r.GenerationTokens
	sum.GenerationMs += r.GenerationMs
	sum.RealTtftMs += r.RealTtftMs
	sum.RealTtftSamples += r.RealTtftSamples
	sum.UsageSamples += r.UsageSamples
	sum.OutputTokens += r.OutputTokens
}
func channelSpeedMetricIdentityKey(identity model.ChannelPerformanceIdentity, channelID int, stream bool) string {
	return fmt.Sprintf("%s\x00%s\x00%d\x00%t", identity.GroupHash, identity.ModelHash, channelID, stream)
}

const (
	SystemTaskTypeChannelSpeedMonitor = "channel_speed_monitor"
	channelSpeedMonitorInterval       = time.Minute
)

type channelSpeedAlertRule struct {
	EffectiveAt     int64
	Metric          string
	TaskRevision    int64
	TaskId          int
	Threshold       float64
	WindowMinutes   int
	SustainMinutes  int
	MinimumSamples  int
	CooldownMinutes int
	Revision        int64
}

type channelSpeedMonitorSystemTaskHandler struct{}

func (channelSpeedMonitorSystemTaskHandler) Type() string { return SystemTaskTypeChannelSpeedMonitor }

func (channelSpeedMonitorSystemTaskHandler) Enabled() bool {
	if model.DB == nil || model.LOG_DB == nil {
		return false
	}
	config, _, err := model.GetChannelSpeedMonitorConfig()
	return err == nil && config.Enabled
}

func (channelSpeedMonitorSystemTaskHandler) Interval() time.Duration {
	return channelSpeedMonitorInterval
}
func (channelSpeedMonitorSystemTaskHandler) NewPayload() any { return nil }

func (channelSpeedMonitorSystemTaskHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	if err := RunChannelSpeedMonitorEvaluation(ctx, time.Now()); err != nil {
		common.SysError("channel speed monitor evaluation failed: " + err.Error())
		_ = model.FinishSystemTask(task.TaskID, runnerID, model.SystemTaskStatusFailed, nil, "channel speed monitor evaluation failed")
		return
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, model.SystemTaskStatusSucceeded, nil, ""); err != nil {
		common.SysError("channel speed monitor task result could not be saved: " + err.Error())
	}
}

func RegisterChannelSpeedMonitorSystemTask() {
	RegisterSystemTaskHandler(channelSpeedMonitorSystemTaskHandler{})
}

func RunChannelSpeedMonitorEvaluation(ctx context.Context, now time.Time) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if now.IsZero() {
		now = time.Now()
	}
	config, scopes, err := model.GetChannelSpeedMonitorConfig()
	if err != nil || !config.Enabled {
		return err
	}
	if len(scopes) == 0 {
		return nil
	}
	outputSubscriptions, err := model.ListEnabledNotificationTaskEventsForEvent(model.NotificationEventTypeChannelSpeedLow)
	if err != nil {
		return err
	}
	ttftSubscriptions, err := model.ListEnabledNotificationTaskEventsForEvent(model.NotificationEventTypeChannelTTFTSlow)
	if err != nil {
		return err
	}
	outputRules, err := channelSpeedAlertRules(outputSubscriptions, config, model.ChannelSpeedMetricOutput)
	if err != nil {
		return err
	}
	ttftRules, err := channelSpeedAlertRules(ttftSubscriptions, config, model.ChannelSpeedMetricTTFT)
	if err != nil {
		return err
	}
	settings := channelMetricsEffectiveSetting()
	bucket := int64(settings.BucketSeconds)
	if bucket <= 0 {
		return errors.New("invalid metric bucket")
	}
	end := floorTimestamp(now.Unix()-int64(settings.FlushIntervalSeconds*2), bucket)
	windows := map[int][]channelSpeedAlertRule{}
	var failures error
	for _, rule := range append(outputRules, ttftRules...) {
		if rule.WindowMinutes <= 0 || int64(rule.WindowMinutes*60)%bucket != 0 {
			failures = errors.Join(failures, fmt.Errorf("unaligned task %d", rule.TaskId))
			continue
		}
		// Require the whole rolling window, including its oldest bucket, to follow activation.
		if rule.EffectiveAt <= 0 || end-int64(rule.WindowMinutes)*60 < rule.EffectiveAt {
			continue
		}
		windows[rule.WindowMinutes] = append(windows[rule.WindowMinutes], rule)
	}
	for minutes, rules := range windows {
		if err := ctx.Err(); err != nil {
			return err
		}

		response, err := getChannelSpeedMonitorData(ctx, 1, 0, minutes, dto.ChannelSpeedMonitorFilter{}, scopes, config, now.Unix())
		if err != nil {
			failures = errors.Join(failures, err)
			continue
		}
		if response.WindowEnd != end {
			continue
		}
		states, err := model.ListActiveChannelSpeedMonitorAlertStates(alertRuleTaskIDs(rules))
		if err != nil {
			return err
		}
		for _, rule := range rules {
			kind := model.NotificationEventTypeChannelSpeedLow
			if rule.Metric == model.ChannelSpeedMetricTTFT {
				kind = model.NotificationEventTypeChannelTTFTSlow
			}
			missing := map[string]model.ChannelSpeedMonitorAlertState{}
			for _, state := range states {
				if state.TaskId == rule.TaskId && state.Metric == rule.Metric {
					missing[state.StateKey] = state
				}
			}
			batch := make([]model.ChannelSpeedObservation, 0, 64)
			flush := func() error {
				if err := ctx.Err(); err != nil {
					return err
				}
				err := model.ApplySpeedObservations(ctx, batch, now.Unix())
				batch = batch[:0]
				return err
			}
			for _, item := range response.Items {
				if err := ctx.Err(); err != nil {
					return err
				}
				if !item.Stream || item.GroupId <= 0 || item.ModelHash == "" {
					continue
				}
				key := channelSpeedAlertStateKey(rule.Metric, fmt.Sprintf("%d:%s:%s:%d", item.GroupId, config.ModelDimension, item.ModelHash, item.ChannelId))
				prev, exists := missing[key]
				delete(missing, key)
				if prev.LastWindowEndTs >= end {
					continue
				}
				value, samples, valid := outputSpeedValue(item), item.GenerationSampleCount, item.SpeedFresh && item.StreamTps != nil
				if rule.Metric == model.ChannelSpeedMetricTTFT {
					value, samples, valid = ttftSeconds(item.AvgTtftMs), item.TtftSampleCount, item.TTFTFresh && item.AvgTtftMs != nil
				}
				valid = valid && response.Reliable && samples >= int64(rule.MinimumSamples)
				exceeded := valid && (rule.Metric == model.ChannelSpeedMetricOutput && value < rule.Threshold || rule.Metric == model.ChannelSpeedMetricTTFT && value > rule.Threshold)
				if !exists && !exceeded {
					continue
				}
				ev := model.ChannelSpeedAlertEvaluation{TaskId: rule.TaskId, TaskRevision: rule.TaskRevision, MonitorRevision: config.AlertRevision, ConfigRevision: rule.Revision, StateKey: key, Metric: rule.Metric, GroupId: item.GroupId, GroupCode: item.Group, GroupName: item.GroupName, ModelDimension: config.ModelDimension, ModelHash: item.ModelHash, ModelName: item.ModelName, ChannelId: item.ChannelId, ChannelName: item.ChannelName, Stream: true, WindowStartTs: response.WindowStart, WindowEndTs: end, BucketSeconds: bucket, Valid: valid, Exceeded: exceeded, Value: value, EffectiveSamples: samples, SustainSeconds: int64(rule.SustainMinutes) * 60, CooldownSeconds: int64(rule.CooldownMinutes) * 60}
				_, payload := buildChannelSpeedAlertMessage(rule.Metric, ev, rule.Threshold, false)
				batch = append(batch, model.ChannelSpeedObservation{ChannelSpeedAlertEvaluation: ev, EventType: kind, EventKey: fmt.Sprintf("speed:%d:%s:%d:%d:%d", rule.TaskId, key, end, config.AlertRevision, rule.TaskRevision), Payload: payload})
				if len(batch) == cap(batch) {
					failures = errors.Join(failures, flush())
				}
			}
			for _, state := range missing {
				if state.LastWindowEndTs >= end || state.ConditionStartTs == 0 {
					continue
				}
				batch = append(batch, model.ChannelSpeedObservation{EventType: kind, ChannelSpeedAlertEvaluation: model.ChannelSpeedAlertEvaluation{TaskId: rule.TaskId, StateKey: state.StateKey, GroupId: state.GroupId, Metric: rule.Metric, MonitorRevision: config.AlertRevision, TaskRevision: rule.TaskRevision, ConfigRevision: rule.Revision, WindowStartTs: response.WindowStart, WindowEndTs: end, BucketSeconds: bucket}})
				if len(batch) == cap(batch) {
					failures = errors.Join(failures, flush())
				}
			}
			failures = errors.Join(failures, flush())
		}
	}
	return failures
}

func outputSpeedValue(item dto.ChannelSpeedMonitorItem) float64 {
	if item.StreamTps == nil {
		return 0
	}
	return *item.StreamTps
}

func ttftSeconds(value *float64) float64 {
	if value == nil {
		return 0
	}
	return *value / 1000
}

func uniqueInts(values []int) []int {
	seen := make(map[int]struct{}, len(values))
	result := make([]int, 0, len(values))
	for _, value := range values {
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	return result
}

func channelSpeedAlertRules(events []model.NotificationTaskEvent, config model.ChannelSpeedMonitorConfig, metric string) ([]channelSpeedAlertRule, error) {
	rules := make([]channelSpeedAlertRule, 0, len(events))
	for _, event := range events {
		alert := model.NotificationSpeedAlertConfig{
			OutputSpeedBelow: config.AlertOutputSpeedBelow, TTFTAboveSeconds: config.AlertTTFTAboveSeconds,
			WindowMinutes: config.AlertWindowMinutes, SustainMinutes: config.AlertSustainMinutes,
			MinimumSamples: config.AlertMinimumSamples, CooldownMinutes: config.AlertCooldownMinutes,
		}
		if strings.TrimSpace(event.AlertConfig) != "" {
			if err := common.UnmarshalJsonStr(event.AlertConfig, &alert); err != nil {
				return nil, fmt.Errorf("invalid alert configuration for notification task %d: %w", event.TaskId, err)
			}
		}
		threshold := alert.OutputSpeedBelow
		if metric == model.ChannelSpeedMetricTTFT {
			threshold = alert.TTFTAboveSeconds
		}
		versionBytes := sha256.Sum256([]byte(fmt.Sprintf("%d\x00%s", config.AlertRevision, event.AlertConfig)))
		version := int64(binary.BigEndian.Uint64(versionBytes[:8]) & 0x7fffffffffffffff)
		rules = append(rules, channelSpeedAlertRule{
			EffectiveAt: max(config.EffectiveAt, event.EffectiveAt), Metric: metric, TaskRevision: event.TaskRevision, TaskId: event.TaskId, Threshold: threshold, WindowMinutes: alert.WindowMinutes,
			SustainMinutes: alert.SustainMinutes, MinimumSamples: alert.MinimumSamples,
			CooldownMinutes: alert.CooldownMinutes, Revision: version,
		})
	}
	return rules, nil
}

func alertRuleTaskIDs(rules []channelSpeedAlertRule) []int {
	ids := make([]int, 0, len(rules))
	for _, rule := range rules {
		ids = append(ids, rule.TaskId)
	}
	return uniqueInts(ids)
}

func channelSpeedAlertStateKey(metric, entityKey string) string {
	return channelmetrics.SHA256String(metric + "\x00" + entityKey)
}

func buildChannelSpeedAlertMessage(metric string, evaluation model.ChannelSpeedAlertEvaluation, threshold float64, recovered bool) (string, map[string]any) {
	eventType := model.NotificationEventTypeChannelSpeedLow
	metricLabel, unit := "输出速度", "token/s"
	if metric == model.ChannelSpeedMetricTTFT {
		eventType, metricLabel, unit = model.NotificationEventTypeChannelTTFTSlow, "首字等待", "s"
	}
	if recovered {
		eventType = model.NotificationEventTypeChannelSpeedRecovered
	}
	value := evaluation.Value
	payload := map[string]any{
		"group": evaluation.GroupName, "group_name": evaluation.GroupName,
		"model_dimension": evaluation.ModelDimension, "model": evaluation.ModelName, "model_name": evaluation.ModelName,
		"channel_name": evaluation.ChannelName, "channel_id": evaluation.ChannelId, "stream": evaluation.Stream,
		"metric_label": metricLabel, "metric_value": value, "metric_unit": unit, "threshold": threshold,
		"effective_samples": evaluation.EffectiveSamples,
		"window_seconds":    int64(0), "duration_seconds": int64(0), "create_time": time.Now().Unix(),
	}
	payload["window_seconds"] = evaluation.WindowEndTs - evaluation.WindowStartTs
	return eventType, payload
}
