package service

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/channel_metrics_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelObservabilityDefaultErrorWindowRespectsFlushBoundary(t *testing.T) {
	boundary := int64(1796112000)
	for _, scenario := range []struct {
		name              string
		now, exclusiveEnd int64
	}{
		{"缓冲前一秒", boundary + 39, boundary - 300},
		{"正好过缓冲", boundary + 40, boundary},
		{"缓冲后一秒", boundary + 41, boundary},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			query, err := parseChannelObservabilityQueryAt(url.Values{}, ChannelObservabilityErrors, scenario.now)
			require.NoError(t, err)
			assert.Equal(t, scenario.exclusiveEnd, query.EndTimestamp)
			assert.Equal(t, scenario.exclusiveEnd-86400, query.StartTimestamp)
		})
	}
	query, err := parseChannelObservabilityQueryAt(url.Values{"end_timestamp": {"1796112040"}}, ChannelObservabilityErrors, boundary+40)
	require.NoError(t, err)
	assert.Equal(t, boundary+300, query.EndTimestamp)
	_, err = parseChannelObservabilityQueryAt(url.Values{"end_timestamp": {"1796114000"}, "start_timestamp": {"1796113000"}}, ChannelObservabilityErrors, boundary)
	assert.ErrorIs(t, err, ErrInvalidChannelAnalyticsQuery)
}

func TestChannelObservabilityCollectsOneSanitizedPrimaryErrorPerAttempt(t *testing.T) {
	_, failureCh := installChannelMetricTestRuntime(t)
	var fingerprints []string
	for _, scenario := range []struct {
		name, issue, providerCode, message string
		status                             int
		streamReason                       relaycommon.StreamEndReason
		transportErr                       error
	}{
		{"首个限流", "rate_limit", "rate_limit_exceeded", "Limit reached request_id=req-1 at 2026-12-01T01:02:03Z", 429, "", nil},
		{"不同动态请求标识限流", "rate_limit", "rate_limit_exceeded", "Limit reached request_id=req-2 at 2026-12-01T02:02:03Z", 429, "", nil},
		{"真实额度不足", "insufficient_quota", "insufficient_quota", "Limit reached request_id=req-2 at 2026-12-01T02:02:03Z", 429, "", nil},
		{"仅文案相似", "unknown", "provider_specific", "Rate limited. user-body, Authorization: fixture-token", 429, "", nil},
		{"收到成功状态后中断", "stream_interrupted", "", "", 200, relaycommon.StreamEndReasonScannerErr, nil},
		{"无响应超时", "timeout", "", "", 0, "", context.DeadlineExceeded},
		{"浏览器断开", "client_cancelled", "", "", 200, relaycommon.StreamEndReasonClientGone, nil},
		{"用户配额", "client_error", "insufficient_user_quota", "User quota", 0, "", nil},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			ctx := newChannelMetricTestContext(t, scenario.name)
			info := newChannelMetricTestRelayInfo()
			info.IsStream = true
			BeginChannelMetricRequest(ctx)
			BindChannelMetricRelayInfo(ctx, info)
			BeginChannelMetricAttempt(ctx, info, 7, "渠道 A", 1)
			if scenario.status > 0 || scenario.transportErr != nil {
				call := BeginChannelMetricUpstreamCall(ctx)
				CompleteChannelMetricUpstreamHeader(ctx, call, scenario.status, scenario.transportErr)
			}
			var relayErr *types.NewAPIError
			if scenario.transportErr != nil {
				relayErr = types.NewOpenAIError(errors.New("transport failure"), types.ErrorCodeDoRequestFailed, http.StatusBadGateway)
			} else if scenario.providerCode != "" {
				relayErr = types.WithOpenAIError(types.OpenAIError{Code: scenario.providerCode, Type: "api_error", Message: scenario.message}, max(400, scenario.status))
			}
			if scenario.streamReason != "" {
				info.StreamStatus = relaycommon.NewStreamStatus()
				info.StreamStatus.SetEndReason(scenario.streamReason, errors.New("user-body, Authorization: fixture-token"))
			}
			FinishChannelMetricAttempt(ctx, info, relayErr, false, "")
			FinishChannelMetricAttempt(ctx, info, relayErr, false, "")
			FinishChannelMetricRequest(ctx, info, relayErr)
			FinishChannelMetricRequest(ctx, info, relayErr)
			events := receiveChannelMetricFailureEvents(t, failureCh)
			require.Len(t, events, 1)
			event := events[0]
			fingerprints = append(fingerprints, event.Fingerprint)
			assert.Len(t, event.Fingerprint, 64)
			assert.Equal(t, scenario.issue, event.IssueType)
			assert.NotContains(t, event.MaskedErrorSummary, "user-body")
			assert.NotContains(t, event.SafeErrorTemplate, "fixture-token")
			if scenario.issue == "stream_interrupted" || scenario.issue == "timeout" {
				assert.True(t, event.UpstreamStatusPresent)
				assert.Equal(t, scenario.status, event.UpstreamStatusCode)
			}
		})
	}
	require.Len(t, fingerprints, 8)
	assert.Equal(t, fingerprints[0], fingerprints[1])
	assert.NotEqual(t, fingerprints[0], fingerprints[2])
	assert.NotEqual(t, fingerprints[0], fingerprints[3])
}

