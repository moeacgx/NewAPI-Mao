package service

import (
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelOverviewAliasPreservesOriginalHealthBeforePaging(t *testing.T) {
	installChannelMetricTestRuntime(t)
	db := setupChannelAnalyticsTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Group{}, &model.GroupAlias{}, &model.AutoGroupMember{}, &model.ChannelSpeedMonitorConfig{}))
	require.NoError(t, model.EnsureChannelSpeedMonitorConfig())
	end := time.Now().Unix()/300*300 - 600
	group := model.Group{Code: "current", Name: "企业组", CreatedTime: end - 172800}
	require.NoError(t, db.Create(&group).Error)
	require.NoError(t, db.Create(&model.GroupAlias{GroupId: group.Id, Alias: "former", CreatedAt: end - 172800}).Error)
	require.NoError(t, db.Create(&model.Channel{Id: 7, Name: "渠道甲", Key: "fixture", Type: 1}).Error)
	for _, sample := range []struct {
		code             string
		attempts, ok     int64
		output, duration int64
	}{
		{"former", 100, 80, 240, 2000},
		{"current", 900, 900, 360, 8000},
	} {
		row := channelAnalyticsTestBucket(end-300, sample.code, "channel_attempt", "success", sample.attempts, sample.ok)
		row.ChannelPresent, row.ChannelId, row.ChannelType, row.Stream = true, 7, 1, true
		row.Group, row.GroupHash = sample.code, channelmetrics.SHA256String(sample.code)
		row.RequestedModelPresent, row.RequestedModel, row.RequestedModelHash = true, "alpha", channelmetrics.SHA256String("alpha")
		row.QualityEligibleCount, row.QualitySuccessCount, row.ObservabilityV2Count = sample.attempts, sample.ok, sample.attempts
		row.CacheUsageOutput, row.CacheUsageOutputCount, row.UsageSampleCount = sample.output, sample.ok, sample.ok
		row.GenerationCandidateCount, row.GenerationSampleCount = sample.ok, sample.ok
		row.GenerationOutputTokens, row.GenerationDurationMs = sample.output, sample.duration
		row.RealTtftCount, row.RealTtftSumMs = sample.ok, sample.ok*500
		require.NoError(t, db.Create(&row).Error)
		baseline := row
		baseline.Id, baseline.BucketTs = 0, end-2100
		baseline.EventCount, baseline.SuccessCount, baseline.ObservabilityV2Count = 100, 100, 100
		baseline.QualityEligibleCount, baseline.QualitySuccessCount = 100, 100
		baseline.GenerationCandidateCount, baseline.GenerationSampleCount = 100, 100
		baseline.GenerationOutputTokens, baseline.GenerationDurationMs = 450, 10000
		baseline.RealTtftCount, baseline.RealTtftSumMs = 100, 50000
		require.NoError(t, db.Create(&baseline).Error)
	}
	query, err := ParseChannelObservabilityQuery(url.Values{"end_timestamp": {strconv.FormatInt(end, 10)}, "data_origin": {"live"}}, ChannelObservabilityHealth)
	require.NoError(t, err)
	health, err := GetChannelHealthOverview(query)
	require.NoError(t, err)
	require.Len(t, health.Items, 1)
	require.Equal(t, "abnormal", health.Items[0].HealthLevel)
	performance, err := GetChannelModelPerformance(query)
	require.NoError(t, err)
	require.Len(t, performance.Items, 2)
	levels := map[string]string{}
	for _, item := range performance.Items {
		require.Len(t, item.Channels, 1)
		levels[item.Group] = item.Channels[0].HealthLevel
	}
	assert.Equal(t, map[string]string{"former": "abnormal", "current": "normal"}, levels)
	read := func(axis string, source bool, page int) impactResult {
		t.Helper()
		params := url.Values{
			"view": {"overview"}, "axis": {axis}, "locked": {"1"}, "page": {strconv.Itoa(page)}, "page_size": {"1"},
			"channel_ids": {"7"}, "data_origin": {"live"}, "start_timestamp": {strconv.FormatInt(end-300, 10)}, "end_timestamp": {strconv.FormatInt(end, 10)},
		}
		if source {
			params.Set("groups", "current")
			params.Set("health_level", health.Items[0].HealthLevel)
			params.Set("health_start_timestamp", strconv.FormatInt(health.HealthWindow.CurrentStart, 10))
			params.Set("health_end_timestamp", strconv.FormatInt(health.HealthWindow.CurrentEnd, 10))
			params.Set("baseline_start_timestamp", strconv.FormatInt(health.HealthWindow.BaselineStart, 10))
		}
		q, err := ParseChannelObservabilityQuery(params, ChannelObservabilityImpact)
		require.NoError(t, err)
		response, err := GetChannelImpact(q)
		require.NoError(t, err)
		return response.(impactResult)
	}
	for _, source := range []bool{true, false} {
		result := read("attention", source, 1)
		require.Len(t, result.Items, 1)
		assert.EqualValues(t, 1, result.Total)
		assert.Equal(t, 1, result.Summary.Attention)
		assert.Equal(t, 1, result.Summary.Abnormal)
		item := result.Items[0]
		assert.Equal(t, "企业组", item.GroupName)
		assert.Equal(t, "alpha", item.ModelName)
		assert.Equal(t, 7, item.ChannelID)
		assert.Equal(t, "abnormal", item.HealthLevel)
		require.Len(t, item.HealthReasons, 1)
		assert.Equal(t, "quality_success_rate_low", item.HealthReasons[0].Code)
		assert.EqualValues(t, 100, item.HealthReasons[0].CurrentSamples)
		require.NotNil(t, item.HealthReasons[0].CurrentValue)
		assert.InDelta(t, 0.8, *item.HealthReasons[0].CurrentValue, 1e-8)
		assert.EqualValues(t, 1000, item.Calls)
		assert.EqualValues(t, 20, item.Failures)
		require.NotNil(t, item.Rate)
		assert.InDelta(t, 0.02, *item.Rate, 1e-8)
		require.NotNil(t, item.CacheOutput)
		assert.EqualValues(t, 600, *item.CacheOutput)
		require.NotNil(t, item.Speed)
		assert.Equal(t, 60.0, *item.Speed)
	}
	next := read("attention", true, 2)
	assert.Empty(t, next.Items)
	assert.EqualValues(t, 1, next.Total)
	assert.EqualValues(t, 1000, next.Summary.Calls)
	assert.Equal(t, 1, read("models", false, 1).Summary.Attention)
}

