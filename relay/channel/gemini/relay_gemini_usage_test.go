package gemini

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestGeminiChatHandlerCompletionTokensExcludeToolUsePromptTokens(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	info := &relaycommon.RelayInfo{
		RelayFormat:     types.RelayFormatGemini,
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}

	payload := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "ok"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount:        151,
			ToolUsePromptTokenCount: 18329,
			CandidatesTokenCount:    1089,
			ThoughtsTokenCount:      1120,
			TotalTokenCount:         20689,
		},
	}

	body, err := common.Marshal(payload)
	require.NoError(t, err)

	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	}

	usage, newAPIError := GeminiChatHandler(c, info, resp)
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 18480, usage.PromptTokens)
	require.Equal(t, 2209, usage.CompletionTokens)
	require.Equal(t, 20689, usage.TotalTokens)
	require.Equal(t, 1120, usage.CompletionTokenDetails.ReasoningTokens)
}

func TestGeminiChatHandlerStoresUpstreamResponseModelVersion(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	info := &relaycommon.RelayInfo{
		RelayFormat:     types.RelayFormatGemini,
		OriginModelName: "gemini-requested",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-mapped",
		},
	}
	body := []byte(`{"modelVersion":"gemini-provider-actual","candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]}}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":1,"totalTokenCount":2}}`)

	_, newAPIError := GeminiChatHandler(c, info, &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	})

	require.Nil(t, newAPIError)
	require.Equal(t, "gemini-provider-actual", info.UpstreamResponseModelName)
}

func TestGeminiStreamHandlerCompletionTokensExcludeToolUsePromptTokens(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	oldStreamingTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() {
		constant.StreamingTimeout = oldStreamingTimeout
	})

	info := &relaycommon.RelayInfo{
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}

	chunk := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "partial"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount:        151,
			ToolUsePromptTokenCount: 18329,
			CandidatesTokenCount:    1089,
			ThoughtsTokenCount:      1120,
			TotalTokenCount:         20689,
		},
	}

	chunkData, err := common.Marshal(chunk)
	require.NoError(t, err)

	streamBody := []byte("data: " + string(chunkData) + "\n" + "data: [DONE]\n")
	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(streamBody)),
	}

	usage, newAPIError := geminiStreamHandler(c, info, resp, func(_ string, _ *dto.GeminiChatResponse) bool {
		return true
	})
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 18480, usage.PromptTokens)
	require.Equal(t, 2209, usage.CompletionTokens)
	require.Equal(t, 20689, usage.TotalTokens)
	require.Equal(t, 1120, usage.CompletionTokenDetails.ReasoningTokens)
}

func TestGeminiStreamHandlerStoresUpstreamResponseModelVersion(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	oldStreamingTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() {
		constant.StreamingTimeout = oldStreamingTimeout
	})

	info := &relaycommon.RelayInfo{
		OriginModelName: "gemini-requested",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-mapped",
		},
	}
	streamBody := []byte("data: {\"modelVersion\":\"gemini-provider-actual\",\"candidates\":[{\"content\":{\"role\":\"model\",\"parts\":[{\"text\":\"ok\"}]}}],\"usageMetadata\":{\"promptTokenCount\":1,\"candidatesTokenCount\":1,\"totalTokenCount\":2}}\n" + "data: [DONE]\n")

	_, newAPIError := geminiStreamHandler(c, info, &http.Response{
		Body: io.NopCloser(bytes.NewReader(streamBody)),
	}, func(_ string, _ *dto.GeminiChatResponse) bool {
		return true
	})

	require.Nil(t, newAPIError)
	require.Equal(t, "gemini-provider-actual", info.UpstreamResponseModelName)
}

func TestGeminiTextGenerationHandlerPromptTokensIncludeToolUsePromptTokens(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-3-flash-preview:generateContent", nil)

	info := &relaycommon.RelayInfo{
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}

	payload := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "ok"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount:        151,
			ToolUsePromptTokenCount: 18329,
			CandidatesTokenCount:    1089,
			ThoughtsTokenCount:      1120,
			TotalTokenCount:         20689,
		},
	}

	body, err := common.Marshal(payload)
	require.NoError(t, err)

	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	}

	usage, newAPIError := GeminiTextGenerationHandler(c, info, resp)
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 18480, usage.PromptTokens)
	require.Equal(t, 2209, usage.CompletionTokens)
	require.Equal(t, 20689, usage.TotalTokens)
	require.Equal(t, 1120, usage.CompletionTokenDetails.ReasoningTokens)
}

