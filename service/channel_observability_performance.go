package service

import (
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/channel_metrics_setting"
)

func channelPerformanceOptions(query ChannelObservabilityQuery, withHealth bool) (model.ChannelPerformanceQuery, dto.ChannelAnalyticsMeta, error) {
	if err := ensureChannelAnalyticsAvailable(); err != nil {
		return model.ChannelPerformanceQuery{}, dto.ChannelAnalyticsMeta{}, err
	}
	settings := channelMetricsEffectiveSetting()
	display := channelObservabilityAttemptFilter(query.ChannelAnalyticsQuery)
	meta, err := channelAnalyticsMeta(query.ChannelAnalyticsQuery, display, false)
	if err != nil {
		return model.ChannelPerformanceQuery{}, meta, err
	}
	options := model.ChannelPerformanceQuery{
		Display: display, Rules: settings, Requested: query.ModelDimension != "upstream", HealthLevel: query.HealthLevel,
		Search: query.Search, SortBy: query.SortBy, SortOrder: query.SortOrder, Limit: query.PageSize, Offset: (query.Page - 1) * query.PageSize,
		DisplayReliable: channelObservabilityMetricReliable(meta, display, settings),
	}
	if query.Search != "" {
		const searchLimit = 800
		pattern := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(query.Search))
		if err := model.DB.Model(&model.Channel{}).Where("LOWER(name) LIKE ? ESCAPE '!'", "%"+pattern+"%").Limit(searchLimit+1).Pluck("id", &options.SearchChannelIDs).Error; err != nil {
			return options, meta, err
		}
		if len(options.SearchChannelIDs) > searchLimit {
			return options, meta, invalidChannelAnalyticsQuery("匹配的渠道太多，请缩小搜索词")
		}
	}
	if withHealth {
		err = applyChannelHealthWindow(query, &options)
	}
	return options, meta, err
}

func applyChannelHealthWindow(query ChannelObservabilityQuery, options *model.ChannelPerformanceQuery) error {
	window := query.HealthWindow
	if window.BaselineStart <= 0 || window.CurrentStart <= 0 || window.CurrentEnd <= window.CurrentStart {
		return nil
	}
	settings := options.Rules
	options.Current, options.Baseline = options.Display, options.Display
	options.Current.StartTs, options.Current.EndTs = window.CurrentStart, window.CurrentEnd
	options.Baseline.StartTs, options.Baseline.EndTs = window.BaselineStart, window.BaselineEnd
	for index, filter := range []model.ChannelMetricBucketFilter{options.Current, options.Baseline} {
		windowQuery := query.ChannelAnalyticsQuery
		windowQuery.StartTimestamp = filter.StartTs
		windowQuery.EndTimestamp = filter.EndTs
		windowMeta, err := channelAnalyticsMeta(windowQuery, filter, false)
		if err != nil {
			return err
		}
		reliable := channelObservabilityMetricReliable(windowMeta, filter, settings) && filter.EndTs <= windowMeta.GeneratedAt-int64(settings.FlushIntervalSeconds)*2
		if index == 0 {
			options.CurrentReliable = reliable
		} else {
			options.BaselineReliable = reliable
		}
	}
	return nil
}