func TestChannelOverviewHealthDrillKeepsCurrentEvidenceAndYesterdayUsage(t *testing.T) {
	installChannelMetricTestRuntime(t)
	db := setupChannelAnalyticsTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Group{}, &model.GroupAlias{}, &model.AutoGroupMember{}, &model.ChannelSpeedMonitorConfig{}))
	require.NoError(t, model.EnsureChannelSpeedMonitorConfig())
	end := time.Now().Unix()/300*300 - 600
	yesterday := end - 86400
	require.NoError(t, db.Create(&model.Group{Code: "vip", Name: "企业组", CreatedTime: yesterday - 86400}).Error)
	require.NoError(t, db.Create(&model.Channel{Id: 7, Name: "渠道甲", Key: "fixture", Type: 1}).Error)
	for _, sample := range []struct {
		model string
		at    int64
		n, ok int64
	}{
		{"alpha", yesterday, 200, 200},
		{"alpha", end - 300, 100, 80},
		{"new", end - 300, 50, 30},
		{"old", yesterday, 600, 300},
	} {
		row := channelAnalyticsTestBucket(sample.at, sample.model+strconv.FormatInt(sample.at, 10), "channel_attempt", "success", sample.n, sample.ok)
		row.ChannelPresent, row.ChannelId, row.ChannelType = true, 7, 1
		row.Group, row.GroupHash = "vip", channelmetrics.SHA256String("vip")
		row.RequestedModelPresent, row.RequestedModel, row.RequestedModelHash = true, sample.model, channelmetrics.SHA256String(sample.model)
		row.QualityEligibleCount, row.QualitySuccessCount, row.ObservabilityV2Count = sample.n, sample.ok, sample.n
		row.CacheUsageOutput, row.CacheUsageOutputCount, row.UsageSampleCount = sample.ok*5, sample.ok, sample.ok
		require.NoError(t, db.Create(&row).Error)
	}
	query, err := ParseChannelObservabilityQuery(url.Values{"end_timestamp": {strconv.FormatInt(end, 10)}, "data_origin": {"live"}}, ChannelObservabilityHealth)
	require.NoError(t, err)
	health, err := GetChannelHealthOverview(query)
	require.NoError(t, err)
	require.Len(t, health.Items, 1)
	require.Equal(t, "abnormal", health.Items[0].HealthLevel)
	params := url.Values{
		"view": {"overview"}, "axis": {"attention"}, "locked": {"1"}, "health_level": {health.Items[0].HealthLevel},
		"channel_ids": {"7"}, "groups": {"vip"}, "data_origin": {"live"}, "page_size": {"1"},
		"start_timestamp": {strconv.FormatInt(yesterday, 10)}, "end_timestamp": {strconv.FormatInt(yesterday+300, 10)},
		"health_start_timestamp":   {strconv.FormatInt(health.HealthWindow.CurrentStart, 10)},
		"health_end_timestamp":     {strconv.FormatInt(health.HealthWindow.CurrentEnd, 10)},
		"baseline_start_timestamp": {strconv.FormatInt(health.HealthWindow.BaselineStart, 10)},
	}
	params.Set("health_level", "normal")
	normalQuery, err := ParseChannelObservabilityQuery(params, ChannelObservabilityImpact)
	require.NoError(t, err)
	normalResponse, err := GetChannelImpact(normalQuery)
	require.NoError(t, err)
	normalResult := normalResponse.(impactResult)
	assert.Empty(t, normalResult.Items)
	assert.Zero(t, normalResult.Total)
	params.Set("health_level", "abnormal")
	for page, name := range []string{"alpha", "new"} {
		params.Set("page", strconv.Itoa(page+1))
		q, err := ParseChannelObservabilityQuery(params, ChannelObservabilityImpact)
		require.NoError(t, err)
		response, err := GetChannelImpact(q)
		require.NoError(t, err)
		result := response.(impactResult)
		require.Equal(t, &health.HealthWindow, result.HealthWindow)
		assert.Equal(t, yesterday, result.StartTimestamp)
		assert.Equal(t, yesterday+300, result.EndTimestamp)
		assert.EqualValues(t, 2, result.Total)
		assert.EqualValues(t, 2, result.Summary.Attention)
		assert.EqualValues(t, 200, result.Summary.Calls)
		assert.Zero(t, result.Summary.Failures)
		require.Len(t, result.Items, 1)
		item := result.Items[0]
		assert.Equal(t, name, item.ModelName)
		assert.Equal(t, "企业组", item.GroupName)
		assert.Equal(t, 7, item.ChannelID)
		require.NotEmpty(t, item.HealthReasons)
		require.NotNil(t, item.HealthReasons[0].CurrentValue)
		assert.InDelta(t, []float64{0.8, 0.6}[page], *item.HealthReasons[0].CurrentValue, 1e-8)
		if page == 0 {
			require.NotNil(t, item.CacheOutput)
			assert.EqualValues(t, 1000, *item.CacheOutput)
		} else {
			assert.Zero(t, item.Calls)
			assert.Nil(t, item.CacheOutput)
		}
	}
	params.Del("health_end_timestamp")
	_, err = ParseChannelObservabilityQuery(params, ChannelObservabilityImpact)
	assert.Error(t, err)
}

