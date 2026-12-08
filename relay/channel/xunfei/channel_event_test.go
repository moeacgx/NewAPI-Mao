package xunfei

import (
	"context"
	"crypto/tls"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type xunfeiEventRecorder struct {
	*httptest.ResponseRecorder
	disconnected <-chan bool
}

func (recorder xunfeiEventRecorder) CloseNotify() <-chan bool {
	return recorder.disconnected
}

func TestXunfeiChannelEventDistinguishesWebSocketTermination(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:xunfei-event-test?mode=memory&cache=shared"),
		&gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.Log{}))
	require.NoError(t, model.MigrateChannelAnalyticsLogDB(db))
	require.NoError(t, model.MigrateChannelEventFeed(db))
	oldLog, oldName, oldManual := model.LOG_DB, common.NodeName, common.NodeNameManuallyConfigured
	model.LOG_DB, common.NodeName, common.NodeNameManuallyConfigured = db, "xunfei-fixture", true
	t.Cleanup(func() {
		model.LOG_DB, common.NodeName, common.NodeNameManuallyConfigured = oldLog, oldName, oldManual
	})
	require.NoError(t, service.InitChannelMetrics())
	t.Cleanup(service.ShutdownChannelMetrics)

	channel := &model.Channel{Id: 701, Models: "spark-v3.5"}
	scenarios := []struct {
		name   string
		packet string
		result string
	}{
		{"正常", `{"header":{"status":2},"payload":{"choices":{"status":2,"text":[{"content":"fixture answer"}]},"usage":{"text":{"prompt_tokens":4,"completion_tokens":3,"total_tokens":7}}}}`, "success"},
		{"坏帧", `{`, "failure"},
		{"缺终态", `{"payload":{"choices":{"status":1,"text":[{"content":"fixture partial"}]}}}`, "failure"},
		{"供应商失败", `{"header":{"code":314,"status":2}}`, "failure"},
		{"客户端取消", "", "cancelled"},
	}
	for _, streaming := range []bool{false, true} {
		for _, scenario := range scenarios {
			ctx, cancel := context.WithCancel(t.Context())
			t.Cleanup(cancel)
			upgraded := make(chan error, 1)
			terminated := make(chan struct{})
			upgrader := websocket.Upgrader{}
			server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
				defer close(terminated)
				conn, err := upgrader.Upgrade(writer, request, nil)
				if err != nil {
					upgraded <- err
					return
				}
				defer conn.Close()
				if _, _, err = conn.ReadMessage(); err != nil {
					upgraded <- err
					return
				}
				if scenario.packet == "" {
					upgraded <- nil
					cancel()
					_, _, err = conn.ReadMessage()
					assert.Error(t, err)
					return
				}
				upgraded <- conn.WriteMessage(websocket.TextMessage, []byte(scenario.packet))
			}))
			dialer := &websocket.Dialer{
				HandshakeTimeout: 2 * time.Second,
				TLSClientConfig: &tls.Config{RootCAs: server.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs,
					ServerName: "127.0.0.1"},
				NetDialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
					return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
				},
			}
			t.Cleanup(server.Close)
			recorder := xunfeiEventRecorder{ResponseRecorder: httptest.NewRecorder(), disconnected: make(chan bool)}
			request, _ := gin.CreateTestContext(recorder)
			request.Request = httptest.NewRequestWithContext(ctx, http.MethodPost, "/v1/chat/completions", nil)
			common.SetContextKey(request, constant.ContextKeySelectedChannel, channel)
			common.SetContextKey(request, constant.ContextKeySelectedChannelGroup, "fixture")
			common.SetContextKey(request, constant.ContextKeySelectedChannelGroupID, 7)
			info := &relaycommon.RelayInfo{IsStream: streaming, UsingGroup: "fixture", OriginModelName: "spark-v3.5",
				RelayFormat: types.RelayFormatOpenAI, ChannelMeta: &relaycommon.ChannelMeta{ApiKey: "fixture-app|fixture-secret|fixture-key"}}
			service.BeginChannelMetricRequest(request)
			service.BindChannelMetricRelayInfo(request, info)
			service.BeginChannelMetricAttempt(request, info, channel.Id, "fixture", 0)
			adaptor := &Adaptor{dialer: dialer}
			_, err := adaptor.ConvertOpenAIRequest(request, info, &dto.GeneralOpenAIRequest{Model: "spark-v3.5"})
			require.NoError(t, err)
			usage, relayErr := adaptor.DoResponse(request, nil, info)
			require.Nil(t, relayErr, "%s 流式=%t", scenario.name, streaming)
			require.NoError(t, <-upgraded)
			service.FinishChannelMetricAttempt(request, info, relayErr, false, "")
			if scenario.result == "success" {
				assert.Contains(t, recorder.Body.String(), "fixture answer")
				assert.Equal(t, 7, usage.(*dto.Usage).TotalTokens)
			}
			if scenario.name == "缺终态" {
				assert.Contains(t, recorder.Body.String(), "fixture partial")
			}
			if streaming && scenario.result != "cancelled" {
				assert.Contains(t, recorder.Body.String(), "[DONE]")
			}
			cancel()
			select {
			case <-terminated:
			case <-time.After(2 * time.Second):
				t.Fatal("讯飞模拟连接未结束")
			}
			server.Close()
		}
	}
	service.ShutdownChannelMetrics()
	filter := model.ChannelEventFilter{Instances: []string{"xunfei-fixture"}, Sources: []string{"relay"},
		Results: []string{"failure", "success", "cancelled"}}
	page, err := model.ReadChannelAttemptEvents(t.Context(), db, filter, 0, 20, time.Now().Add(-time.Hour).UnixMilli(), true)
	require.NoError(t, err)
	require.Len(t, page.Events, 2*len(scenarios))
	for index, event := range page.Events {
		scenario := scenarios[index%len(scenarios)]
		assert.Equal(t, 101, event.UpstreamStatus, scenario.name)
		assert.Equal(t, scenario.result, event.Result, scenario.name)
		if scenario.result == "failure" {
			assert.Equal(t, "stream_interrupted", event.FailureType, scenario.name)
			assert.Equal(t, "channel", event.FailureOwner, scenario.name)
		}
		if scenario.result == "cancelled" {
			assert.Equal(t, "client_cancelled", event.FailureType, scenario.name)
			assert.Equal(t, "client", event.FailureOwner, scenario.name)
		}
	}
}
