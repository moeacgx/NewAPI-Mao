package router

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	pluginruntime "github.com/QuantumNous/new-api/pkg/jsplugin"
	awsadapter "github.com/QuantumNous/new-api/relay/channel/aws"
	"github.com/QuantumNous/new-api/relay/channel/deepseek"
	"github.com/QuantumNous/new-api/relay/channel/gemini"
	pluginadapter "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	awssdk "github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/bedrockruntime"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	gormlog "gorm.io/gorm/logger"
)

func setupChannelEventReview(t *testing.T) (*gin.Engine, *gorm.DB, model.Group) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "feed.db")), &gorm.Config{Logger: gormlog.Default.LogMode(gormlog.Silent)})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	oldDB, oldLog, oldName, oldManual := model.DB, model.LOG_DB, common.NodeName, common.NodeNameManuallyConfigured
	oldRedis, oldMainType, oldLogType, oldSecret := common.RedisEnabled, common.MainDatabaseType(), common.LogDatabaseType(), common.SessionSecret
	model.DB, model.LOG_DB, common.NodeName, common.NodeNameManuallyConfigured = db, db, "review-node", true
	common.RedisEnabled, common.SessionSecret = false, "channel-feed-review-fixture"
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	common.SetLogDatabaseType(common.DatabaseTypeSQLite)
	model.InitDBColumns()
	t.Cleanup(func() {
		model.DB = oldDB
		model.LOG_DB, common.NodeName, common.NodeNameManuallyConfigured = oldLog, oldName, oldManual
		common.RedisEnabled, common.SessionSecret = oldRedis, oldSecret
		common.SetMainDatabaseType(oldMainType)
		common.SetLogDatabaseType(oldLogType)
		model.InitDBColumns()
	})
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.UserSession{}, &model.ChannelEventGrant{}, &model.Channel{}, &model.Group{}, &model.GroupAlias{}, &model.Log{}))
	require.NoError(t, model.MigrateChannelEventFeed(db))
	group := model.Group{Code: "default", Name: "默认演示线路"}
	require.NoError(t, db.Create(&group).Error)
	engine := gin.New()
	SetApiRouter(engine)
	return engine, db, group
}

func TestChannelEventReviewProductionRateLimitAvoidsPATQuery(t *testing.T) {
	oldEnabled, oldLimit, oldDuration := common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration
	common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = true, 1, 180
	t.Cleanup(func() {
		common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = oldEnabled, oldLimit, oldDuration
	})
	engine, db, _ := setupChannelEventReview(t)
	var statements bytes.Buffer
	model.DB = db.Session(&gorm.Session{Logger: gormlog.New(log.New(&statements, "", 0), gormlog.Config{LogLevel: gormlog.Info})})
	invalid := service.ChannelEventCredentialPrefix + strings.Repeat("a", 32) + "." + strings.Repeat("b", 64)
	send := func(path string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodGet, path, nil)
		request.RemoteAddr = "198.51.100.173:16300"
		request.Header.Set("Authorization", "Bearer "+invalid)
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, request)
		return recorder
	}
	first := send(channelFeedTestPath + "/events")
	require.Equal(t, http.StatusUnauthorized, first.Code)
	require.Contains(t, statements.String(), "channel_event_grants")
	require.False(t, strings.Contains(statements.String(), invalid), "SQL 输出含合成请求的凭据原值")
	require.NotContains(t, statements.String(), "access_token")
	second := send(channelFeedTestPath + "/events")
	require.Equal(t, http.StatusTooManyRequests, second.Code)
	assert.NotEmpty(t, second.Header().Get("Retry-After"))
	request := httptest.NewRequest(http.MethodGet, channelFeedTestPath+"/grants", nil)
	request.RemoteAddr = "198.51.100.174:16300"
	request.Header.Set("Authorization", "Bearer "+invalid)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)
	require.Equal(t, http.StatusUnauthorized, recorder.Code)
	assert.False(t, strings.Contains(statements.String(), invalid))
	assert.NotContains(t, statements.String(), "access_token")
}