func TestChannelOverviewHealthSourceKeepsChannelMembershipAndCombinationEvidence(t *testing.T) {
	installChannelMetricTestRuntime(t)
	db := setupChannelAnalyticsTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Group{}, &model.GroupAlias{}, &model.AutoGroupMember{}, &model.ChannelSpeedMonitorConfig{}))
	require.NoError(t, model.EnsureChannelSpeedMonitorConfig())
	end := time.Now().Unix()/300*300 - 600
	require.NoError(t, db.Create(&model.Group{Code: "vip", Name: "企业组", CreatedTime: end - 172800}).Error)
	require.NoError(t, db.Create(&model.Channel{Id: 7, Name: "渠道甲", Key: "fixture", Type: 1}).Error)
	for _, sample := range []struct {
		name string
		ok   int64
	}{{"alpha", 80}, {"beta", 100}} {
		row := channelAnalyticsTestBucket(end-300, sample.name, "channel_attempt", "success", 100, sample.ok)
		row.ChannelPresent, row.ChannelId, row.ChannelType = true, 7, 1
		row.Group, row.GroupHash = "vip", channelmetrics.SHA256String("vip")
		row.RequestedModelPresent, row.RequestedModel, row.RequestedModelHash = true, sample.name, channelmetrics.SHA256String(sample.name)
		row.UpstreamModelPresent, row.UpstreamModel, row.UpstreamModelHash = true, "up-"+sample.name, channelmetrics.SHA256String("up-"+sample.name)
		row.QualityEligibleCount, row.QualitySuccessCount, row.ObservabilityV2Count = 100, sample.ok, 100
		require.NoError(t, db.Create(&row).Error)
	}
	query, err := ParseChannelObservabilityQuery(url.Values{"end_timestamp": {strconv.FormatInt(end, 10)}, "data_origin": {"live"}}, ChannelObservabilityHealth)
	require.NoError(t, err)
	health, err := GetChannelHealthOverview(query)
	require.NoError(t, err)
	assert.EqualValues(t, 1, health.LevelCounts["abnormal"])
	assert.Zero(t, health.LevelCounts["normal"])
	params := url.Values{
		"view": {"overview"}, "axis": {"records"}, "locked": {"1"}, "health_level": {"abnormal"},
		"data_origin": {"live"}, "page_size": {"1"}, "health_scope": {"data_origin=live"},
		"start_timestamp": {strconv.FormatInt(end-300, 10)}, "end_timestamp": {strconv.FormatInt(end, 10)},
		"health_start_timestamp":   {strconv.FormatInt(health.HealthWindow.CurrentStart, 10)},
		"health_end_timestamp":     {strconv.FormatInt(health.HealthWindow.CurrentEnd, 10)},
		"baseline_start_timestamp": {strconv.FormatInt(health.HealthWindow.BaselineStart, 10)},
	}
	read := func() impactResult {
		t.Helper()
		q, err := ParseChannelObservabilityQuery(params, ChannelObservabilityImpact)
		require.NoError(t, err)
		response, err := GetChannelImpact(q)
		require.NoError(t, err)
		return response.(impactResult)
	}
	for _, dimension := range []string{"requested", "upstream"} {
		params.Set("model_dimension", dimension)
		for _, axis := range []string{"records", "models", "groups", "channels"} {
			params.Set("axis", axis)
			params.Set("page", "1")
			result := read()
			assert.Equal(t, 1, result.Summary.Attention)
			assert.EqualValues(t, 200, result.Summary.Calls)
		}
		params.Set("axis", "records")
		params.Set("page", "2")
		result := read()
		require.Len(t, result.Items, 1)
		assert.EqualValues(t, 2, result.Total)
		params.Set("page", "1")
		params.Set(dimension+"_model_hashes", channelmetrics.SHA256String(map[string]string{"requested": "beta", "upstream": "up-beta"}[dimension]))
		result = read()
		require.Len(t, result.Items, 1)
		assert.Equal(t, "normal", result.Items[0].HealthLevel)
		assert.Empty(t, result.Items[0].HealthReasons)
		assert.Zero(t, result.Summary.Attention)
		params.Set("axis", "attention")
		assert.Empty(t, read().Items)
		params.Del(dimension + "_model_hashes")
		result = read()
		require.Len(t, result.Items, 1)
		assert.EqualValues(t, 1, result.Total)
		assert.Equal(t, "abnormal", result.Items[0].HealthLevel)
		require.NotEmpty(t, result.Items[0].HealthReasons)
		params.Set("health_level", "normal")
		params.Set("axis", "models")
		assert.Empty(t, read().Items)
		params.Set("health_level", "abnormal")
	}
	for _, invalid := range []string{"view=overview", "data_origin=live&data_origin=backfill", "stream=unknown", "%zz"} {
		params.Set("health_scope", invalid)
		_, err := ParseChannelObservabilityQuery(params, ChannelObservabilityImpact)
		assert.Error(t, err)
	}
}