func TestGeminiTextGenerationHandlerStoresUpstreamResponseModelVersion(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-mapped:generateContent", nil)
	info := &relaycommon.RelayInfo{
		OriginModelName: "gemini-requested",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-mapped",
		},
	}
	body := []byte(`{"modelVersion":"gemini-provider-actual","candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]}}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":1,"totalTokenCount":2}}`)

	_, newAPIError := GeminiTextGenerationHandler(c, info, &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	})

	require.Nil(t, newAPIError)
	require.Equal(t, "gemini-provider-actual", info.UpstreamResponseModelName)
}

func TestGeminiChatHandlerUsesEstimatedPromptTokensWhenUsagePromptMissing(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	info := &relaycommon.RelayInfo{
		RelayFormat:     types.RelayFormatGemini,
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}
	info.SetEstimatePromptTokens(20)

	payload := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "ok"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount:        0,
			ToolUsePromptTokenCount: 0,
			CandidatesTokenCount:    90,
			ThoughtsTokenCount:      10,
			TotalTokenCount:         110,
		},
	}

	body, err := common.Marshal(payload)
	require.NoError(t, err)

	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	}

	usage, newAPIError := GeminiChatHandler(c, info, resp)
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 20, usage.PromptTokens)
	require.Equal(t, 100, usage.CompletionTokens)
	require.Equal(t, 110, usage.TotalTokens)
}

func TestGeminiStreamHandlerUsesEstimatedPromptTokensWhenUsagePromptMissing(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	oldStreamingTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() {
		constant.StreamingTimeout = oldStreamingTimeout
	})

	info := &relaycommon.RelayInfo{
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}
	info.SetEstimatePromptTokens(20)

	chunk := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "partial"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount:        0,
			ToolUsePromptTokenCount: 0,
			CandidatesTokenCount:    90,
			ThoughtsTokenCount:      10,
			TotalTokenCount:         110,
		},
	}

	chunkData, err := common.Marshal(chunk)
	require.NoError(t, err)

	streamBody := []byte("data: " + string(chunkData) + "\n" + "data: [DONE]\n")
	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(streamBody)),
	}

	usage, newAPIError := geminiStreamHandler(c, info, resp, func(_ string, _ *dto.GeminiChatResponse) bool {
		return true
	})
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 20, usage.PromptTokens)
	require.Equal(t, 100, usage.CompletionTokens)
	require.Equal(t, 110, usage.TotalTokens)
}

func TestGeminiTextGenerationHandlerUsesEstimatedPromptTokensWhenUsagePromptMissing(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-3-flash-preview:generateContent", nil)

	info := &relaycommon.RelayInfo{
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}
	info.SetEstimatePromptTokens(20)

	payload := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "ok"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount:        0,
			ToolUsePromptTokenCount: 0,
			CandidatesTokenCount:    90,
			ThoughtsTokenCount:      10,
			TotalTokenCount:         110,
		},
	}

	body, err := common.Marshal(payload)
	require.NoError(t, err)

	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	}

	usage, newAPIError := GeminiTextGenerationHandler(c, info, resp)
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 20, usage.PromptTokens)
	require.Equal(t, 100, usage.CompletionTokens)
	require.Equal(t, 110, usage.TotalTokens)
}

