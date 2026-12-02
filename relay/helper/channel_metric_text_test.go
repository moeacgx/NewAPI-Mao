package helper

import (
	"strings"
	"testing"

	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelObservabilityScannerMeasuresOnlyRealText(t *testing.T) {
	for _, scenario := range []struct {
		name                                string
		mode                                int
		frames                              []string
		text, completed, interrupted, media bool
	}{
		{"兼容 Chat 源", relayconstant.RelayModeChatCompletions, []string{
			`{"choices":[{"index":0,"delta":{"role":"assistant"}}]}`,
			`{"choices":[{"index":0,"delta":{"content":"text"}}]}`,
			`{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}`, `[DONE]`,
		}, true, true, false, false},
		{"仅工具和使用量", relayconstant.RelayModeChatCompletions, []string{
			`{"choices":[{"delta":{"tool_calls":[{"id":"fixture"}]}}]}`, `{"usage":{"completion_tokens":8}}`, `[DONE]`,
		}, false, true, false, false},
		{"Responses 流", relayconstant.RelayModeResponses, []string{
			`{"type":"response.created"}`, `{"type":"response.output_text.delta","delta":"text"}`, `{"type":"response.completed"}`,
		}, true, true, false, false},
		{"Responses 不完整", relayconstant.RelayModeResponses, []string{
			`{"type":"response.output_text.delta","delta":"partial"}`, `{"type":"response.incomplete"}`, `[DONE]`,
		}, false, false, true, false},
		{"Responses 达到请求输出上限", relayconstant.RelayModeResponses, []string{
			`{"type":"response.output_text.delta","delta":"partial"}`, `{"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}`, `[DONE]`,
		}, false, false, false, false},
		{"Anthropic 文本块", relayconstant.RelayModeChatCompletions, []string{
			`{"type":"message_start"}`, `{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hidden"}}`,
			`{"type":"content_block_delta","delta":{"type":"text_delta","text":"text"}}`, `{"type":"message_stop"}`,
		}, true, true, false, false},
		{"Gemini 带终态候选", relayconstant.RelayModeGemini, []string{
			`{"candidates":[{"index":0,"content":{"parts":[{"thought":true,"text":"hidden"}]}}]}`,
			`{"candidates":[{"index":0,"content":{"parts":[{"text":"text"}]}}]}`,
			`{"candidates":[{"index":0,"finishReason":"STOP"}]}`, `{"usageMetadata":{"candidatesTokenCount":8}}`,
		}, true, true, false, false},
		{"缺少另一个候选终态", relayconstant.RelayModeGemini, []string{
			`{"candidates":[{"index":0,"content":{"parts":[{"text":"text"}]}},{"index":1,"content":{"parts":[{"text":"partial"}]}}]}`,
			`{"candidates":[{"index":0,"finishReason":"STOP"}]}`,
		}, true, false, true, false},
		{"混合媒体", relayconstant.RelayModeGemini, []string{
			`{"candidates":[{"index":0,"content":{"parts":[{"text":"text"},{"inlineData":{"mimeType":"image/png","data":"x"}}]},"finishReason":"STOP"}]}`,
		}, true, true, false, true},
		{"音频路径", relayconstant.RelayModeAudioSpeech, []string{`{"choices":[{"delta":{"content":"not a text endpoint"}}]}`, `[DONE]`}, false, true, false, false},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			stream := "data: " + strings.Join(scenario.frames, "\n\ndata: ") + "\n\n"
			ctx, response, info := setupStreamTest(t, strings.NewReader(stream))
			info.RelayMode = scenario.mode
			info.ChannelMetricTextEnabled = true
			StreamScannerHandler(ctx, response, info, func(string, *StreamResult) {})
			require.NotNil(t, info.StreamStatus)
			assert.Equal(t, scenario.text, !info.ChannelMetricFirstText.IsZero())
			assert.Equal(t, scenario.completed, !info.ChannelMetricStreamCompletedAt.IsZero())
			assert.Equal(t, scenario.interrupted, info.ChannelMetricStreamIncomplete)
			assert.Equal(t, scenario.media, info.ChannelMetricStreamMedia)
			if scenario.text && scenario.completed {
				assert.False(t, info.ChannelMetricStreamCompletedAt.Before(info.ChannelMetricFirstText))
			}
		})
	}
}