func TestChannelOverviewCombinesBeforePaging(t *testing.T) {
	installChannelMetricTestRuntime(t)
	db := setupChannelAnalyticsTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Group{}, &model.GroupAlias{}, &model.AutoGroupMember{}, &model.ChannelSpeedMonitorConfig{}))
	require.NoError(t, model.EnsureChannelSpeedMonitorConfig())
	end := time.Now().Unix()/300*300 - 600
	for code, name := range map[string]string{"vip": "企业组甲", "regular": "企业组乙"} {
		group := model.Group{Code: code, Name: name, CreatedTime: end - 180000}
		require.NoError(t, db.Create(&group).Error)
		if code == "vip" {
			require.NoError(t, db.Create(&model.GroupAlias{Alias: "former", GroupId: group.Id, CreatedAt: end - 86400}).Error)
		}
	}
	for i, code := range []string{"vip", "regular", "vip"} {
		name := []string{"alpha", "alpha", "beta"}[i]
		n := []int64{100, 900, 950}[i]
		ok := n - []int64{10, 9, 0}[i]
		row := channelAnalyticsTestBucket(end-300, code+name, "channel_attempt", "success", n, ok)
		row.ChannelPresent, row.ChannelId, row.ChannelType, row.Stream = true, 7+i, 1, i != 1
		row.Group, row.GroupHash = code, channelmetrics.SHA256String(code)
		row.RequestedModelPresent, row.RequestedModel, row.RequestedModelHash = true, name, channelmetrics.SHA256String(name)
		row.QualityEligibleCount, row.QualitySuccessCount, row.ObservabilityV2Count = n, ok, n
		row.UsageSampleCount, row.GenerationCandidateCount, row.GenerationSampleCount = ok, ok, 1
		row.GenerationOutputTokens, row.GenerationDurationMs = int64(i+1)*40, 1000
		row.CacheUsagePairCount, row.CacheUsagePairedRead, row.CacheUsagePairedInput = 1, int64(i+1)*10, n
		row.LatencySumMs, row.LatencyCount = ok*2500, ok
		row.OutputTokens = n
		row.CacheUsageOutput, row.CacheUsageOutputCount = []int64{0, 900, 1500}[i], ok
		row.UpstreamModelPresent, row.UpstreamModel, row.UpstreamModelHash = true, "shared", channelmetrics.SHA256String("shared")
		require.NoError(t, db.Create(&row).Error)
	}
	read := func(axis, search string, extra ...url.Values) impactResult {
		t.Helper()
		params := url.Values{"view": {"overview"}, "axis": {axis}, "end_timestamp": {strconv.FormatInt(end, 10)}, "sort_by": {"calls"}, "page_size": {"1"}, "traffic_source": {"relay"}, "data_origin": {"live"}}
		params.Set("start_timestamp", strconv.FormatInt(end-300, 10))
		if search != "" {
			params.Set("q", search)
		}
		for _, fields := range extra {
			for key, value := range fields {
				params[key] = value
			}
		}
		q, err := ParseChannelObservabilityQuery(params, ChannelObservabilityImpact)
		require.NoError(t, err)
		response, err := GetChannelImpact(q)
		require.NoError(t, err)
		return response.(impactResult)
	}
	result := read("models", "")
	require.Len(t, result.Items, 1)
	assert.EqualValues(t, 2, result.Total)
	assert.EqualValues(t, 1950, result.Summary.Calls)
	alpha := result.Items[0]
	assert.Equal(t, "alpha", alpha.ModelName)
	assert.EqualValues(t, 1000, alpha.Calls)
	require.NotNil(t, alpha.Rate)
	assert.InDelta(t, 0.019, *alpha.Rate, 1e-8)
	require.NotNil(t, alpha.CacheRatio)
	assert.InDelta(t, 0.03, *alpha.CacheRatio, 1e-8)
	require.NotNil(t, alpha.Speed)
	assert.Equal(t, 40.0, *alpha.Speed)
	assert.False(t, alpha.SpeedSampleSufficient)
	assert.EqualValues(t, 1, alpha.Attention)
	assert.EqualValues(t, 2, alpha.GroupCount)
	byOutput := read("models", "", url.Values{"sort_by": {"output"}})
	require.Len(t, byOutput.Items, 1)
	assert.Equal(t, "beta", byOutput.Items[0].ModelName)
	second := read("models", "", url.Values{"sort_by": {"output"}, "page": {"2"}})
	require.Len(t, second.Items, 1)
	assert.EqualValues(t, 1, second.Summary.Attention)
	assert.Equal(t, "alpha", second.Items[0].ModelName)
	upstream := read("models", "", url.Values{"model_dimension": {"upstream"}})
	require.Len(t, upstream.Items, 1)
	assert.EqualValues(t, 1, upstream.Total)
	assert.EqualValues(t, 1950, upstream.Items[0].Calls)
	byAttention := read("channels", "", url.Values{"sort_by": {"attention"}})
	require.Len(t, byAttention.Items, 1)
	assert.Equal(t, 7, byAttention.Items[0].ChannelID)
	groups := read("groups", "alpha")
	assert.EqualValues(t, 2, groups.Total)
	require.Len(t, groups.Items, 1)
	assert.Equal(t, "企业组乙", groups.Items[0].GroupName)
	assert.Nil(t, groups.Items[0].Speed)
	require.NotNil(t, groups.Items[0].Duration)
	assert.Equal(t, 2.5, *groups.Items[0].Duration)
	assert.EqualValues(t, 1, read("attention", "企业组").Total)
	params := url.Values{"start_timestamp": {strconv.FormatInt(end-300, 10)}, "end_timestamp": {strconv.FormatInt(end, 10)}, "stream": {"false"}, "requested_model_hashes": {channelmetrics.SHA256String("alpha")}}
	query, err := ParseChannelObservabilityQuery(params, ChannelObservabilityTrend)
	require.NoError(t, err)
	trend, err := GetChannelPerformanceTrend(query)
	require.NoError(t, err)
	require.Len(t, trend.Points, 1)
	point := trend.Points[0]
	assert.EqualValues(t, 900, point.OutputTokens)
	assert.Nil(t, point.NonstreamTps)
	assert.Nil(t, point.StreamTps)
	assert.Zero(t, point.GenerationSampleCount)
	assert.Zero(t, point.GenerationCandidateCount)
	assert.False(t, point.SpeedRankEligible)
	params.Del("stream")
	params.Set("view", "groups")
	params.Set("channel_ids", "8")
	params.Set("data_origin", "live")
	allModes, err := ParseChannelObservabilityQuery(params, ChannelObservabilityImpact)
	require.NoError(t, err)
	response, err := GetChannelImpact(allModes)
	require.NoError(t, err)
	summary := response.(impactResult).Summary
	require.NotNil(t, summary.Duration)
	assert.Equal(t, 2.5, *summary.Duration)
	assert.Nil(t, summary.TTFT)
	assert.Nil(t, summary.Speed)

	var alias model.ChannelMetricBucket
	require.NoError(t, db.Where("channel_id = ?", 7).First(&alias).Error)
	alias.Id = 0
	alias.Group, alias.GroupHash, alias.DimensionHash = "former", channelmetrics.SHA256String("former"), channelmetrics.SHA256String("alias")
	require.NoError(t, db.Create(&alias).Error)
	combined := read("attention", "企业组甲")
	require.Len(t, combined.Items, 1)
	assert.Equal(t, 1, combined.Summary.Attention)
	require.Len(t, combined.Items[0].HealthReasons, 1)
	assert.EqualValues(t, 100, combined.Items[0].HealthReasons[0].CurrentSamples)
	assert.EqualValues(t, 200, combined.Items[0].Calls)
	assert.Equal(t, "企业组甲", combined.Items[0].GroupName)
	require.NoError(t, db.Model(&model.Group{}).Where("code = ?", "vip").Update("name", "企业组新名").Error)
	filtered := read("records", "alpha", url.Values{"group_key": {combined.Items[0].GroupKey}, "channel_ids": {"7"}})
	require.Len(t, filtered.Items, 1)
	assert.Equal(t, "企业组新名", filtered.Items[0].GroupName)
	assert.EqualValues(t, 200, filtered.Items[0].Calls)
	alias.Id = 0
	alias.Group, alias.GroupHash, alias.DimensionHash = "removed", channelmetrics.SHA256String("removed"), channelmetrics.SHA256String("removed-dimension")
	require.NoError(t, db.Create(&alias).Error)
	removed := read("groups", "removed")
	require.Len(t, removed.Items, 1)
	assert.Equal(t, alias.GroupHash, removed.Items[0].GroupKey)
	assert.Equal(t, alias.Group, removed.Items[0].GroupName)
}