func TestGeminiChatHandlerMissingUsageMetadataBuildsEstimatedBillingUsage(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	info := &relaycommon.RelayInfo{
		RelayFormat:     types.RelayFormatGemini,
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}
	info.SetEstimatePromptTokens(20)

	body := []byte(`{"candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]}}]}`)
	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	}

	usage, newAPIError := GeminiChatHandler(c, info, resp)
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 20, usage.PromptTokens)
	require.NotNil(t, usage.BillingUsage)
	require.True(t, usage.BillingUsage.Estimated)
	require.Equal(t, dto.BillingUsageSourceGeminiChat, usage.BillingUsage.Source)
	require.Equal(t, dto.BillingUsageSemanticGemini, usage.BillingUsage.Semantic)
	require.NotNil(t, usage.BillingUsage.GeminiUsageMetadata)
	require.Equal(t, usage.PromptTokens, usage.BillingUsage.GeminiUsageMetadata.PromptTokenCount)
	require.Equal(t, usage.CompletionTokens, usage.BillingUsage.GeminiUsageMetadata.CandidatesTokenCount)
	require.True(t, common.GetContextKeyBool(c, constant.ContextKeyLocalCountTokens))
}

func TestGeminiStreamHandlerPromptOnlyUsageMetadataEstimatesCompletionTokens(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	oldStreamingTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() {
		constant.StreamingTimeout = oldStreamingTimeout
	})

	info := &relaycommon.RelayInfo{
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}
	info.SetEstimatePromptTokens(20)

	// Simulates a client aborting the stream before the final chunk: text was
	// streamed but the last observed usageMetadata only carries prompt tokens.
	chunk := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "partial streamed answer before disconnect"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount: 151,
			TotalTokenCount:  151,
		},
	}

	chunkData, err := common.Marshal(chunk)
	require.NoError(t, err)

	streamBody := []byte("data: " + string(chunkData) + "\n" + "data: [DONE]\n")
	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(streamBody)),
	}

	usage, newAPIError := geminiStreamHandler(c, info, resp, func(_ string, _ *dto.GeminiChatResponse) bool {
		return true
	})
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 151, usage.PromptTokens)
	require.Greater(t, usage.CompletionTokens, 0)
	require.Equal(t, usage.PromptTokens+usage.CompletionTokens, usage.TotalTokens)
	require.NotNil(t, usage.BillingUsage)
	require.True(t, usage.BillingUsage.Estimated)
	require.NotNil(t, usage.BillingUsage.GeminiUsageMetadata)
	require.Equal(t, usage.CompletionTokens, usage.BillingUsage.GeminiUsageMetadata.CandidatesTokenCount)
}