func TestChannelEventReviewGrantWritesRequireUniqueKnownJSONFields(t *testing.T) {
	engine, db, group := setupChannelEventReview(t)
	_, root := issueFeatureRouterSession(t, common.RoleRootUser, "review-grant")
	valid := fmt.Sprintf(`{"name":"reader","instance_ids":["review-node"],"group_ids":[%d],"channel_ids":[]}`, group.Id)
	created := sendChannelFeedRequest(engine, http.MethodPost, "/grants", root, valid)
	require.Equal(t, http.StatusCreated, created.Code)
	var createdGrant struct {
		Grant service.ChannelEventGrantView
	}
	require.NoError(t, common.Unmarshal(created.Body.Bytes(), &createdGrant))
	before := model.ChannelEventGrant{}
	require.NoError(t, db.First(&before, "id = ?", createdGrant.Grant.ID).Error)
	for _, invalid := range []string{
		`{"name":"reader","instance_ids":["review-node"],"group_id":[]}`,
		`{"name":"reader","instance_ids":["review-node"],"group_ids":[1],"group_ids":[]}`,
		`{"name":"reader","instance_ids":["review-node"],"group_ids":[1],"group_\u0069ds":[]}`,
		`{"Name":"reader","instance_ids":["review-node"]}`,
		`{"name":"reader","instance_ids":["review-node"],"group_ids":null}`,
		`{"name":"reader","instance_ids":["review-node"]} {}`,
	} {
		assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodPost, "/grants", root, invalid).Code)
		assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodPut, "/grants/"+before.ID, root, invalid).Code)
	}
	var count int64
	require.NoError(t, db.Model(&model.ChannelEventGrant{}).Count(&count).Error)
	assert.EqualValues(t, 1, count)
	after := model.ChannelEventGrant{}
	require.NoError(t, db.First(&after, "id = ?", before.ID).Error)
	assert.Equal(t, before, after)
	update := sendChannelFeedRequest(engine, http.MethodPut, "/grants/"+before.ID, root,
		`{"name":"reader","instance_ids":["review-node"],"group_ids":[],"channel_ids":[]}`)
	require.Equal(t, http.StatusOK, update.Code)
	require.EventuallyWithT(t, func(collector *assert.CollectT) {
		var auditCount int64
		assert.NoError(collector, db.Model(&model.Log{}).Where("type = ?", model.LogTypeManage).Count(&auditCount).Error)
		assert.EqualValues(collector, 14, auditCount)
	}, 2*time.Second, 10*time.Millisecond)
}

func TestChannelEventReviewRejectsForeignAndRestoredLogStreams(t *testing.T) {
	engine, primaryDB, group := setupChannelEventReview(t)
	scope := model.ChannelEventScope{InstanceID: "review-node", GroupID: group.Id, ChannelID: 4, Source: "relay", Result: "failure"}
	require.NoError(t, model.AppendChannelAttemptEvents(t.Context(), primaryDB, []model.ChannelAttemptEvent{
		{EventID: "shared-first", ChannelEventScope: scope},
		{EventID: "original-second", ChannelEventScope: scope},
	}))
	grant, token, err := service.CreateChannelEventGrant(t.Context(), service.ChannelEventGrantInput{
		Name: "checkpoint-checker", ChannelEventFilter: model.ChannelEventFilter{Instances: []string{"review-node"}},
	})
	require.NoError(t, err)
	first, _ := readChannelFeedPage(t, engine, token, "?limit=1", http.StatusOK)
	require.Len(t, first.Events, 1)
	require.Equal(t, 2, first.Version)
	require.True(t, first.HasMore)
	require.NotNil(t, first.Coverage.CommittedThrough)
	assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodGet, "/events?cursor="+*first.Coverage.CommittedThrough, token, "").Code)
	assert.Equal(t, http.StatusBadRequest, sendChannelFeedRequest(engine, http.MethodGet, "/events?cursor=v1."+first.NextCursor[3:], token, "").Code)
	model.LOG_DB = primaryDB.Session(&gorm.Session{NewDB: true})
	second, _ := readChannelFeedPage(t, engine, token, "?limit=1&cursor="+first.NextCursor, http.StatusOK)
	require.Len(t, second.Events, 1)
	require.Equal(t, "original-second", second.Events[0].EventID)
	logDB, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := logDB.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, model.MigrateChannelEventFeed(logDB))
	require.NoError(t, model.AppendChannelAttemptEvents(t.Context(), logDB, []model.ChannelAttemptEvent{
		{EventID: "shared-first", ChannelEventScope: scope},
	}))
	model.LOG_DB = logDB
	foreign, _ := readChannelFeedPage(t, engine, token, "?cursor="+first.NextCursor, http.StatusConflict)
	require.Equal(t, "stream_changed", foreign.Coverage.State)
	assert.Empty(t, foreign.NextCursor)
	assert.Nil(t, foreign.Coverage.CommittedThrough)
	recovered, _ := readChannelFeedPage(t, engine, token, "?cursor="+foreign.RecoveryCursor, http.StatusOK)
	require.Len(t, recovered.Events, 1)
	assert.Equal(t, "shared-first", recovered.Events[0].EventID)

	origin, err := model.ReadChannelAttemptEvents(t.Context(), primaryDB, grant.ChannelEventFilter, 0, 1,
		time.Now().Add(-model.ChannelEventRetention).UnixMilli(), true)
	require.NoError(t, err)
	require.NoError(t, logDB.Table("channel_event_feed_heads").Where("id = ?", 1).Update("stream_id", origin.StreamID).Error)
	restored, _ := readChannelFeedPage(t, engine, token, "?cursor="+second.NextCursor, http.StatusConflict)
	assert.Equal(t, "stream_changed", restored.Coverage.State)
	require.NoError(t, model.AppendChannelAttemptEvents(t.Context(), logDB, []model.ChannelAttemptEvent{
		{EventID: "reused-position", ChannelEventScope: scope},
	}))
	diverged, _ := readChannelFeedPage(t, engine, token, "?cursor="+second.NextCursor, http.StatusConflict)
	assert.Equal(t, "stream_changed", diverged.Coverage.State)
	replayed, _ := readChannelFeedPage(t, engine, token, "?cursor="+diverged.RecoveryCursor, http.StatusOK)
	require.Len(t, replayed.Events, 2)
	assert.Equal(t, "reused-position", replayed.Events[1].EventID)
}

