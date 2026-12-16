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