func GetChannelModelPerformance(query ChannelObservabilityQuery) (dto.ChannelModelPerformanceResponse, error) {
	options, meta, err := channelPerformanceOptions(query, true)
	if err != nil {
		return dto.ChannelModelPerformanceResponse{}, err
	}
	db := query.logDB()
	identities, total, err := model.QueryChannelPerformanceModels(db, options)
	if err != nil {
		return dto.ChannelModelPerformanceResponse{}, err
	}
	groups := channelAnalyticsGroupDisplayNames()
	items := make([]dto.ChannelModelPerformanceItem, 0, len(identities))
	pageOptions := options
	pageOptions.Limit, pageOptions.Offset = query.ChannelPageSize, (query.ChannelPage-1)*query.ChannelPageSize
	pages, err := model.QueryChannelPerformanceModelPages(db, pageOptions, identities)
	if err != nil {
		return dto.ChannelModelPerformanceResponse{}, err
	}
	channelIDs := make(map[int]struct{})
	for index, identity := range identities {
		page := pages[index]
		for _, row := range page.Rows {
			channelIDs[row.ChannelID] = struct{}{}
		}
		items = append(items, dto.ChannelModelPerformanceItem{
			ChannelObservabilityIdentity: channelObservabilityIdentity(identity, groups), ChannelTotal: page.Total,
			ChannelPage: query.ChannelPage, ChannelPageSize: query.ChannelPageSize, Channels: make([]dto.ChannelPerformanceItem, 0, len(page.Rows)),
		})
	}
	channels, err := channelObservabilityChannels(channelIDs)
	if err != nil {
		return dto.ChannelModelPerformanceResponse{}, err
	}
	for index, page := range pages {
		item := &items[index]
		for _, row := range page.Rows {
			item.Channels = append(item.Channels, channelPerformanceItem(row, item.ChannelObservabilityIdentity, channels[row.ChannelID], options.Rules, options.DisplayReliable))
		}
	}
	return dto.ChannelModelPerformanceResponse{ChannelObservabilityPage: channelObservabilityPage(query.ChannelAnalyticsQuery, meta, items, total), HealthWindow: query.HealthWindow}, nil
}

func GetChannelPerformanceTrend(query ChannelObservabilityQuery) (dto.ChannelPerformanceTrendResponse, error) {
	options, meta, err := channelPerformanceOptions(query, false)
	if err != nil {
		return dto.ChannelPerformanceTrendResponse{}, err
	}
	rows, total, err := model.QueryChannelPerformanceRows(query.logDB(), options, true)
	if err != nil {
		return dto.ChannelPerformanceTrendResponse{}, err
	}
	groups := channelAnalyticsGroupDisplayNames()
	channelIDs := make(map[int]struct{})
	for _, row := range rows {
		channelIDs[row.ChannelID] = struct{}{}
	}
	channels, err := channelObservabilityChannels(channelIDs)
	if err != nil {
		return dto.ChannelPerformanceTrendResponse{}, err
	}
	points := make([]dto.ChannelPerformanceTrendPoint, 0, len(rows))
	for _, row := range rows {
		identity := channelObservabilityIdentity(row.ChannelPerformanceIdentity, groups)
		points = append(points, dto.ChannelPerformanceTrendPoint{
			ChannelObservabilityIdentity: identity, BucketTs: row.BucketTs,
			ChannelPerformanceItem: channelPerformanceItem(row, identity, channels[row.ChannelID], options.Rules, options.DisplayReliable),
		})
	}
	return dto.ChannelPerformanceTrendResponse{ChannelObservabilityWindow: channelObservabilityWindow(query.ChannelAnalyticsQuery), Points: points,
		Total: total, Page: query.Page, PageSize: query.PageSize, Meta: meta}, nil
}