func TestGeminiStreamMergesPromptUsageSnapshotsAndCachePresence(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })
	tests := []struct {
		name          string
		firstOutput   int
		firstRead     string
		finalRead     string
		wantOutput    int
		wantRead      int
		wantReadKnown bool
	}{
		{name: "missing throughout", firstOutput: 5, wantOutput: 5},
		{name: "final positive read and zero output", firstOutput: 5, finalRead: `,"cachedContentTokenCount":60`, wantOutput: 5, wantRead: 60, wantReadKnown: true},
		{name: "final explicit zero read and zero output", firstOutput: 5, finalRead: `,"cachedContentTokenCount":0`, wantOutput: 5, wantRead: 0, wantReadKnown: true},
		{name: "missing final read keeps first positive read", firstOutput: 5, firstRead: `,"cachedContentTokenCount":60`, wantOutput: 5, wantRead: 60, wantReadKnown: true},
		{name: "both output counts zero keep cache read", firstRead: `,"cachedContentTokenCount":60`, wantRead: 60, wantReadKnown: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			gin.SetMode(gin.TestMode)
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{OriginModelName: "gemini-3-flash-preview", ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "gemini-3-flash-preview"}}
			first := fmt.Sprintf(`{"candidates":[{"content":{"role":"model","parts":[{"text":"first response text"}]}}],"usageMetadata":{"promptTokenCount":100,"toolUsePromptTokenCount":20,"candidatesTokenCount":%d,"totalTokenCount":%d,"promptTokensDetails":[{"modality":"IMAGE","tokenCount":20}]%s}}`, test.firstOutput, 120+test.firstOutput, test.firstRead)
			final := fmt.Sprintf(`{"candidates":[{"content":{"role":"model","parts":[{"text":"final response text"}]}}],"usageMetadata":{"promptTokenCount":100,"toolUsePromptTokenCount":20,"candidatesTokenCount":0,"totalTokenCount":120%s}}`, test.finalRead)
			body := []byte("data: " + first + "\n" + "data: " + final + "\n" + "data: [DONE]\n")
			usage, responseErr := geminiStreamHandler(c, info, &http.Response{Body: io.NopCloser(bytes.NewReader(body))}, func(string, *dto.GeminiChatResponse) bool { return true })
			require.Nil(t, responseErr)
			require.NotNil(t, usage)
			require.Equal(t, 120, usage.PromptTokens)
			require.NotNil(t, usage.BillingUsage)
			metadata := usage.BillingUsage.GeminiUsageMetadata
			require.NotNil(t, metadata)
			// 末片只有提示量，主分支按完整正文估算输出，结算快照只含汇总输入和估算输出。
			require.True(t, usage.BillingUsage.Estimated)
			require.Greater(t, usage.CompletionTokens, 0)
			assert.Equal(t, service.EstimateTokenByModel(info.UpstreamModelName, "first response textfinal response text"), usage.CompletionTokens)
			assert.Empty(t, metadata.PromptTokensDetails)
			assert.Zero(t, usage.PromptTokensDetails.ImageTokens)
			assert.Equal(t, 120, metadata.PromptTokenCount)
			assert.Zero(t, metadata.ToolUsePromptTokenCount)
			assert.Equal(t, usage.CompletionTokens, metadata.CandidatesTokenCount)
			assert.Zero(t, metadata.CachedContentTokenCount)
			assert.False(t, metadata.HasCachedContentTokenCount)
			assert.Equal(t, test.finalRead != "", usage.PromptTokensDetails.HasCachedTokens)
			if test.finalRead != "" {
				assert.Equal(t, test.wantRead, usage.PromptTokensDetails.CachedTokens)
			}

			observed := info.ChannelMetricGemini
			assert.Equal(t, 100, observed.PromptTokens)
			assert.Equal(t, 20, observed.ToolTokens)
			assert.Equal(t, test.wantOutput, observed.CandidateTokens)
			assert.Equal(t, test.wantReadKnown, observed.CacheReadKnown)
			assert.Equal(t, test.wantRead, observed.CacheRead)
		})
	}
}

