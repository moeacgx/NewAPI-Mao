package relay

import (
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTextHelperGeminiStreamAudioSettlement(t *testing.T) {
	service.InitHttpClient()
	batch, logConsume := common.BatchUpdateEnabled, common.LogConsumeEnabled
	oldRatios := ratio_setting.AudioRatio2JSONString()
	t.Cleanup(func() {
		common.BatchUpdateEnabled, common.LogConsumeEnabled = batch, logConsume
		require.NoError(t, ratio_setting.UpdateAudioRatioByJSONString(oldRatios))
	})
	common.BatchUpdateEnabled, common.LogConsumeEnabled = true, false
	require.NoError(t, ratio_setting.UpdateAudioRatioByJSONString(`{"test-audio-rate":2}`))

	const first = `data: {"candidates":[{"content":{"parts":[{"text":"hello"}]}}],"usageMetadata":{"promptTokenCount":100,"promptTokensDetails":[{"modality":"AUDIO","tokenCount":20}]}}` + "\n\n"
	const last = `data: {"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":100,"candidatesTokenCount":5,"totalTokenCount":105,"candidatesTokensDetails":[{"modality":"TEXT","tokenCount":5}]%s}}`
	const totalsOnly = `data: {"usageMetadata":{"promptTokenCount":100,"candidatesTokenCount":5,"totalTokenCount":105}}`
	const actualAudio = `,"promptTokensDetails":[{"modality":"AUDIO","tokenCount":20}]`
	const actualInput = `,"promptTokensDetails":[{"modality":"TEXT","tokenCount":80},{"modality":"AUDIO","tokenCount":20}]`
	pcm := base64.StdEncoding.EncodeToString(make([]byte, 48000))
	audioOnly := `data: {"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"audio/pcm;rate=24000;bits=16","data":"` + pcm + `"}}]},"finishReason":"STOP"}]}`
	for _, tc := range []struct {
		name, model, stream string
		quota               int
	}{
		{"首片音频仅展示，末片按文本结算", "test-audio-rate", first + fmt.Sprintf(last, ""), 105},
		{"末片仅总量，文本分支计入无明细的输出", "test-audio-rate", first + totalsOnly, 105},
		{"末片真实音频按原倍率结算", "test-audio-rate", first + fmt.Sprintf(last, actualAudio), 45},
		{"末片同时上报文本和音频", "test-audio-rate", first + fmt.Sprintf(last, actualInput), 125},
		{"缺量一秒音频按两倍结算", "test-audio-rate", audioOnly, 150},
		{"缺量一秒音频无倍率按文本结算", "test-default-rate", audioOnly, 125},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "text/event-stream")
				_, _ = io.WriteString(w, tc.stream+"\n\ndata: [DONE]\n\n")
			}))
			t.Cleanup(upstream.Close)
			body := `{"model":"` + tc.model + `","messages":[{"role":"user","content":"hello"}],"stream":true}`
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			common.SetContextKey(c, constant.ContextKeyOriginalModel, tc.model)
			common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeGemini)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, upstream.URL)
			common.SetContextKey(c, constant.ContextKeyChannelKey, "test")
			request, err := helper.GetAndValidateRequest(c, types.RelayFormatOpenAI)
			require.NoError(t, err)
			info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, request, nil)
			require.NoError(t, err)
			info.SetEstimatePromptTokens(100)
			info.UserSetting.QuotaWarningEnabled = new(bool)
			info.PriceData.ModelRatio = 1
			info.PriceData.GroupRatioInfo.GroupRatio = 1
			info.PriceData.CompletionRatio = 1
			settlement := &recordedSettlement{}
			info.Billing = settlement

			require.Nil(t, TextHelper(c, info))
			assert.Equal(t, []int{tc.quota}, settlement.settled)
		})
	}
}