func TestChannelImpactShowsMeasuredTimingAtLowCoverage(t *testing.T) {
	installChannelMetricTestRuntime(t)
	database := setupChannelAnalyticsTestDB(t)
	require.NoError(t, database.AutoMigrate(&model.Group{}, &model.GroupAlias{}, &model.AutoGroupMember{}, &model.ChannelSpeedMonitorConfig{}))
	require.NoError(t, model.EnsureChannelSpeedMonitorConfig())
	end := time.Now().Unix()/300*300 - 600
	start := end - 900
	require.NoError(t, database.Create(&model.Group{Code: "vip", Name: "企业组", CreatedTime: start - 300}).Error)
	require.NoError(t, database.Create(&model.Channel{Id: 7, Name: "测试渠道", Key: "fixture", Type: 1}).Error)
	early := channelAnalyticsTestBucket(start, "early", "channel_attempt", "success", 900, 900)
	early.ChannelPresent, early.ChannelId, early.ChannelType, early.Stream = true, 7, 1, true
	early.Group, early.GroupHash = "vip", channelmetrics.SHA256String("vip")
	early.RequestedModelPresent, early.RequestedModel, early.RequestedModelHash = true, "model-a", channelmetrics.SHA256String("model-a")
	early.ObservabilityV2Count, early.QualityEligibleCount, early.QualitySuccessCount = 900, 900, 900
	early.RealTtftCount, early.RealTtftSumMs = 6, 6000
	early.UsageSampleCount, early.GenerationCandidateCount, early.GenerationSampleCount = 900, 400, 5
	early.GenerationOutputTokens, early.GenerationDurationMs = 100, 2000
	late := early
	late.BucketTs, late.DimensionHash = end-300, channelmetrics.SHA256String("late")
	late.EventCount, late.SuccessCount, late.ObservabilityV2Count = 100, 100, 100
	late.QualityEligibleCount, late.QualitySuccessCount, late.UsageSampleCount = 100, 100, 100
	late.RealTtftCount, late.RealTtftSumMs = 2, 6000
	late.GenerationCandidateCount, late.GenerationSampleCount = 100, 1
	late.GenerationOutputTokens, late.GenerationDurationMs = 20, 1000
	require.NoError(t, database.Create(&[]model.ChannelMetricBucket{early, late}).Error)

	for _, view := range []string{"groups", "models", "channels", "windows", "monitor"} {
		t.Run(view, func(t *testing.T) {
			params := url.Values{"view": {view}, "end_timestamp": {strconv.FormatInt(end, 10)}, "traffic_source": {"relay"}, "data_origin": {"live"}}
			if view != "windows" {
				params.Set("start_timestamp", strconv.FormatInt(start, 10))
			}
			if view == "monitor" {
				params.Set("view", "groups")
				params.Set("monitor", "1")
			}
			query, err := ParseChannelObservabilityQuery(params, ChannelObservabilityImpact)
			require.NoError(t, err)
			response, err := GetChannelImpact(query)
			require.NoError(t, err)
			result := response.(impactResult)
			require.Len(t, result.Items, 1)
			assert.Equal(t, "企业组", result.Items[0].GroupName)
			rows := []*impactRow{&result.Summary, result.Items[0]}
			if view == "windows" {
				rows = []*impactRow{result.Items[0].Cells[strconv.FormatInt(start, 10)]}
			}
			for _, row := range rows {
				require.NotNil(t, row)
				require.NotNil(t, row.TTFT)
				require.NotNil(t, row.Speed)
				assert.Equal(t, 1.5, *row.TTFT)
				assert.Equal(t, 40.0, *row.Speed)
				assert.EqualValues(t, 8, row.First)
				assert.EqualValues(t, 6, row.Generated)
				assert.EqualValues(t, 1000, row.StreamSuccesses)
				assert.EqualValues(t, 500, row.GenerationCandidates)
				assert.False(t, row.TTFTSampleSufficient)
				assert.False(t, row.SpeedSampleSufficient)
				require.NotNil(t, row.Rate)
				assert.Zero(t, *row.Rate)
				assert.Empty(t, row.Reason)
			}
		})
	}
}