func TestChannelObservabilityPairsUsageAndTimingAcrossIdempotentFlush(t *testing.T) {
	db := setupChannelAnalyticsTestDB(t)
	collector, failures := installChannelMetricTestRuntime(t)
	for _, scenario := range []struct {
		name                                    string
		settledTokens                           int64
		duration                                time.Duration
		streamInterrupted, media, missingTiming bool
	}{
		{"配对成功", 40, 2 * time.Second, false, false, false},
		{"有用量缺少时刻", 60, 0, false, false, true},
		{"首字与终点相同", 20, 0, false, false, false},
		{"超时而未完成", 30, time.Second, true, false, false},
		{"混合媒体", 100, time.Second, false, true, false},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			ctx := newChannelMetricTestContext(t, scenario.name)
			info := newChannelMetricTestRelayInfo()
			info.IsStream = true
			BeginChannelMetricRequest(ctx)
			BindChannelMetricRelayInfo(ctx, info)
			BeginChannelMetricAttempt(ctx, info, 7, "渠道 A", 1)
			state := getChannelMetricRequestState(ctx)
			state.current.startedAt = time.Now().Add(-10 * time.Second)
			call := BeginChannelMetricUpstreamCall(ctx)
			CompleteChannelMetricUpstreamHeader(ctx, call, http.StatusOK, nil)
			info.StreamStatus = relaycommon.NewStreamStatus()
			if scenario.streamInterrupted {
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonTimeout, nil)
			} else {
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonDone, nil)
			}
			if !scenario.missingTiming {
				info.ChannelMetricFirstText = state.current.startedAt.Add(500 * time.Millisecond)
				info.ChannelMetricStreamCompletedAt = info.ChannelMetricFirstText.Add(scenario.duration)
			}
			AttachChannelMetricUsage(ctx, ChannelMetricUsage{OutputTokens: scenario.settledTokens, NonTextOutput: scenario.media})
			FinishChannelMetricAttempt(ctx, info, nil, false, "")
			FinishChannelMetricRequest(ctx, info, nil)
		})
	}
	batch := drainChannelMetricTestBatch(t, collector)
	require.NoError(t, flushChannelMetricBatch(context.Background(), batch))
	require.NoError(t, flushChannelMetricBatch(context.Background(), batch))
	second := batch.Clone()
	second.ID += ":second-node"
	second.NodeID = "second-node"
	require.NoError(t, flushChannelMetricBatch(context.Background(), second))
	filter := model.ChannelMetricBucketFilter{MetricScopes: []string{"channel_attempt"}}
	rows, err := model.QueryChannelMetricBuckets(db, filter)
	require.NoError(t, err)
	var attempts, valid, pairedTokens, duration, totalOutput int64
	for _, row := range rows {
		attempts += row.EventCount
		valid += row.GenerationSampleCount
		pairedTokens += row.GenerationOutputTokens
		duration += row.GenerationDurationMs
		totalOutput += row.OutputTokens
	}
	assert.EqualValues(t, 10, attempts)
	assert.EqualValues(t, 2, valid)
	assert.EqualValues(t, 80, pairedTokens)
	assert.EqualValues(t, 4000, duration)
	assert.EqualValues(t, 440, totalOutput)
	assert.Equal(t, "timeout", receiveChannelMetricFailureEvents(t, failures)[0].IssueType)
}