type channelEventReviewTransport func(*http.Request) (*http.Response, error)

func (transport channelEventReviewTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return transport(req)
}

func installChannelEventReviewTransport(t *testing.T, transport channelEventReviewTransport) {
	t.Helper()
	client, err := service.GetHttpClientWithProxySettings("", dto.ChannelSettings{})
	require.NoError(t, err)
	previous := client.Transport
	client.Transport = transport
	t.Cleanup(func() { client.Transport = previous })
}

func startChannelEventReviewWriter(t *testing.T, db *gorm.DB) {
	t.Helper()
	require.NoError(t, model.MigrateChannelAnalyticsLogDB(db))
	require.NoError(t, service.InitChannelMetrics())
	t.Cleanup(service.ShutdownChannelMetrics)
}

func TestChannelEventReviewProductionProbeDoesNotBorrowOperatorGroup(t *testing.T) {
	engine, db, operatorGroup := setupChannelEventReview(t)
	_, root := issueFeatureRouterSession(t, common.RoleRootUser, "review-probe")
	targetGroup := model.Group{Code: "target-only", Name: "目标线路"}
	require.NoError(t, db.Create(&targetGroup).Error)
	targetURL := "https://probe-fixture.invalid"
	target := model.Channel{Id: 701, Type: constant.ChannelTypeOpenAI, Name: "fixture", Group: targetGroup.Code,
		Key: "fixture-provider-key", Models: "gpt-4o-mini", BaseURL: &targetURL}
	require.NoError(t, db.Create(&target).Error)
	previousPrices := ratio_setting.ModelPrice2JSONString()
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"gpt-4o-mini":0.01}`))
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(previousPrices)) })
	calls := 0
	installChannelEventReviewTransport(t, func(req *http.Request) (*http.Response, error) {
		calls++
		assert.Equal(t, "/v1/chat/completions", req.URL.Path)
		return &http.Response{StatusCode: 429, Body: io.NopCloser(strings.NewReader(`{"error":{"message":"fixture","code":"rate_limit_exceeded"}}`)), Header: make(http.Header)}, nil
	})
	startChannelEventReviewWriter(t, db)
	probe := serveFeatureRouterRequest(engine, http.MethodGet, "/api/channel/test/701?model=gpt-4o-mini&endpoint_type=openai", root)
	require.Equal(t, http.StatusOK, probe.Code)
	require.Equal(t, 1, calls, probe.Body.String())
	service.ShutdownChannelMetrics()
	for _, scope := range []struct {
		groups []int
		want   int
	}{
		{[]int{operatorGroup.Id}, 0}, {[]int{targetGroup.Id}, 0}, {nil, 1},
	} {
		_, token, err := service.CreateChannelEventGrant(t.Context(), service.ChannelEventGrantInput{
			Name: "probe-checker", ChannelEventFilter: model.ChannelEventFilter{
				Instances: []string{"review-node"}, Groups: scope.groups, Sources: []string{"probe"},
				IncludeUnknown: len(scope.groups) == 0,
			},
		})
		require.NoError(t, err)
		page, _ := readChannelFeedPage(t, engine, token, "", http.StatusOK)
		require.Len(t, page.Events, scope.want)
		if len(page.Events) == 1 {
			assert.Zero(t, page.Events[0].GroupID)
			assert.Equal(t, "unknown", page.Events[0].Attribution)
			assert.Equal(t, 429, page.Events[0].UpstreamStatus)
		}
	}
}

func TestChannelEventReviewActualAdapterTransports(t *testing.T) {
	engine, db, group := setupChannelEventReview(t)
	startChannelEventReviewWriter(t, db)
	const claudeModel = "claude-3-5-sonnet-20240620"
	const geminiModel = "gemini-2.5-pro-thinking-1024"
	const deepSeekModel = "deepseek-flash-low"
	geminiSettings := model_setting.GetGeminiSettings()
	oldThinking := geminiSettings.ThinkingAdapterEnabled
	geminiSettings.ThinkingAdapterEnabled = true
	t.Cleanup(func() { geminiSettings.ThinkingAdapterEnabled = oldThinking })
	target := model.Channel{Id: 702, Type: constant.ChannelTypeOpenAI,
		Models: claudeModel + ",token-model,gemini-2.5-pro-thinking-*," + deepSeekModel + ",model-alias"}
	attempt := func(modelName string, source channelEventTransportSource) (*gin.Context, *relaycommon.RelayInfo) {
		request, _ := gin.CreateTestContext(httptest.NewRecorder())
		request.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		common.SetContextKey(request, constant.ContextKeySelectedChannel, &target)
		common.SetContextKey(request, constant.ContextKeySelectedChannelGroup, group.Code)
		common.SetContextKey(request, constant.ContextKeySelectedChannelGroupID, group.Id)
		service.BeginChannelMetricRequest(request)
		info := &relaycommon.RelayInfo{OriginModelName: modelName, UsingGroup: group.Code, RelayFormat: types.RelayFormatOpenAI,
			ChannelMeta: &relaycommon.ChannelMeta{ApiKey: "fixture-ak|fixture-sk|us-east-1", UpstreamModelName: modelName,
				ChannelBaseUrl: "https://adapter-fixture.invalid", ChannelType: target.Type}}
		if source == channelEventTaskTransport {
			info.TaskRelayInfo = &relaycommon.TaskRelayInfo{}
		}
		service.BindChannelMetricRelayInfo(request, info)
		service.BeginChannelMetricAttempt(request, info, target.Id, "", target.Type)
		return request, info
	}
	var transportError error
	brokenAWSStream := false
	actualCalls := 0
	expectedModels := map[int]string{5: "deepseek-flash", 6: "deepseek-chat", 7: "deepseek-reasoner", 8: "deepseek-chat", 9: "fixture-private-user"}
	installChannelEventReviewTransport(t, func(req *http.Request) (*http.Response, error) {
		actualCalls++
		if transportError != nil {
			return nil, transportError
		}
		header := make(http.Header)
		if brokenAWSStream {
			header.Set("Content-Type", "application/vnd.amazon.eventstream")
			return &http.Response{StatusCode: 200, Body: io.NopCloser(iotest.ErrReader(io.ErrUnexpectedEOF)), Header: header}, nil
		}
		header.Set("Content-Type", "application/json")
		header.Set("X-Amzn-Errortype", "ThrottlingException")
		if req.URL.Host == "adapter-fixture.invalid" && req.URL.Path == "/v1/chat/completions" {
			var sent struct {
				Model string `json:"model"`
			}
			require.NoError(t, common.DecodeJson(req.Body, &sent))
			assert.Equal(t, expectedModels[actualCalls], sent.Model)
		}
		return &http.Response{StatusCode: 429, Body: io.NopCloser(strings.NewReader(`{"message":"fixture"}`)), Header: header}, nil
	})
	for _, stream := range []bool{false, true} {
		request, info := attempt(claudeModel, channelEventRelayTransport)
		info.IsStream = stream
		adaptor := &awsadapter.Adaptor{ClientMode: awsadapter.ClientModeAKSK}
		_, err := adaptor.DoRequest(request, info, strings.NewReader(`{"model":"synthetic","messages":[]}`))
		require.NoError(t, err)
		options := adaptor.AwsClient.Options()
		options.Retryer = awssdk.NopRetryer{}
		adaptor.AwsClient = bedrockruntime.New(options)
		_, relayErr := adaptor.DoResponse(request, nil, info)
		require.NotNil(t, relayErr)
		service.ResetStatusCode(relayErr, `{"429":"400"}`)
		assert.Equal(t, 400, relayErr.StatusCode)
		service.FinishChannelMetricAttempt(request, info, relayErr, false, "")
	}
	plugin, err := pluginruntime.CompilePlugin(tokenUsagePluginFixture, pluginruntime.Options{})
	require.NoError(t, err)
	for _, sent := range []bool{false, true} {
		request, info := attempt("token-model", channelEventTaskTransport)
		adaptor := pluginadapter.New(plugin)
		adaptor.Init(info)
		if sent {
			info.ApiKey = "fixture-js-key"
			request.Set("task_request", relaycommon.TaskSubmitReq{Prompt: "fixture prompt"})
			require.Nil(t, adaptor.ValidateRequestAndSetAction(request, info))
			body, err := adaptor.BuildRequestBody(request, info)
			require.NoError(t, err)
			transportError = context.DeadlineExceeded
			response, err := adaptor.DoRequest(request, info, body)
			require.ErrorIs(t, err, context.DeadlineExceeded)
			require.Nil(t, response)
			service.FinishChannelMetricAttempt(request, info, types.NewError(err, types.ErrorCodeDoRequestFailed), false, "")
		} else {
			_, err := adaptor.DoRequest(request, info, nil)
			require.Error(t, err)
			service.FinishChannelMetricAttempt(request, info, types.NewError(err, types.ErrorCodeConvertRequestFailed), false, "")
		}
		assert.Equal(t, sent, info.UpstreamRequestSent)
	}
	transportError = nil
	request, info := attempt(geminiModel, channelEventRelayTransport)
	adaptor := &gemini.Adaptor{}
	response, err := adaptor.DoRequest(request, info, strings.NewReader(`{"contents":[]}`))
	require.NoError(t, err)
	require.NoError(t, response.(*http.Response).Body.Close())
	service.FinishChannelMetricAttempt(request, info, types.NewOpenAIError(errors.New("fixture"), types.ErrorCodeBadResponseStatusCode, 429), false, "")
	for _, scenario := range []struct {
		requested string
		mapping   string
		override  map[string]any
	}{
		{requested: deepSeekModel},
		{requested: "model-alias", mapping: `{"model-alias":"deepseek-chat"}`},
		{requested: "model-alias", mapping: `{"model-alias":"deepseek-chat"}`, override: map[string]any{"model": "deepseek-reasoner"}},
		{requested: "model-alias", mapping: `{"model-alias":"deepseek-reasoner"}`, override: map[string]any{
			"operations": []any{map[string]any{"mode": "set", "path": "model", "value": "deepseek-chat"}},
		}},
		{requested: "model-alias", mapping: `{"model-alias":"deepseek-chat"}`, override: map[string]any{
			"operations": []any{map[string]any{"mode": "copy", "from": "user", "to": "model"}},
		}},
	} {
		request, info := attempt(scenario.requested, channelEventRelayTransport)
		request.Set("model_mapping", scenario.mapping)
		payload := &dto.GeneralOpenAIRequest{Model: scenario.requested, User: []byte(`"fixture-private-user"`)}
		require.NoError(t, helper.ModelMappedHelper(request, info, payload))
		adaptor := &deepseek.Adaptor{}
		converted, err := adaptor.ConvertOpenAIRequest(request, info, payload)
		require.NoError(t, err)
		body, err := common.Marshal(converted)
		require.NoError(t, err)
		info.ParamOverride = scenario.override
		body, err = relaycommon.ApplyParamOverrideWithRelayInfo(body, info)
		require.NoError(t, err)
		response, err := adaptor.DoRequest(request, info, bytes.NewReader(body))
		require.NoError(t, err)
		relayErr := service.RelayErrorHandler(request.Request.Context(), response.(*http.Response), false)
		service.FinishChannelMetricAttempt(request, info, relayErr, false, "")
	}
	request, info = attempt(claudeModel, channelEventRelayTransport)
	info.IsStream = true
	brokenAWSStream = true
	streamAdaptor := &awsadapter.Adaptor{ClientMode: awsadapter.ClientModeAKSK}
	_, err = streamAdaptor.DoRequest(request, info, strings.NewReader(`{"model":"synthetic","messages":[]}`))
	require.NoError(t, err)
	streamOptions := streamAdaptor.AwsClient.Options()
	streamOptions.Retryer = awssdk.NopRetryer{}
	streamAdaptor.AwsClient = bedrockruntime.New(streamOptions)
	_, streamErr := streamAdaptor.DoResponse(request, nil, info)
	service.FinishChannelMetricAttempt(request, info, streamErr, false, "")
	brokenAWSStream = false
	request, info = attempt("token-model", channelEventTaskTransport)
	info.ApiKey = "fixture-js-key"
	request.Set("task_request", relaycommon.TaskSubmitReq{Prompt: "fixture prompt"})
	taskAdaptor := pluginadapter.New(plugin)
	taskAdaptor.Init(info)
	require.Nil(t, taskAdaptor.ValidateRequestAndSetAction(request, info))
	taskBody, err := taskAdaptor.BuildRequestBody(request, info)
	require.NoError(t, err)
	taskResponse, err := taskAdaptor.DoRequest(request, info, taskBody)
	require.NoError(t, err)
	taskErr := service.RelayErrorHandler(request.Request.Context(), taskResponse, false)
	service.FinishChannelMetricAttempt(request, info, taskErr, false, "")
	require.Equal(t, 11, actualCalls)
	service.ShutdownChannelMetrics()
	_, token, err := service.CreateChannelEventGrant(t.Context(), service.ChannelEventGrantInput{
		Name: "transport-checker", ChannelEventFilter: model.ChannelEventFilter{Instances: []string{"review-node"},
			Groups: []int{group.Id}, Sources: []string{"relay", "task"}, Results: []string{"failure", "not_sent"}},
	})
	require.NoError(t, err)
	page, _ := readChannelFeedPage(t, engine, token, "", http.StatusOK)
	require.Len(t, page.Events, 12)
	for _, event := range page.Events[:2] {
		assert.True(t, event.UpstreamStarted)
		assert.Equal(t, "rate_limit", event.FailureType)
		assert.Equal(t, "channel", event.FailureOwner)
		assert.Equal(t, 429, event.UpstreamStatus)
		assert.Equal(t, claudeModel, event.RequestedModel)
		assert.NotEmpty(t, event.UpstreamModel)
	}
	assert.Equal(t, "not_sent", page.Events[2].Result)
	assert.Equal(t, "task", page.Events[2].Source)
	assert.Equal(t, "timeout", page.Events[3].FailureType)
	assert.Equal(t, "task", page.Events[3].Source)
	assert.Zero(t, page.Events[3].UpstreamStatus)
	assert.Equal(t, geminiModel, page.Events[4].RequestedModel)
	assert.Equal(t, "gemini-2.5-pro", page.Events[4].UpstreamModel)
	assert.Equal(t, deepSeekModel, page.Events[5].RequestedModel)
	assert.Equal(t, "deepseek-flash", page.Events[5].UpstreamModel)
	assert.Equal(t, "deepseek-chat", page.Events[6].UpstreamModel)
	assert.Equal(t, "deepseek-reasoner", page.Events[7].UpstreamModel)
	assert.Equal(t, "deepseek-chat", page.Events[8].UpstreamModel)
	assert.Empty(t, page.Events[9].UpstreamModel)
	assert.Equal(t, "stream_error", page.Events[10].Outcome)
	assert.Equal(t, "stream_interrupted", page.Events[10].FailureType)
	assert.Equal(t, 200, page.Events[10].UpstreamStatus)
	assert.Equal(t, "task", page.Events[11].Source)
	assert.Equal(t, 429, page.Events[11].UpstreamStatus)
}

type channelEventTransportSource int

const (
	channelEventRelayTransport channelEventTransportSource = iota
	channelEventTaskTransport
)