func TestGeminiStreamModalityDetailsOnlyReachClient(t *testing.T) {
	const stream = `data: {"candidates":[{"content":{"parts":[{"text":"hello"}]}}],"usageMetadata":{"promptTokensDetails":[{"modality":"AUDIO","tokenCount":20}],"toolUsePromptTokensDetails":[{"modality":"IMAGE","tokenCount":12}],"candidatesTokensDetails":[{"modality":"AUDIO","tokenCount":3}]}}

data: {"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":100,"candidatesTokenCount":5,"totalTokenCount":105,"candidatesTokensDetails":[{"modality":"TEXT","tokenCount":5}]}}

data: [DONE]

`
	for _, tc := range []struct {
		path         string
		format       types.RelayFormat
		usagePath    string
		inputDetails string
	}{
		{"/v1/chat/completions", types.RelayFormatOpenAI, "usage", "prompt_tokens_details"},
		{"/v1/responses", types.RelayFormatOpenAIResponses, "response.usage", "input_tokens_details"},
		{"/v1/messages", types.RelayFormatClaude, "usage.billing_usage.openai_usage", "prompt_tokens_details"},
	} {
		t.Run(string(tc.format), func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, tc.path, nil)
			info := &relaycommon.RelayInfo{
				IsStream:           true,
				RelayFormat:        tc.format,
				RelayMode:          relayconstant.Path2RelayMode(tc.path),
				RequestURLPath:     tc.path,
				ShouldIncludeUsage: true,
				ChannelMeta:        &relaycommon.ChannelMeta{UpstreamModelName: "gemini-test"},
			}
			if tc.format == types.RelayFormatClaude {
				info.EnsureClaudeConvertInfo()
			}
			result, err := (&Adaptor{}).DoResponse(c, &http.Response{Body: io.NopCloser(strings.NewReader(stream))}, info)
			require.Nil(t, err)
			usage := result.(*dto.Usage)
			assert.Equal(t, 100, usage.PromptTokensDetails.TextTokens)
			assert.Zero(t, usage.PromptTokensDetails.AudioTokens)
			assert.Zero(t, usage.PromptTokensDetails.ImageTokens)
			assert.Zero(t, usage.CompletionTokenDetails.AudioTokens)
			assert.Equal(t, 5, usage.CompletionTokenDetails.TextTokens)
			require.NotNil(t, usage.BillingUsage)
			metadata := usage.BillingUsage.GeminiUsageMetadata
			require.NotNil(t, metadata)
			assert.Empty(t, metadata.PromptTokensDetails)
			assert.Empty(t, metadata.ToolUsePromptTokensDetails)
			assert.Equal(t, []dto.GeminiPromptTokensDetails{{Modality: "TEXT", TokenCount: 5}}, metadata.CandidatesTokensDetails)

			var clientUsage gjson.Result
			for line := range strings.SplitSeq(recorder.Body.String(), "\n") {
				if u := gjson.Get(strings.TrimPrefix(line, "data: "), tc.usagePath); u.IsObject() {
					clientUsage = u
				}
			}
			require.True(t, clientUsage.Exists())
			assert.EqualValues(t, 20, clientUsage.Get(tc.inputDetails+".audio_tokens").Int())
			assert.EqualValues(t, 12, clientUsage.Get(tc.inputDetails+".image_tokens").Int())
			assert.EqualValues(t, 3, clientUsage.Get("completion_tokens_details.audio_tokens").Int())
			if tc.format == types.RelayFormatClaude {
				// Claude 转换状态保留客户端用量，后续修改不能污染结算明细。
				client := info.ClaudeConvertInfo.Usage
				require.NotNil(t, client)
				client.PromptTokensDetails.AudioTokens = 99
				client.BillingUsage.GeminiUsageMetadata.CandidatesTokensDetails[0].TokenCount = 99
				assert.Zero(t, usage.PromptTokensDetails.AudioTokens)
				assert.Equal(t, 5, metadata.CandidatesTokensDetails[0].TokenCount)
			}
		})
	}
}

func TestChatToGeminiStandaloneUsageStreamCacheJSON(t *testing.T) {
	for _, tc := range []struct {
		name, details, want string
	}{
		{"未上报", ``, ""},
		{"明确为零", `,"prompt_tokens_details":{"cached_tokens":0}`, "0"},
		{"正数", `,"prompt_tokens_details":{"cached_tokens":60}`, "60"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-test:streamGenerateContent", nil)
			info := &relaycommon.RelayInfo{IsStream: true, RelayFormat: types.RelayFormatGemini, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "test"}}
			body := `data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":5,"total_tokens":105` + tc.details + "}}\n\ndata: [DONE]\n\n"
			_, err := openai.OaiStreamHandler(c, info, &http.Response{Body: io.NopCloser(strings.NewReader(body))})
			require.Nil(t, err)
			data := strings.TrimPrefix(strings.TrimSpace(recorder.Body.String()), "data: ")
			require.True(t, gjson.Valid(data), data)
			metadata := gjson.Get(data, "usageMetadata")
			assert.EqualValues(t, 100, metadata.Get("promptTokenCount").Int())
			assert.Equal(t, tc.want, metadata.Get("cachedContentTokenCount").Raw)
		})
	}
}