func GetChannelHealthOverview(query ChannelObservabilityQuery) (dto.ChannelHealthResponse, error) {
	options, meta, err := channelPerformanceOptions(query, true)
	if err != nil {
		return dto.ChannelHealthResponse{}, err
	}
	db := query.logDB()
	rows, levelCounts, err := model.QueryChannelHealthOverview(db, options)
	if err != nil {
		return dto.ChannelHealthResponse{}, err
	}
	counts := make(map[string]int64, len(channelHealthLevels))
	var total int64
	for level, name := range channelHealthLevels {
		counts[name] = levelCounts[level]
		if query.HealthLevel < 0 || query.HealthLevel == level {
			total += levelCounts[level]
		}
	}
	groups := channelAnalyticsGroupDisplayNames()
	channelIDs := make(map[int]struct{}, len(rows))
	for _, row := range rows {
		channelIDs[row.ChannelID] = struct{}{}
	}
	channels, err := channelObservabilityChannels(channelIDs)
	if err != nil {
		return dto.ChannelHealthResponse{}, err
	}
	evidence, err := model.QueryChannelHealthEvidence(db, options, rows, 30)
	if err != nil {
		return dto.ChannelHealthResponse{}, err
	}
	items := make([]dto.ChannelHealthItem, 0, len(rows))
	for _, row := range rows {
		item := dto.ChannelHealthItem{
			ChannelId: row.ChannelID, ChannelType: row.ChannelType, ChannelName: row.ChannelName, ChannelAttemptCount: row.Attempts,
			HealthLevel: channelHealthLevels[row.HealthLevel], AffectedModelCount: row.AffectedModels, HealthReasons: []dto.ChannelHealthReason{},
		}
		if channel := channels[row.ChannelID]; channel.Id > 0 {
			item.ChannelName, item.ChannelType = channel.Name, channel.Type
		}
		for _, modelRow := range evidence[row.ChannelID] {
			identity := channelObservabilityIdentity(modelRow.ChannelPerformanceIdentity, groups)
			item.HealthReasons = append(item.HealthReasons, channelHealthReasons(modelRow, identity, options.Rules)...)
		}
		sortChannelHealthReasons(item.HealthReasons)
		items = append(items, item)
	}
	return dto.ChannelHealthResponse{ChannelObservabilityPage: channelObservabilityPage(query.ChannelAnalyticsQuery, meta, items, total),
		HealthWindow: query.HealthWindow, LevelCounts: counts, BaselineStart: query.HealthWindow.BaselineStart, BaselineEnd: query.HealthWindow.BaselineEnd}, nil
}

func channelObservabilityChannels(ids map[int]struct{}) (map[int]model.Channel, error) {
	channelIDs := make([]int, 0, len(ids))
	for id := range ids {
		channelIDs = append(channelIDs, id)
	}
	result := make(map[int]model.Channel, len(ids))
	for len(channelIDs) > 0 {
		size := min(500, len(channelIDs))
		channels, err := currentChannelMetadata(channelIDs[:size])
		if err != nil {
			return nil, err
		}
		for id, channel := range channels {
			result[id] = channel
		}
		channelIDs = channelIDs[size:]
	}
	return result, nil
}

func channelPerformanceItem(row model.ChannelPerformanceRow, identity dto.ChannelObservabilityIdentity, channel model.Channel, rules channel_metrics_setting.ChannelMetricsSetting, reliable bool) dto.ChannelPerformanceItem {
	item := dto.ChannelPerformanceItem{
		ChannelId: row.ChannelID, ChannelName: row.ChannelName, ChannelType: row.ChannelType, Stream: row.Stream,
		ChannelAttemptCount: row.Attempts, FailureCount: row.Attempts - row.Successes, QualityEligibleCount: row.QualityEligible, QualitySuccessCount: row.QualitySuccess,
		AttemptSuccessRate: ratioPointer(row.Successes, row.Attempts), ChannelQualitySuccessRate: ratioPointer(row.QualitySuccess, row.QualityEligible),
		UsageSampleCount: row.UsageSamples, OutputTokens: row.OutputTokens, GenerationSampleCount: row.GenerationSamples, GenerationCandidateCount: row.Candidates,
		GenerationOutputTokens: row.GenerationTokens, GenerationDurationMs: row.GenerationMs,
		TtftSampleCount: row.RealTtftSamples, AvgTtftMs: averagePointer(row.RealTtftMs, row.RealTtftSamples),
		HealthLevel: channelHealthLevels[row.HealthLevel], HealthReasons: channelHealthReasons(row, identity, rules),
	}
	if channel.Id > 0 {
		item.ChannelName, item.ChannelType = channel.Name, channel.Type
	}
	if row.Stream && row.GenerationMs > 0 && row.GenerationTokens > 0 && row.GenerationSamples > 0 {
		speed := 1000 * float64(row.GenerationTokens) / float64(row.GenerationMs)
		item.StreamTps = &speed
	}
	if row.Stream && reliable && row.V2Attempts == row.Attempts {
		item.GenerationCoverage = ratioPointer(row.GenerationSamples, row.Candidates)
		item.TtftCoverage = ratioPointer(row.RealTtftSamples, row.Successes)
		item.GenerationExclusions = map[string]int64{"missing_timing": row.Candidates - row.GenerationSamples, "missing_usage": row.Successes - row.UsageSamples, "no_output_tokens": row.UsageSamples - row.Candidates}
		item.SpeedRankEligible = item.StreamTps != nil && item.GenerationCoverage != nil && *item.GenerationCoverage >= rules.HealthMinimumCoverage && row.GenerationSamples >= int64(rules.HealthMinimumSamples)
	}
	if item.GenerationExclusions == nil {
		item.GenerationExclusions = map[string]int64{}
	}
	return item
}