func TestChannelObservabilityRetryDoesNotReusePreviousStreamEvidence(t *testing.T) {
	collector, failures := installChannelMetricTestRuntime(t)
	ctx := newChannelMetricTestContext(t, "retry-stream-evidence")
	info := newChannelMetricTestRelayInfo()
	info.IsStream = true
	BeginChannelMetricRequest(ctx)
	BeginChannelMetricAttempt(ctx, info, 7, "首个渠道", 1)
	call := BeginChannelMetricUpstreamCall(ctx)
	CompleteChannelMetricUpstreamHeader(ctx, call, http.StatusOK, nil)
	info.StreamStatus = relaycommon.NewStreamStatus()
	info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonScannerErr, errors.New("unexpected EOF"))
	info.ReceivedResponseCount = 1
	info.ChannelMetricFirstText = time.Now()
	FinishChannelMetricAttempt(ctx, info, nil, true, "")
	BeginChannelMetricAttempt(ctx, info, 8, "重试渠道", 1)
	call = BeginChannelMetricUpstreamCall(ctx)
	CompleteChannelMetricUpstreamHeader(ctx, call, 0, context.DeadlineExceeded)
	err := types.NewError(context.DeadlineExceeded, types.ErrorCodeDoRequestFailed)
	FinishChannelMetricAttempt(ctx, info, err, false, "")
	FinishChannelMetricRequest(ctx, info, err)
	events := receiveChannelMetricFailureEvents(t, failures)
	require.Len(t, events, 2)
	assert.Equal(t, "stream_interrupted", events[0].IssueType)
	assert.True(t, events[0].PartialResponse)
	assert.Equal(t, 200, events[0].UpstreamStatusCode)
	assert.Equal(t, "timeout", events[1].IssueType)
	assert.False(t, events[1].PartialResponse)
	assert.True(t, events[1].UpstreamStatusPresent)
	assert.Zero(t, events[1].UpstreamStatusCode)
	assert.Empty(t, events[1].StreamEndReason)
	assert.NotEqual(t, events[0].EventId, events[1].EventId)
	batch := drainChannelMetricTestBatch(t, collector)
	for _, bucket := range batch.Buckets {
		assert.Zero(t, bucket.Counters.GenerationSampleCount)
	}
}

func TestChannelObservabilityFingerprintLimitPreservesDetailAndProblemType(t *testing.T) {
	settings := channel_metrics_setting.DefaultSetting()
	settings.MaxErrorFingerprintsPerHour = 1
	runtime := &channelMetricsRuntime{setting: settings}
	events := []model.ChannelFailureEvent{
		{EventId: "first", CreatedAt: 500, Fingerprint: "fingerprint-a", IssueType: "rate_limit", SafeErrorTemplate: "上游限流"},
		{EventId: "second", CreatedAt: 501, Fingerprint: "fingerprint-b", IssueType: "insufficient_quota", SafeErrorTemplate: "上游额度不足"},
		{EventId: "third", CreatedAt: 502, Fingerprint: "fingerprint-a", IssueType: "rate_limit", SafeErrorTemplate: "上游限流"},
	}
	runtime.boundFailureFingerprints(1, events)
	db := setupChannelAnalyticsTestDB(t)
	require.NoError(t, model.InsertChannelFailureEvents(db, events))
	counts, err := model.CountChannelErrorCoverage(db, model.ChannelFailureEventFilter{StartTs: 500, EndTs: 503})
	require.NoError(t, err)
	assert.EqualValues(t, 3, counts.RecordedCount)
	assert.EqualValues(t, 2, counts.ClassifiedCount)
	assert.EqualValues(t, 1, counts.LimitedCount)
	details, total, err := model.QueryChannelFailureEvents(db, model.ChannelFailureEventFilter{StartTs: 500, EndTs: 503, Classification: "unclassified"})
	require.NoError(t, err)
	require.EqualValues(t, 1, total)
	require.Len(t, details, 1)
	assert.Equal(t, "insufficient_quota", details[0].IssueType)
	assert.Equal(t, "上游额度不足", details[0].SafeErrorTemplate)
	newHour := []model.ChannelFailureEvent{{Fingerprint: "fingerprint-b"}}
	runtime.boundFailureFingerprints(2, newHour)
	assert.Equal(t, "fingerprint-b", newHour[0].Fingerprint)
}