func TestGeminiStreamBillingUsesLastBillableFrame(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })
	const nested = `"billing_usage":{"source":"oai_chat","semantic":"openai","openai_usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6}}`
	for _, tc := range []struct {
		name      string
		metadata  string
		estimated bool
		image     bool
	}{
		{name: "只有嵌套用量时沿用估算", metadata: nested, estimated: true},
		{name: "有效外层用量保留兼容快照", metadata: `"promptTokenCount":100,"candidatesTokenCount":5,` + nested},
		{name: "空尾片保留真实图片明细和缓存", metadata: `"promptTokenCount":100,"toolUsePromptTokenCount":20,"candidatesTokenCount":5,"totalTokenCount":125,"cachedContentTokenCount":60,"promptTokensDetails":[{"modality":"IMAGE","tokenCount":20}]`, image: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{IsStream: true, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "gemini-3-flash-preview"}}
			info.SetEstimatePromptTokens(17)
			first := `{"candidates":[{"content":{"role":"model","parts":[{"text":"answer"}]}}],"usageMetadata":{` + tc.metadata + `}}`
			body := "data: " + first + "\n" + `data: {"usageMetadata":{"cachedContentTokenCount":0}}` + "\ndata: [DONE]\n"
			usage, err := geminiStreamHandler(c, info, &http.Response{Body: io.NopCloser(bytes.NewBufferString(body))}, func(string, *dto.GeminiChatResponse) bool { return true })
			require.Nil(t, err)
			require.NotNil(t, usage)
			require.NotNil(t, usage.BillingUsage)
			assert.Equal(t, tc.estimated, usage.BillingUsage.Estimated)
			assert.Equal(t, tc.estimated, common.GetContextKeyBool(c, constant.ContextKeyLocalCountTokens))
			assert.True(t, info.ChannelMetricGemini.CacheReadKnown)
			assert.Zero(t, info.ChannelMetricGemini.CacheRead)
			switch {
			case tc.estimated:
				require.NotNil(t, usage.BillingUsage.GeminiUsageMetadata)
				assert.Equal(t, 17, usage.PromptTokens)
				assert.Equal(t, service.EstimateTokenByModel(info.UpstreamModelName, "answer"), usage.CompletionTokens)
				assert.Equal(t, usage.CompletionTokens, usage.BillingUsage.GeminiUsageMetadata.CandidatesTokenCount)
			case tc.image:
				raw := usage.BillingUsage.GeminiUsageMetadata
				require.NotNil(t, raw)
				assert.Equal(t, 120, usage.PromptTokens)
				assert.Equal(t, 5, usage.CompletionTokens)
				assert.Equal(t, 20, usage.PromptTokensDetails.ImageTokens)
				assert.Equal(t, 60, usage.PromptTokensDetails.CachedTokens)
				assert.Equal(t, []dto.GeminiPromptTokensDetails{{Modality: "IMAGE", TokenCount: 20}}, raw.PromptTokensDetails)
				assert.Equal(t, 60, raw.CachedContentTokenCount)
			default:
				require.NotNil(t, usage.BillingUsage.OpenAIUsage)
				assert.Equal(t, 100, usage.PromptTokens)
				assert.Equal(t, 5, usage.CompletionTokens)
				assert.Equal(t, 4, usage.BillingUsage.OpenAIUsage.PromptTokens)
				assert.Equal(t, 2, usage.BillingUsage.OpenAIUsage.CompletionTokens)
			}
		})
	}
}

func TestGeminiChatHandlerPromptOnlyUsageMetadataEstimatesCompletionTokens(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	info := &relaycommon.RelayInfo{
		RelayFormat:     types.RelayFormatGemini,
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}

	payload := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "answer text without candidate token count"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount: 151,
			TotalTokenCount:  151,
		},
	}

	body, err := common.Marshal(payload)
	require.NoError(t, err)

	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	}

	usage, newAPIError := GeminiChatHandler(c, info, resp)
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 151, usage.PromptTokens)
	require.Greater(t, usage.CompletionTokens, 0)
	require.Equal(t, usage.PromptTokens+usage.CompletionTokens, usage.TotalTokens)
	require.NotNil(t, usage.BillingUsage)
	require.True(t, usage.BillingUsage.Estimated)
}