func TestChannelImpactTimingUsesIndependentValidSamples(t *testing.T) {
	installChannelMetricTestRuntime(t)
	sample := model.ChannelPerformanceRow{
		Stream: true, Attempts: 1, V2Attempts: 1, Successes: 1, QualityEligible: 1, QualitySuccess: 1,
		RealTtftSamples: 1, RealTtftMs: 0, Candidates: 1, GenerationSamples: 1, GenerationTokens: 42, GenerationMs: 1000,
	}
	t.Run("零毫秒首字仍有效，缺生成时长不填零", func(t *testing.T) {
		metric := sample
		metric.GenerationMs = 0
		var row impactRow
		row.add(metric, false)
		row.finish(0, true, true, 5, 0)
		require.NotNil(t, row.TTFT)
		assert.Zero(t, *row.TTFT)
		assert.False(t, row.TTFTSampleSufficient)
		assert.Nil(t, row.Speed)
		assert.Nil(t, row.Rate)
	})
	t.Run("没有首字时仍显示一条配对速度", func(t *testing.T) {
		metric := sample
		metric.RealTtftSamples = 0
		var row impactRow
		row.add(metric, false)
		row.finish(0, true, true, 5, 0)
		assert.Nil(t, row.TTFT)
		require.NotNil(t, row.Speed)
		assert.Equal(t, 42.0, *row.Speed)
		assert.False(t, row.SpeedSampleSufficient)
	})
	t.Run("最新桶仅首字计时缺失时保留整窗读数并分别判断可信度", func(t *testing.T) {
		previous := model.ChannelPerformanceRow{
			Stream: true, BucketTs: 300, Attempts: 9, V2Attempts: 9, Successes: 9,
			RealTtftSamples: 9, RealTtftMs: 9000, Candidates: 9, GenerationSamples: 9, GenerationTokens: 378, GenerationMs: 9000,
		}
		current := sample
		current.BucketTs = 600
		current.RealTtftSamples = 0
		var row impactRow
		row.add(current, false)
		row.add(previous, false)
		row.finish(0, true, true, 5, 600)
		require.NotNil(t, row.TTFT)
		assert.Equal(t, 1.0, *row.TTFT)
		assert.False(t, row.TTFTSampleSufficient)
		require.NotNil(t, row.Speed)
		assert.Equal(t, 42.0, *row.Speed)
		assert.True(t, row.SpeedSampleSufficient)
	})
	t.Run("只有旧桶计时时保留窗口值且不当作最新状态", func(t *testing.T) {
		var row impactRow
		row.add(sample, false)
		row.finish(0, true, true, 1, 300)
		require.NotNil(t, row.TTFT)
		require.NotNil(t, row.Speed)
		assert.False(t, row.TTFTSampleSufficient)
		assert.False(t, row.SpeedSampleSufficient)
		assert.Equal(t, "Stale samples", row.Reason)
	})
	t.Run("不把非流式或未经核实的记录算成实测速率", func(t *testing.T) {
		for _, metric := range []model.ChannelPerformanceRow{
			{Attempts: 1, V2Attempts: 1, Successes: 1, GenerationSamples: 1, GenerationTokens: 100, GenerationMs: 1000},
			{Stream: true, Attempts: 1, Successes: 1, RealTtftSamples: 1, RealTtftMs: 800, Candidates: 1, GenerationSamples: 1, GenerationTokens: 100, GenerationMs: 1000},
		} {
			var row impactRow
			row.add(metric, false)
			row.finish(0, true, true, 1, 0)
			assert.Nil(t, row.TTFT)
			assert.Nil(t, row.Speed)
		}
	})
}
