package router

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestChannelObservabilityWindowAggregatesBeforePaging(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupFeatureRouterAuthTest(t)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	previousLogDB := model.LOG_DB
	model.LOG_DB = db
	t.Cleanup(func() { model.LOG_DB = previousLogDB })
	require.NoError(t, model.MigrateChannelAnalyticsLogDB(db))
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Group{}, &model.GroupAlias{}, &model.AutoGroupMember{}, &model.ChannelSpeedMonitorConfig{}))
	require.NoError(t, model.EnsureChannelSpeedMonitorConfig())
	group := model.Group{Code: "route-a", Name: "企业显示名", CreatedTime: time.Now().Unix() - 172800}
	require.NoError(t, db.Create(&group).Error)
	require.NoError(t, db.Create(&model.Group{Code: "default", Name: "默认展示分组"}).Error)
	require.NoError(t, db.Create(&model.GroupAlias{Alias: "old-route", GroupId: group.Id}).Error)
	require.NoError(t, db.Create(&[]model.Channel{
		{Id: 7, Name: "当前渠道 A", Type: 1, Key: "fixture-a", Group: "route-a"},
		{Id: 8, Name: "当前渠道 B", Type: 1, Key: "fixture-b", Group: "route-a"},
	}).Error)
	_, token := issueFeatureRouterSession(t, common.RoleRootUser, "observability-facts")
	engine := gin.New()
	registerChannelAnalyticsRoutes(engine.Group("/api"))
	end := time.Now().Unix()/300*300 - 600
	start := end - 1800
	groupHash := channelmetrics.SHA256String(group.Code)
	modelHash := channelmetrics.SHA256String("text-model")
	fastHash := channelmetrics.SHA256String("second-model")
	addBucket := func(id string, timestamp int64, scope, groupCode, requested string, channelID int, attempts, successes, usage, tokens, paired, pairedTokens, generation, ttft, v2 int64) {
		t.Helper()
		outcome := "success"
		if successes == 0 {
			outcome = "http_error"
		}
		row := model.ChannelMetricBucket{
			BucketLevel: "5m", BucketTs: timestamp, DimensionHash: channelmetrics.SHA256String(id), MetricScope: scope,
			ChannelPresent: true, ChannelId: channelID, ChannelType: 1, ChannelNameSnapshot: "历史渠道名",
			RequestedModelPresent: true, RequestedModel: requested, RequestedModelHash: channelmetrics.SHA256String(requested),
			Group: groupCode, GroupHash: channelmetrics.SHA256String(groupCode), TrafficSource: "relay", DataOrigin: "live", Stream: true,
			Outcome: outcome, EventCount: attempts, SuccessCount: successes, QualityEligibleCount: attempts,
			QualitySuccessCount: successes, UsageSampleCount: usage, OutputTokens: tokens, ObservabilityV2Count: v2,
			GenerationCandidateCount: usage, GenerationSampleCount: paired, GenerationOutputTokens: pairedTokens,
			GenerationDurationMs: generation, RealTtftCount: paired, RealTtftSumMs: ttft, TtftCount: successes, TtftSumMs: successes * 12,
		}
		require.NoError(t, db.Create(&row).Error)
	}
	addBucket("a-success", start, "channel_attempt", group.Code, "text-model", 7, 38, 38, 38, 3000, 38, 1900, 38000, 190000, 38)
	addBucket("a-failure", start, "channel_attempt", group.Code, "text-model", 7, 2, 0, 0, 0, 0, 0, 0, 0, 2)
	addBucket("a-baseline", start-300, "channel_attempt", group.Code, "text-model", 7, 100, 100, 100, 10000, 100, 10000, 100000, 100000, 100)
	addBucket("b-success", start+300, "channel_attempt", group.Code, "text-model", 8, 18, 18, 18, 900, 0, 0, 0, 0, 18)
	addBucket("b-failure", start+300, "channel_attempt", group.Code, "text-model", 8, 2, 0, 0, 0, 0, 0, 0, 0, 2)
	addBucket("new-model", start, "channel_attempt", group.Code, "second-model", 8, 1, 1, 1, 20, 1, 20, 10, 0, 1)
	addBucket("home-boundary", end, "channel_attempt", group.Code, "text-model", 7, 99, 99, 99, 99000, 99, 99000, 99000, 0, 99)
	addBucket("different-group", start, "channel_attempt", "default", "text-model", 7, 50, 50, 50, 99000, 50, 99000, 99000, 0, 50)
	addBucket("final-request", start, "final_request", group.Code, "text-model", 7, 5, 0, 0, 0, 0, 0, 0, 0, 0)
	addBucket("upstream-call", start, "upstream_call", group.Code, "text-model", 7, 9, 0, 0, 0, 0, 0, 0, 0, 0)
	stream := true
	rate := channelmetrics.SHA256String("stable rate fingerprint")
	quota := channelmetrics.SHA256String("stable quota fingerprint")
	addFailure := func(id, fingerprint, kind string, channelID int, timestamp int64) {
		t.Helper()
		event := model.ChannelFailureEvent{
			EventId: channelmetrics.SHA256String(id), CreatedAt: timestamp, RequestId: "request-1", AttemptSeq: channelID - 6,
			ChannelId: channelID, ChannelType: 1, RequestedModel: "text-model", RequestedModelHash: modelHash, Group: group.Code, GroupHash: groupHash,
			TrafficSource: "relay", DataOrigin: "live", Outcome: "http_error", ErrorStage: "upstream_response", FailureOwner: "channel", Stream: &stream,
			Fingerprint: fingerprint, IssueType: kind, ErrorCode: kind, UpstreamStatusPresent: true, UpstreamStatusCode: 429,
			SafeErrorTemplate: "安全摘要 " + kind, MaskedErrorSummary: "用户私密正文和 Cookie 不得返回",
		}
		require.NoError(t, model.InsertChannelFailureEvents(db, []model.ChannelFailureEvent{event, event}))
	}
	addFailure("a-rate-first", rate, "rate_limit", 7, start)
	addFailure("a-rate-second", rate, "rate_limit", 7, start+10)
	addFailure("b-rate", rate, "rate_limit", 8, start+300)
	addFailure("b-quota", quota, "insufficient_quota", 8, start+400)
	addFailure("outside-at-end", rate, "rate_limit", 7, end)
	read := func(endpoint, query string) gjson.Result {
		t.Helper()
		result := serveFeatureRouterRequest(engine, http.MethodGet, "/api/channel-analytics/"+endpoint+"?"+query, token)
		require.Equal(t, http.StatusOK, result.Code, result.Body.String())
		tree := gjson.Parse(result.Body.String())
		require.True(t, tree.Get("success").Bool(), tree.Raw)
		return tree.Get("data")
	}
	window := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d&groups=route-a", start, end)
	models := read("model-performance", window+"&page_size=1&channel_page_size=1&sort_by=health_level")
	assert.EqualValues(t, 2, models.Get("total").Int(), models.Raw)
	assert.Equal(t, "企业显示名", models.Get("items.0.group_name").Str)
	assert.Equal(t, group.Code, models.Get("items.0.group").Str)
	assert.EqualValues(t, 2, models.Get("items.0.channel_total").Int())
	first := models.Get("items.0.channels.0")
	assert.EqualValues(t, 7, first.Get("channel_id").Int())
	assert.EqualValues(t, 3000, first.Get("output_tokens").Int())
	assert.EqualValues(t, 50, first.Get("stream_tps").Float())
	assert.EqualValues(t, 5000, first.Get("avg_ttft_ms").Float())
	assert.True(t, first.Get("speed_rank_eligible").Bool())
	assert.Equal(t, "abnormal", first.Get("health_level").Str, first.Raw)
	assert.EqualValues(t, 100, first.Get(`health_reasons.#(code=="stream_speed_decline").baseline_samples`).Int(), first.Raw)
	assert.EqualValues(t, start, models.Get("health_window.current_start_timestamp").Int())
	assert.EqualValues(t, start, models.Get("health_window.baseline_end_timestamp").Int())
	second := read("model-performance", window+"&page_size=1&channel_page_size=1&channel_page=2&sort_by=health_level").Get("items.0.channels.0")
	assert.EqualValues(t, 8, second.Get("channel_id").Int())
	assert.Equal(t, "null", second.Get("stream_tps").Raw)
	assert.Equal(t, "0", second.Get("generation_coverage").Raw)
	assert.False(t, second.Get("speed_rank_eligible").Bool())
	filtered := read("model-performance", window+"&requested_model_hashes="+modelHash+"&q=text-model&health_level=abnormal")
	assert.EqualValues(t, 1, filtered.Get("total").Int())
	assert.EqualValues(t, 1, filtered.Get("items.0.channel_total").Int())
	searchChannel := read("model-performance", window+"&q=8")
	assert.EqualValues(t, 1, searchChannel.Get("items.0.channel_total").Int())
	assert.EqualValues(t, 8, searchChannel.Get("items.0.channels.0.channel_id").Int())
	trend := read("performance-trend", window+"&requested_model_hashes="+modelHash+"&channel_ids=7")
	assert.EqualValues(t, start, trend.Get("points.0.bucket_ts").Int())
	assert.EqualValues(t, 50, trend.Get("points.0.stream_tps").Float())
	health := read("health", window+"&health_level=abnormal")
	assert.EqualValues(t, 1, health.Get("total").Int(), health.Raw)
	assert.EqualValues(t, 1, health.Get("items.0.affected_model_count").Int())
	assert.EqualValues(t, fastHash, read("model-performance", window+"&page=2&page_size=1").Get("items.0.model_hash").Str)
	overview := read("impact", window+"&view=overview&axis=attention&locked=1&data_origin=live&page_size=1")
	assert.EqualValues(t, 1, overview.Get("summary.attention").Int(), overview.Raw)
	assert.EqualValues(t, 1, overview.Get("total").Int())
	assert.Equal(t, "企业显示名", overview.Get("items.0.group_name").Str)
	assert.Equal(t, fmt.Sprintf("id:%d", group.Id), overview.Get("items.0.group_key").Str)
	assert.EqualValues(t, 7, overview.Get("items.0.channel_id").Int())
	assert.EqualValues(t, start, overview.Get("health_window.current_start_timestamp").Int())
	assert.Greater(t, len(overview.Get("items.0.health_reasons").Array()), 1)

	baseErrors := window + "&requested_model_hashes=" + modelHash + "&stream=true"
	errors := read("errors", baseErrors+"&view=matrix&page_size=1&fingerprint="+rate)
	assert.True(t, errors.Get("coverage.complete").Bool(), errors.Raw)
	assert.EqualValues(t, 4, errors.Get("coverage.terminal_failure_count").Int())
	assert.EqualValues(t, 2, errors.Get("matrix_axis.total").Int())
	item := errors.Get("items.0")
	assert.EqualValues(t, 2, item.Get("count").Int())
	assert.EqualValues(t, 4, item.Get("failure_denominator").Int())
	assert.EqualValues(t, 3, item.Get("error_denominator").Int())
	assert.EqualValues(t, 40, item.Get("attempt_denominator").Int())
	assert.InDelta(t, 0.5, item.Get("failure_share").Float(), 1e-6)
	assert.InDelta(t, 2.0/3, item.Get("error_share").Float(), 1e-6)
	assert.InDelta(t, 0.05, item.Get("channel_incidence_rate").Float(), 1e-6)
	issues := read("issues", baseErrors+"&view=channels&issue_type=rate_limit&sort_by=channel_incidence_rate&page_size=1")
	assert.EqualValues(t, 7, issues.Get("items.0.channel_id").Int(), issues.Raw)
	modelIssues := read("issues", baseErrors+"&view=models&issue_type=rate_limit&channel_ids=8")
	assert.Equal(t, modelHash, modelIssues.Get("items.0.model_hash").Str)
	assert.EqualValues(t, 20, modelIssues.Get("items.0.attempt_denominator").Int())
	assert.EqualValues(t, 1, modelIssues.Get("items.0.count").Int())
	details := read("failures", baseErrors+"&fingerprint="+rate+"&page_size=1")
	assert.EqualValues(t, 3, details.Get("total").Int())
	assert.NotContains(t, details.Raw, "用户私密正文")
	assert.Equal(t, "企业显示名", details.Get("items.0.group_name").Str)
	errorTrend := read("error-trend", baseErrors+"&fingerprint="+rate)
	assert.EqualValues(t, start, errorTrend.Get("points.0.bucket_ts").Int())
	assert.EqualValues(t, 2, errorTrend.Get("points.0.count").Int())
	assert.EqualValues(t, 1, errorTrend.Get("points.1.count").Int())
	empty := read("errors", baseErrors+"&channel_ids=99")
	assert.Equal(t, "null", empty.Get("coverage.terminal_failure_count").Raw)
	assert.Equal(t, "[]", empty.Get("items").Raw)
	require.NoError(t, db.Model(&model.ChannelFailureEvent{}).Where("event_id = ?", channelmetrics.SHA256String("b-rate")).Update("channel_id", 7).Error)
	shifted := read("errors", baseErrors+"&view=matrix&fingerprint="+rate)
	assert.False(t, shifted.Get("coverage.complete").Bool())
	assert.Contains(t, shifted.Get("coverage.reasons").Raw, "failure_dimension_mismatch")
	require.NoError(t, db.Model(&model.ChannelFailureEvent{}).Where("event_id = ?", channelmetrics.SHA256String("b-rate")).Update("channel_id", 8).Error)

	addBucket("known-zero-failure", start+600, "channel_attempt", group.Code, "healthy-model", 7, 30, 30, 30, 100, 0, 0, 0, 0, 30)
	knownZero := read("errors", window+"&requested_models=healthy-model")
	assert.Equal(t, "0", knownZero.Get("coverage.terminal_failure_count").Raw)
	assert.Equal(t, "null", knownZero.Get("coverage.coverage_rate").Raw)
	assert.True(t, knownZero.Get("coverage.complete").Bool())

	addBucket("old-node", start+600, "channel_attempt", group.Code, "text-model", 8, 1, 1, 1, 1, 0, 0, 0, 0, 0)
	mixed := read("errors", baseErrors+"&view=matrix&fingerprint="+rate)
	assert.False(t, mixed.Get("coverage.complete").Bool())
	assert.Equal(t, "null", mixed.Get("items.0.failure_share").Raw)
	assert.Equal(t, "null", mixed.Get("items.0.channel_incidence_rate").Raw)
	assert.InDelta(t, 2.0/3, mixed.Get("items.0.error_share").Float(), 1e-6)
	open := read("errors", strings.Replace(baseErrors, fmt.Sprint(end), fmt.Sprint(time.Now().Unix()), 1)+"&view=matrix&fingerprint="+rate)
	assert.False(t, open.Get("coverage.complete").Bool())
	assert.Contains(t, open.Get("coverage.reasons").Raw, "window_pending_flush")
	assert.Equal(t, "null", open.Get("items.0.channel_incidence_rate").Raw)
	assert.Positive(t, open.Get("items.0.count").Int())

	addBucket("trend-page-first", start, "channel_attempt", group.Code, "paged-trend", 7, 1, 1, 1, 20, 1, 20, 1000, 10, 1)
	addBucket("trend-page-second", start+300, "channel_attempt", group.Code, "paged-trend", 7, 1, 1, 1, 80, 1, 80, 2000, 20, 1)
	trendQuery := window + "&requested_models=paged-trend&channel_ids=7&page_size=1"
	firstTrend, secondTrend := read("performance-trend", trendQuery+"&page=1"), read("performance-trend", trendQuery+"&page=2")
	assert.EqualValues(t, 2, firstTrend.Get("total").Int())
	assert.EqualValues(t, 2, secondTrend.Get("total").Int())
	assert.EqualValues(t, start, firstTrend.Get("points.0.bucket_ts").Int())
	assert.EqualValues(t, start+300, secondTrend.Get("points.0.bucket_ts").Int())
	assert.EqualValues(t, end, secondTrend.Get("end_timestamp").Int())
	assert.EqualValues(t, start, firstTrend.Get("start_timestamp").Int())
	totalPerformance := read("model-performance", window+"&requested_models=paged-trend&channel_ids=7").Get("items.0.channels.0")
	assert.Equal(t, totalPerformance.Get("output_tokens").Int(), firstTrend.Get("points.0.output_tokens").Int()+secondTrend.Get("points.0.output_tokens").Int())
	assert.InDelta(t, 100.0/3, totalPerformance.Get("stream_tps").Float(), 1e-6)

	addBucket("old-identifier", start, "channel_attempt", "old-route", "alias-model", 7, 1, 1, 1, 100, 0, 0, 0, 0, 1)
	aliasWindow := strings.Replace(window, "groups=route-a", "groups=old-route", 1)
	alias := read("model-performance", aliasWindow).Get("items.0")
	assert.Equal(t, "old-route", alias.Get("group").Str)
	assert.Equal(t, "企业显示名", alias.Get("group_name").Str)
	require.NoError(t, db.Model(&group).Update("name", "改名后的分组").Error)
	assert.Equal(t, "改名后的分组", read("model-performance", aliasWindow).Get("items.0.group_name").Str)
	require.NoError(t, db.Delete(&group).Error)
	assert.Equal(t, "old-route", read("model-performance", aliasWindow).Get("items.0.group_name").Str)
}