func TestGeminiStreamHandlerEmptyUsageMetadataBuildsEstimatedBillingUsage(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	oldStreamingTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() {
		constant.StreamingTimeout = oldStreamingTimeout
	})

	info := &relaycommon.RelayInfo{
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}
	info.SetEstimatePromptTokens(20)

	streamBody := []byte("data: {\"candidates\":[{\"content\":{\"role\":\"model\",\"parts\":[{\"text\":\"partial\"}]}}],\"usageMetadata\":{}}\n" + "data: [DONE]\n")
	resp := &http.Response{
		Body: io.NopCloser(bytes.NewReader(streamBody)),
	}

	usage, newAPIError := geminiStreamHandler(c, info, resp, func(_ string, _ *dto.GeminiChatResponse) bool {
		return true
	})
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 20, usage.PromptTokens)
	require.NotNil(t, usage.BillingUsage)
	require.True(t, usage.BillingUsage.Estimated)
	require.Equal(t, dto.BillingUsageSourceGeminiChat, usage.BillingUsage.Source)
	require.NotNil(t, usage.BillingUsage.GeminiUsageMetadata)
	require.Equal(t, usage.PromptTokens, usage.BillingUsage.GeminiUsageMetadata.PromptTokenCount)
	require.Equal(t, usage.CompletionTokens, usage.BillingUsage.GeminiUsageMetadata.CandidatesTokenCount)
	require.True(t, common.GetContextKeyBool(c, constant.ContextKeyLocalCountTokens))
}

func TestGeminiImageFallbackDiffersBetweenNativeAndConvertedStreams(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })
	for _, tc := range []struct {
		name        string
		relayFormat types.RelayFormat
		wantOutput  int
	}{
		{name: "native image fallback", relayFormat: types.RelayFormatGemini, wantOutput: 1400},
		{name: "converted stream image", relayFormat: types.RelayFormatOpenAI, wantOutput: 1400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{RelayFormat: tc.relayFormat, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "gemini-3-flash-preview"}}
			body := `data: {"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"aW1hZ2U="}}]}}]}` + "\n" + "data: [DONE]\n"
			usage, err := geminiStreamHandler(c, info, &http.Response{Body: io.NopCloser(bytes.NewBufferString(body))}, func(string, *dto.GeminiChatResponse) bool { return true })
			require.Nil(t, err)
			require.NotNil(t, usage)
			assert.Equal(t, tc.wantOutput, usage.CompletionTokens)
		})
	}
}

func TestGeminiStreamHandlerPromptBlockReturnsUpstreamError(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	info := &relaycommon.RelayInfo{
		RelayFormat:     types.RelayFormatOpenAI,
		OriginModelName: "gemini-3-flash-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3-flash-preview",
		},
	}
	resp := &http.Response{
		Body: io.NopCloser(bytes.NewBufferString("data: {\"promptFeedback\":{\"blockReason\":\"SAFETY\"}}\n")),
	}

	callbackCalled := false
	usage, newAPIError := geminiStreamHandler(c, info, resp, func(_ string, _ *dto.GeminiChatResponse) bool {
		callbackCalled = true
		return true
	})

	require.NotNil(t, usage)
	require.NotNil(t, newAPIError)
	require.Equal(t, types.ErrorCodePromptBlocked, newAPIError.GetErrorCode())
	require.Equal(t, http.StatusBadRequest, newAPIError.StatusCode)
	require.False(t, callbackCalled)
	require.Empty(t, recorder.Body.String())
}

func TestGeminiChatHandlerPromptOnlyUsageMetadataBillsInlineImageOutput(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	info := &relaycommon.RelayInfo{
		RelayFormat:     types.RelayFormatGemini,
		OriginModelName: "gemini-3.1-flash-image-preview",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-3.1-flash-image-preview",
		},
	}

	payload := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{{
			Content: dto.GeminiChatContent{
				Role: "model",
				Parts: []dto.GeminiPart{{
					InlineData: &dto.GeminiInlineData{MimeType: "image/png", Data: "aW1hZ2U="},
				}},
			},
		}},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount: 25,
			TotalTokenCount:  25,
		},
	}
	body, err := common.Marshal(payload)
	require.NoError(t, err)

	usage, newAPIError := GeminiChatHandler(c, info, &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	})

	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	require.Equal(t, 25, usage.PromptTokens)
	require.Equal(t, 1400, usage.CompletionTokens)
	require.Equal(t, 1425, usage.TotalTokens)
	require.NotNil(t, usage.BillingUsage)
	require.True(t, usage.BillingUsage.Estimated)
	require.NotNil(t, usage.BillingUsage.GeminiUsageMetadata)
	require.Equal(t, 1400, usage.BillingUsage.GeminiUsageMetadata.CandidatesTokenCount)
}
