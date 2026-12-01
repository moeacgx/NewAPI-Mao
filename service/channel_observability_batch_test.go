package service

import (
	"context"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type channelPerformanceQueryCounter struct {
	logger.Interface
	selects int
}

func (counter *channelPerformanceQueryCounter) Trace(_ context.Context, _ time.Time, statement func() (string, int64), _ error) {
	sql, _ := statement()
	if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(sql)), "SELECT") {
		counter.selects++
	}
}

func TestChannelObservabilityPagesDoNotQueryPerEntity(t *testing.T) {
	db := setupChannelAnalyticsTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Group{}, &model.GroupAlias{}))
	require.NoError(t, db.Create(&[]model.Group{{Code: "default", Name: "公开分组"}, {Code: "vip", Name: "企业分组"}}).Error)
	end := time.Now().Unix()/300*300 - 600
	start := end - 1800
	buckets := make([]model.ChannelMetricBucket, 0, 400)
	channels := make([]model.Channel, 0, 101)
	for index := 0; index < 100; index++ {
		channelID := index + 1
		channels = append(channels, model.Channel{Id: channelID, Name: fmt.Sprintf("渠道%03d", channelID), Key: "fixture"})
		group := "default"
		if index%2 == 1 {
			group = "vip"
		}
		modelName := fmt.Sprintf("模型%03d", index/2)
		for _, fixtureChannel := range []int{channelID, 101} {
			for _, timestamp := range []int64{start, start - 300} {
				row := channelAnalyticsTestBucket(timestamp, fmt.Sprintf("%d/%d/%d", index, fixtureChannel, timestamp), "channel_attempt", "success", 100, 100)
				row.ChannelPresent, row.ChannelId, row.ChannelType = true, fixtureChannel, 1
				row.ChannelNameSnapshot = fmt.Sprintf("渠道%03d", fixtureChannel)
				row.Group, row.GroupHash = group, channelmetrics.SHA256String(group)
				row.RequestedModelPresent, row.RequestedModel, row.RequestedModelHash = true, modelName, channelmetrics.SHA256String(modelName)
				row.UpstreamModelPresent, row.UpstreamModel, row.UpstreamModelHash = true, modelName, row.RequestedModelHash
				row.Stream = true
				row.ObservabilityV2Count, row.QualityEligibleCount, row.QualitySuccessCount = 100, 100, 100
				row.UsageSampleCount, row.GenerationCandidateCount, row.GenerationSampleCount = 100, 100, 100
				row.OutputTokens, row.GenerationOutputTokens, row.GenerationDurationMs = 10000, 10000, 100000
				row.RealTtftCount, row.RealTtftSumMs = 100, 100000
				if timestamp == start && fixtureChannel <= 100 && fixtureChannel%2 == 0 {
					row.GenerationDurationMs = 250000
				}
				buckets = append(buckets, row)
			}
		}
	}
	channels = append(channels, model.Channel{Id: 101, Name: "共享渠道", Key: "fixture"})
	require.NoError(t, db.Create(&channels).Error)
	require.NoError(t, db.CreateInBatches(&buckets, 10).Error)
	counter := &channelPerformanceQueryCounter{Interface: logger.Default.LogMode(logger.Silent)}
	countedDB := db.Session(&gorm.Session{Logger: counter})
	model.DB, model.LOG_DB = countedDB, countedDB
	values := url.Values{"start_timestamp": {strconv.FormatInt(start, 10)}, "end_timestamp": {strconv.FormatInt(end, 10)}, "page_size": {"1"}, "channel_page_size": {"1"}, "sort_by": {"output_tokens"}}
	query, err := ParseChannelObservabilityQuery(values, ChannelObservabilityModels)
	require.NoError(t, err)
	_, err = GetChannelModelPerformance(query)
	require.NoError(t, err)
	counter.selects = 0
	first, err := GetChannelModelPerformance(query)
	require.NoError(t, err)
	singleModelQueries := counter.selects
	require.Len(t, first.Items, 1)
	assert.EqualValues(t, 100, first.Total)
	assert.EqualValues(t, 2, first.Items[0].ChannelTotal)
	query.PageSize = 100
	counter.selects = 0
	all, err := GetChannelModelPerformance(query)
	require.NoError(t, err)
	allModelQueries := counter.selects
	require.Len(t, all.Items, 100)
	assert.LessOrEqual(t, allModelQueries, singleModelQueries+1, "模型数量不应线性放大SQL次数")
	seen := make(map[string]bool)
	for _, item := range all.Items {
		require.Len(t, item.Channels, 1)
		assert.EqualValues(t, 2, item.ChannelTotal)
		assert.EqualValues(t, 10000, item.Channels[0].OutputTokens)
		assert.NotEqual(t, item.Group, item.GroupName)
		seen[item.Group+"/"+item.ModelHash] = true
	}
	assert.Len(t, seen, 100)
	query.ChannelPage = 2
	second, err := GetChannelModelPerformance(query)
	require.NoError(t, err)
	for _, item := range second.Items {
		require.Len(t, item.Channels, 1)
		assert.Equal(t, 101, item.Channels[0].ChannelId)
		assert.EqualValues(t, 2, item.ChannelTotal)
	}
	query.ChannelPage = 3
	empty, err := GetChannelModelPerformance(query)
	require.NoError(t, err)
	for _, item := range empty.Items {
		assert.Empty(t, item.Channels)
		assert.EqualValues(t, 2, item.ChannelTotal)
	}
	query.HealthLevel, query.ChannelPage = 3, 1
	abnormal, err := GetChannelModelPerformance(query)
	require.NoError(t, err)
	assert.EqualValues(t, 50, abnormal.Total)
	for _, item := range abnormal.Items {
		require.Len(t, item.Channels, 1)
		assert.Equal(t, "vip", item.Group)
		assert.EqualValues(t, 1, item.ChannelTotal)
		assert.Equal(t, "abnormal", item.Channels[0].HealthLevel)
		require.NotNil(t, item.Channels[0].StreamTps)
		assert.InDelta(t, 40, *item.Channels[0].StreamTps, 0.001)
	}
	query.ModelDimension = "upstream"
	upstream, err := GetChannelModelPerformance(query)
	require.NoError(t, err)
	assert.Equal(t, abnormal.Items, upstream.Items)
	values.Set("sort_by", "health_level")
	healthQuery, err := ParseChannelObservabilityQuery(values, ChannelObservabilityHealth)
	require.NoError(t, err)
	counter.selects = 0
	healthFirst, err := GetChannelHealthOverview(healthQuery)
	require.NoError(t, err)
	singleHealthQueries := counter.selects
	require.Len(t, healthFirst.Items, 1)
	healthQuery.PageSize = 100
	counter.selects = 0
	healthAll, err := GetChannelHealthOverview(healthQuery)
	require.NoError(t, err)
	allHealthQueries := counter.selects
	assert.LessOrEqual(t, allHealthQueries, singleHealthQueries+1, "渠道数量不应线性放大SQL次数")
	require.Len(t, healthAll.Items, 100)
	assert.EqualValues(t, 101, healthAll.Total)
	assert.EqualValues(t, 50, healthAll.LevelCounts["abnormal"])
	assert.EqualValues(t, 51, healthAll.LevelCounts["normal"])
	for _, item := range healthAll.Items {
		if item.HealthLevel == "abnormal" {
			assert.EqualValues(t, 1, item.AffectedModelCount)
			require.NotEmpty(t, item.HealthReasons)
			assert.Equal(t, "vip", item.HealthReasons[0].Group)
			assert.Equal(t, "stream_speed_decline", item.HealthReasons[0].Code)
		}
	}
	require.NoError(t, db.Model(&model.ChannelMetricBucket{}).Where("channel_id = ? AND bucket_ts = ?", 101, start).Update("generation_duration_ms", 250000).Error)
	healthQuery.HealthLevel = 3
	sharedHealth, err := GetChannelHealthOverview(healthQuery)
	require.NoError(t, err)
	assert.EqualValues(t, 51, sharedHealth.Total)
	require.NotEmpty(t, sharedHealth.Items)
	shared := sharedHealth.Items[0]
	assert.Equal(t, 101, shared.ChannelId)
	assert.EqualValues(t, 10000, shared.ChannelAttemptCount)
	assert.EqualValues(t, 50, shared.AffectedModelCount)
	assert.Len(t, shared.HealthReasons, 30)
	for _, reason := range shared.HealthReasons {
		assert.Equal(t, "stream_speed_decline", reason.Code)
		assert.Equal(t, "abnormal", reason.Level)
	}
	t.Logf("model-performance SQL: 1项=%d,100项=%d; health SQL: 1项=%d,100项=%d", singleModelQueries, allModelQueries, singleHealthQueries, allHealthQueries)
}
