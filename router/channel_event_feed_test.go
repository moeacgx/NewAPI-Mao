package router

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const channelFeedTestPath = "/api/channel-event-feed"

func TestChannelEventFeedSyntheticAcceptance(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupFeatureRouterAuthTest(t)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	previousLog, previousNode, previousManual := model.LOG_DB, common.NodeName, common.NodeNameManuallyConfigured
	model.LOG_DB, common.NodeName, common.NodeNameManuallyConfigured = db, "synthetic-node", true
	t.Cleanup(func() {
		model.LOG_DB, common.NodeName, common.NodeNameManuallyConfigured = previousLog, previousNode, previousManual
	})
	require.NoError(t, model.MigrateChannelEventFeed(db))
	require.NoError(t, model.MigrateChannelAnalyticsLogDB(db))
	require.NoError(t, db.AutoMigrate(&model.ChannelEventGrant{}, &model.Group{}, &model.GroupAlias{}, &model.Channel{}))
	require.NoError(t, db.Create(&model.Group{Code: "default", Name: "默认鉴权分组"}).Error)
	primary := model.Group{Code: "route-main", Name: "主线路"}
	other := model.Group{Code: "route-other", Name: "其他线路"}
	require.NoError(t, db.Create(&primary).Error)
	require.NoError(t, db.Create(&other).Error)
	require.NoError(t, db.Create(&model.GroupAlias{Alias: "route-legacy", GroupId: primary.Id}).Error)
	channels := []model.Channel{
		{Id: 51, Type: 1, Name: "source", Key: "fixture-provider-credential", Models: "model-a,model-b"},
		{Id: 52, Type: 1, Name: "fallback", Key: "fixture-provider-credential", Models: "model-a"},
	}
	require.NoError(t, db.Create(&channels).Error)
	_, rootToken := issueFeatureRouterSession(t, common.RoleRootUser, "feed-root")
	engine := gin.New()
	engine.GET(channelFeedTestPath+"/events", controller.GetChannelEventFeed)
	registerChannelEventFeedRoutes(engine.Group("/api"))
	createBody := fmt.Sprintf(`{"name":"consumer","instance_ids":["synthetic-node"],"channel_ids":[51,52],"group_ids":[%d],"results":["failure","success","not_sent"]}`, primary.Id)
	created := sendChannelFeedRequest(engine, http.MethodPost, "/grants", rootToken, createBody)
	require.Equal(t, http.StatusCreated, created.Code, created.Body.String())
	var grant struct {
		Grant service.ChannelEventGrantView `json:"grant"`
		Token string                        `json:"token"`
	}
	require.NoError(t, common.Unmarshal(created.Body.Bytes(), &grant))
	require.NotEmpty(t, grant.Token)
	assert.Contains(t, created.Header().Get("Cache-Control"), "no-store")
	require.Equal(t, http.StatusUnauthorized, sendChannelFeedRequest(engine, http.MethodGet, "/events", rootToken, "").Code)
	require.NotEqual(t, http.StatusOK, sendChannelFeedRequest(engine, http.MethodGet, "/grants", grant.Token, "").Code)

	require.NoError(t, service.InitChannelMetrics())
	t.Cleanup(service.ShutdownChannelMetrics)
	initial, _ := readChannelFeedPage(t, engine, grant.Token, "", http.StatusOK)
	assert.Empty(t, initial.Events)
	assert.Equal(t, "unsealed", initial.Coverage.State)
	assert.True(t, initial.Coverage.CaptureUnverified)
	assert.Nil(t, initial.Coverage.CommittedThrough)

	newAttempt := func(modelName string) (*gin.Context, *relaycommon.RelayInfo) {
		request, _ := gin.CreateTestContext(httptest.NewRecorder())
		request.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"prompt":"fixture-private-prompt"}`))
		request.Request.Header.Set("Authorization", "Bearer fixture-private-user-credential")
		common.SetContextKey(request, common.RequestIdKey, "fixture-private-request-id")
		common.SetContextKey(request, constant.ContextKeyUsingGroup, "route-legacy")
		service.BeginChannelMetricRequest(request)
		info := &relaycommon.RelayInfo{OriginModelName: modelName, UsingGroup: "route-legacy"}
		service.BindChannelMetricRelayInfo(request, info)
		return request, info
	}
	completeAttempt := func(request *gin.Context, info *relaycommon.RelayInfo, channel *model.Channel,
		status int, transport error, relayError *types.NewAPIError, retry bool, sent bool,
	) {
		t.Helper()
		require.Nil(t, middleware.SetupContextForSelectedChannel(request, channel, info.OriginModelName))
		info.InitChannelMeta(request)
		service.BeginChannelMetricAttempt(request, info, channel.Id, channel.Name, channel.Type)
		if sent {
			call := service.BeginChannelMetricTransport(request, info)
			require.Positive(t, call)
			service.CompleteChannelMetricUpstreamHeader(request, call, status, transport)
		}
		service.FinishChannelMetricAttempt(request, info, relayError, retry, "fixture-private-error-text")
		middleware.ReleaseChannelConcurrencyForContext(request)
	}

	requestA, infoA := newAttempt("model-a")
	requestB, infoB := newAttempt("model-b")
	rateLimited := types.WithOpenAIError(types.OpenAIError{Message: "fixture-private-error-text", Code: "rate_limit_exceeded"}, http.StatusTooManyRequests)
	completeAttempt(requestA, infoA, &channels[0], 429, nil, rateLimited, true, true)
	const interval = 25 * time.Millisecond
	const inspectionPeriod = 5 * time.Second
	poll := func(cursor string, count int) ([]service.ChannelEventRecord, string, map[string]time.Time) {
		t.Helper()
		records := make([]service.ChannelEventRecord, 0, count)
		timestamps := make(map[string]time.Time)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		deadline := time.NewTimer(inspectionPeriod)
		defer deadline.Stop()
		for len(records) < count {
			select {
			case <-deadline.C:
				t.Fatalf("巡检前读取 %d/%d 条事件", len(records), count)
			case <-ticker.C:
				page, raw := readChannelFeedPage(t, engine, grant.Token, "?limit=1&cursor="+url.QueryEscape(cursor), http.StatusOK)
				for _, secret := range []string{"fixture-private-prompt", "fixture-private-request-id", "fixture-provider-credential",
					"fixture-private-user-credential", "fixture-private-error-text", "route-legacy", grant.Token, "position_id", "output_tokens"} {
					assert.NotContains(t, raw, secret)
				}
				for _, event := range page.Events {
					timestamps[event.EventID] = time.Now()
					records = append(records, event)
				}
				cursor = page.NextCursor
			}
		}
		return records, cursor, timestamps
	}
	first, cursor, observed := poll(initial.NextCursor, 1)
	require.Len(t, first, 1)
	assert.Equal(t, "model-a", first[0].RequestedModel)
	assert.Equal(t, "model-a", first[0].UpstreamModel)
	assert.Equal(t, "failure", first[0].Result)
	assert.Equal(t, "rate_limit", first[0].FailureType)
	assert.Equal(t, 429, first[0].UpstreamStatus)
	assert.Equal(t, "主线路", first[0].GroupName)
	assert.True(t, first[0].RetryPlanned)
	assert.NotEmpty(t, first[0].TraceID)

	timeout := types.NewError(context.DeadlineExceeded, types.ErrorCodeDoRequestFailed)
	completeAttempt(requestA, infoA, &channels[0], 0, context.DeadlineExceeded, timeout, true, true)
	completeAttempt(requestB, infoB, &channels[0], 200, nil, nil, false, true)
	completeAttempt(requestA, infoA, &channels[1], 200, nil, nil, false, true)
	service.FinishChannelMetricRequest(requestA, infoA, nil)
	service.FinishChannelMetricRequest(requestB, infoB, nil)
	tail, tailCursor, tailObserved := poll(cursor, 3)
	require.Len(t, tail, 3)
	assert.Equal(t, "timeout", tail[0].FailureType)
	assert.Equal(t, "model-a", tail[0].RequestedModel)
	assert.Equal(t, 51, tail[0].ChannelID)
	assert.Equal(t, "model-b", tail[1].RequestedModel)
	assert.Equal(t, "success", tail[1].Result)
	assert.NotEqual(t, first[0].TraceID, tail[1].TraceID)
	assert.Equal(t, 52, tail[2].ChannelID)
	assert.Equal(t, "success", tail[2].Result)
	assert.Equal(t, first[0].TraceID, tail[0].TraceID)
	assert.Equal(t, first[0].TraceID, tail[2].TraceID)
	durations := []time.Duration{observed[first[0].EventID].Sub(time.UnixMilli(first[0].OccurredAtMS))}
	for _, record := range tail {
		durations = append(durations, tailObserved[record.EventID].Sub(time.UnixMilli(record.OccurredAtMS)))
	}
	for _, elapsed := range durations {
		assert.GreaterOrEqual(t, elapsed, time.Duration(0))
		assert.Less(t, elapsed, inspectionPeriod)
	}
	t.Logf("合成验收 4 次尝试、2 个逻辑请求、双渠道、客户端每 %s 轮询、每页 1 条、巡检周期 %s；逐例可见延迟 A429=%s A超时=%s B成功=%s A切换成功=%s",
		interval, inspectionPeriod, durations[0], durations[1], durations[2], durations[3])

	assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodGet, "/events?group_id="+fmt.Sprint(other.Id), grant.Token, "").Code)
	assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodGet, "/events?cursor="+tailCursor+"&channel_id=51", grant.Token, "").Code)
	tampered := tailCursor[:3] + "?" + tailCursor[4:]
	assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodGet, "/events?cursor="+url.QueryEscape(tampered), grant.Token, "").Code)

	failureScope := model.ChannelEventScope{InstanceID: "synthetic-node", ChannelID: 51, GroupID: primary.Id, Source: "relay", Result: "failure"}
	probeScope := failureScope
	probeScope.Source = "probe"
	foreignInstance, foreignChannel, foreignGroup, unknown := failureScope, failureScope, failureScope, failureScope
	foreignInstance.InstanceID, foreignChannel.ChannelID, foreignGroup.GroupID, unknown.GroupID = "foreign-node", 84, other.Id, 0
	require.NoError(t, model.AppendChannelAttemptEvents(t.Context(), db, []model.ChannelAttemptEvent{
		{EventID: "probe-fixture", ChannelEventScope: probeScope, UpstreamStarted: true},
		{EventID: "foreign-node-fixture", ChannelEventScope: foreignInstance},
		{EventID: "foreign-channel-fixture", ChannelEventScope: foreignChannel},
		{EventID: "foreign-group-fixture", ChannelEventScope: foreignGroup, GapReason: "queue_full"},
		{EventID: "unknown-fixture", ChannelEventScope: unknown, UpstreamStarted: true},
	}))
	empty, _ := readChannelFeedPage(t, engine, grant.Token, "?cursor="+tailCursor, http.StatusOK)
	assert.Empty(t, empty.Events)
	assert.False(t, empty.HasMore)
	assert.Equal(t, "unsealed", empty.Coverage.State)

	broadGrant, broadToken, err := service.CreateChannelEventGrant(t.Context(), service.ChannelEventGrantInput{
		Name: "diagnostic", ChannelEventFilter: model.ChannelEventFilter{
			Instances: []string{"synthetic-node"}, Sources: []string{"relay", "probe"},
			Results: []string{"failure", "not_sent"}, IncludeUnknown: true,
		},
	})
	require.NoError(t, err)
	assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodGet, "/events?cursor="+tailCursor, broadToken, "").Code)
	probes, _ := readChannelFeedPage(t, engine, broadToken, "?traffic_source=probe", http.StatusOK)
	require.Len(t, probes.Events, 1)
	assert.Equal(t, "probe", probes.Events[0].Source)
	diagnostics, _ := readChannelFeedPage(t, engine, broadToken, "?channel_id=51", http.StatusOK)
	require.Len(t, diagnostics.Events, 4)
	assert.Equal(t, "queue_full", findChannelFeedRecord(t, diagnostics.Events, "foreign-group-fixture").GapReason)
	allDiagnostic, _ := readChannelFeedPage(t, engine, broadToken, "", http.StatusOK)
	assert.Equal(t, "unknown", findChannelFeedRecord(t, allDiagnostic.Events, "unknown-fixture").Attribution)
	rotated := sendChannelFeedRequest(engine, http.MethodPost, "/grants/"+broadGrant.ID+"/rotate-token", rootToken, "")
	require.Equal(t, http.StatusOK, rotated.Code, rotated.Body.String())
	var rotatedCredential struct {
		Token string `json:"token"`
	}
	require.NoError(t, common.Unmarshal(rotated.Body.Bytes(), &rotatedCredential))
	require.NotEmpty(t, rotatedCredential.Token)
	assert.Equal(t, http.StatusUnauthorized, sendChannelFeedRequest(engine, http.MethodGet, "/events", broadToken, "").Code)
	assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodGet, "/events?cursor="+allDiagnostic.NextCursor, rotatedCredential.Token, "").Code)
	require.NoError(t, db.Model(&model.Group{}).Where("id = ?", primary.Id).Update("name", "主线新名称").Error)
	replayed, _ := readChannelFeedPage(t, engine, grant.Token, "?limit=1&cursor="+initial.NextCursor, http.StatusOK)
	require.Len(t, replayed.Events, 1)
	assert.Equal(t, first[0].EventID, replayed.Events[0].EventID)
	assert.Equal(t, primary.Id, replayed.Events[0].GroupID)
	assert.Equal(t, "主线新名称", replayed.Events[0].GroupName)

	require.NoError(t, db.Model(&model.ChannelAttemptEvent{}).Where("event_id = ?", first[0].EventID).
		Update("available_at_ms", time.Now().Add(-model.ChannelEventRetention-time.Hour).UnixMilli()).Error)
	expired, _ := readChannelFeedPage(t, engine, grant.Token, "?cursor="+initial.NextCursor, http.StatusGone)
	assert.Equal(t, "expired", expired.Coverage.State)
	assert.True(t, expired.Coverage.HistoryTruncated)
	assert.NotEmpty(t, expired.RecoveryCursor)
	recovered, _ := readChannelFeedPage(t, engine, grant.Token, "?cursor="+expired.RecoveryCursor, http.StatusOK)
	require.Len(t, recovered.Events, 3)
	assert.Equal(t, tail[0].EventID, recovered.Events[0].EventID)

	notSentRequest, notSentInfo := newAttempt("fixture-private-user-credential")
	blocked := types.NewError(fmt.Errorf("fixture-private-error-text"), types.ErrorCodeBadRequestBody)
	completeAttempt(notSentRequest, notSentInfo, &channels[0], 0, nil, blocked, false, false)
	unissued, _, _ := poll(recovered.NextCursor, 1)
	require.Len(t, unissued, 1)
	assert.Equal(t, "not_sent", unissued[0].Result)
	assert.Equal(t, "not_sent", unissued[0].Attribution)
	assert.Empty(t, unissued[0].RequestedModel)
	assert.Empty(t, unissued[0].UpstreamModel)
	require.NoError(t, model.AppendChannelAttemptEvents(t.Context(), db, []model.ChannelAttemptEvent{
		{EventID: "known-gap", ChannelEventScope: failureScope, GapReason: "queue_full"},
	}))
	gapped, _ := readChannelFeedPage(t, engine, grant.Token, "?cursor="+recovered.NextCursor, http.StatusOK)
	assert.Equal(t, "gap", gapped.Coverage.State)
	assert.Equal(t, "queue_full", findChannelFeedRecord(t, gapped.Events, "known-gap").GapReason)

	shrunkBody := fmt.Sprintf(`{"name":"consumer","instance_ids":["synthetic-node"],"channel_ids":[51],"group_ids":[%d]}`, primary.Id)
	shrunk := sendChannelFeedRequest(engine, http.MethodPut, "/grants/"+grant.Grant.ID, rootToken, shrunkBody)
	require.Equal(t, http.StatusOK, shrunk.Code, shrunk.Body.String())
	assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodGet, "/events?cursor="+tailCursor, grant.Token, "").Code)
	limited, _ := readChannelFeedPage(t, engine, grant.Token, "", http.StatusOK)
	require.Len(t, limited.Events, 2)
	assert.Equal(t, tail[0].EventID, limited.Events[0].EventID)
	list := sendChannelFeedRequest(engine, http.MethodGet, "/grants", rootToken, "")
	require.Equal(t, http.StatusOK, list.Code)
	assert.NotContains(t, list.Body.String(), grant.Token)
	assert.NotContains(t, list.Body.String(), "secret_hash")
	assert.NotContains(t, list.Body.String(), "cursor_key")
	revoked := sendChannelFeedRequest(engine, http.MethodPost, "/grants/"+grant.Grant.ID+"/revoke", rootToken, "")
	require.Equal(t, http.StatusOK, revoked.Code, revoked.Body.String())
	assert.Equal(t, http.StatusUnauthorized, sendChannelFeedRequest(engine, http.MethodGet, "/events?cursor="+limited.NextCursor, grant.Token, "").Code)
	for _, original := range channels {
		var channel model.Channel
		require.NoError(t, db.First(&channel, original.Id).Error)
		assert.Equal(t, original, channel)
	}
}

func findChannelFeedRecord(t *testing.T, events []service.ChannelEventRecord, id string) service.ChannelEventRecord {
	t.Helper()
	for _, event := range events {
		if event.EventID == id {
			return event
		}
	}
	t.Fatalf("缺少事件 %s", id)
	return service.ChannelEventRecord{}
}

func sendChannelFeedRequest(engine *gin.Engine, method, path, token, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, channelFeedTestPath+path, strings.NewReader(body))
	request.Header.Set("Authorization", "Bearer "+token)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)
	return recorder
}

func readChannelFeedPage(t *testing.T, engine *gin.Engine, token, query string, status int) (service.ChannelEventFeedPage, string) {
	t.Helper()
	response := sendChannelFeedRequest(engine, http.MethodGet, "/events"+query, token, "")
	require.Equal(t, status, response.Code, response.Body.String())
	var page service.ChannelEventFeedPage
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &page))
	return page, response.Body.String()
}