func channelHealthReasons(row model.ChannelPerformanceRow, identity dto.ChannelObservabilityIdentity, rules channel_metrics_setting.ChannelMetricsSetting) []dto.ChannelHealthReason {
	reasons := make([]dto.ChannelHealthReason, 0, 3)
	for _, evidence := range []struct {
		code, metric                                         string
		level                                                int
		current, baseline, currentCoverage, baselineCoverage *float64
		currentCount, baselineCount                          int64
		attention, abnormal, attentionValue, abnormalValue   float64
	}{
		{"quality_success_rate_low", "quality_success_rate", row.QualityLevel, row.HealthQualityRate, nil, ratioPointer(row.HealthQualityEligible, row.HealthAttempts), nil, row.HealthQualityEligible, 0, rules.HealthSuccessAttention, rules.HealthSuccessAbnormal, 0, 0},
		{"stream_speed_decline", "stream_tps", row.SpeedLevel, row.HealthSpeed, row.BaselineSpeed, row.HealthGenerationCoverage, row.BaselineGenerationCoverage, row.HealthGenerationSamples, row.BaselineGenerationSamples, rules.HealthSpeedDropAttention, rules.HealthSpeedDropAbnormal, 0, 0},
		{"ttft_increase", "ttft", row.TtftLevel, row.HealthTtft, row.BaselineTtft, row.HealthTtftCoverage, row.BaselineTtftCoverage, row.HealthTtftSamples, row.BaselineTtftSamples, rules.HealthTtftRatioAttention, rules.HealthTtftRatioAbnormal, float64(rules.HealthTtftMsAttention), float64(rules.HealthTtftMsAbnormal)},
	} {
		if evidence.metric != "quality_success_rate" && !row.Stream || evidence.level == 1 || evidence.level == 0 && row.HealthLevel != 0 {
			continue
		}
		reason := dto.ChannelHealthReason{ChannelObservabilityIdentity: identity, Code: evidence.code, Metric: evidence.metric,
			Level: channelHealthLevels[evidence.level], Stream: row.Stream, CurrentValue: evidence.current, BaselineValue: evidence.baseline,
			CurrentSamples: evidence.currentCount, BaselineSamples: evidence.baselineCount, CurrentCoverage: evidence.currentCoverage, BaselineCoverage: evidence.baselineCoverage,
			MinimumCurrentSamples: rules.HealthMinimumSamples, MinimumCoverage: rules.HealthMinimumCoverage}
		if evidence.metric != "quality_success_rate" {
			reason.MinimumBaselineSamples = rules.HealthBaselineMinimumSamples
		}
		switch evidence.level {
		case 0:
			reason.Code = "insufficient_data"
		case 2:
			reason.Threshold = &evidence.attention
			reason.MinimumCurrentValue = evidence.attentionValue
		case 3:
			reason.Threshold = &evidence.abnormal
			reason.MinimumCurrentValue = evidence.abnormalValue
		}
		reasons = append(reasons, reason)
	}
	sortChannelHealthReasons(reasons)
	return reasons
}

func sortChannelHealthReasons(reasons []dto.ChannelHealthReason) {
	sort.SliceStable(reasons, func(left, right int) bool {
		return reasons[left].Level == "abnormal" && reasons[right].Level != "abnormal"
	})
}
