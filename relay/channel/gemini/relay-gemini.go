package gemini

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
	goldmarkutil "github.com/yuin/goldmark/util"
)

func buildUsageFromGeminiMetadata(metadata *dto.GeminiUsageMetadata, fallbackPromptTokens int) dto.Usage {
	usage := relayconvert.UsageFromGeminiMetadata(metadata, fallbackPromptTokens)
	if usage == nil {
		return dto.Usage{}
	}
	return *usage
}

func attachEstimatedGeminiBillingUsage(usage *dto.Usage) *dto.Usage {
	if usage != nil && usage.BillingUsage == nil {
		usage.BillingUsage = dto.NewEstimatedGeminiChatBillingUsage(usage)
	}
	return usage
}

func patchGeminiZeroCompletionUsage(c *gin.Context, info *relaycommon.RelayInfo, usage *dto.Usage, responseText string, inlineOutput geminiInlineOutput, stream bool) {
	if usage == nil || usage.CompletionTokens > 0 {
		return
	}
	inlineTokens, _ := inlineOutput.estimate()
	if responseText == "" && inlineTokens == 0 {
		return
	}
	if !stream && usage.BillingUsage != nil {
		metadata := usage.BillingUsage.GeminiUsageMetadata
		if metadata == nil || metadata.CandidatesTokenCount > 0 || metadata.ThoughtsTokenCount > 0 {
			return
		}
	}
	estimated := service.ResponseText2Usage(c, responseText, info.UpstreamModelName, usage.PromptTokens)
	usage.CompletionTokens = estimated.CompletionTokens
	usedInline := false
	if usage.CompletionTokenDetails.AudioTokens > 0 {
		usage.CompletionTokens = usage.CompletionTokenDetails.AudioTokens
	} else {
		usedInline = inlineOutput.fillZeroCompletion(usage)
	}
	usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
	// 流式结算沿用原有估算快照。非流式在上游快照的副本中补齐输出。
	if stream || usage.BillingUsage == nil {
		usage.BillingUsage = dto.NewEstimatedGeminiChatBillingUsage(usage)
		return
	}
	snapshot := dto.CloneBillingUsage(usage.BillingUsage)
	snapshot.Estimated = true
	snapshot.GeminiUsageMetadata.CandidatesTokenCount = usage.CompletionTokens
	snapshot.GeminiUsageMetadata.TotalTokenCount = usage.TotalTokens
	if usedInline && snapshot.GeminiUsageMetadata != nil {
		metadata := snapshot.GeminiUsageMetadata
		metadata.CandidatesTokensDetails = slices.DeleteFunc(metadata.CandidatesTokensDetails, func(detail dto.GeminiPromptTokensDetails) bool {
			return strings.EqualFold(strings.TrimSpace(detail.Modality), "AUDIO")
		})
		if audioTokens := usage.CompletionTokenDetails.AudioTokens; audioTokens > 0 {
			metadata.CandidatesTokensDetails = append(metadata.CandidatesTokensDetails, dto.GeminiPromptTokensDetails{Modality: "AUDIO", TokenCount: audioTokens})
		}
	}
	usage.BillingUsage = snapshot
}

func geminiResponseUsageText(response *dto.GeminiChatResponse) string {
	if response == nil {
		return ""
	}
	var text strings.Builder
	for _, candidate := range response.Candidates {
		for _, part := range candidate.Content.Parts {
			if part.Text != "" {
				text.WriteString(part.Text)
			}
		}
	}
	return text.String()
}

func markGeminiGoogleSearchCall(c *gin.Context, response *dto.GeminiChatResponse) {
	if c == nil || response == nil {
		return
	}
	for _, candidate := range response.Candidates {
		if candidate.GroundingMetadata != nil && len(candidate.GroundingMetadata.WebSearchQueries) > 0 {
			c.Set("gemini_google_search_call", true)
			return
		}
	}
}

func buildUsageFromGeminiResponse(c *gin.Context, info *relaycommon.RelayInfo, response *dto.GeminiChatResponse) dto.Usage {
	metadata := response.GetUsageMetadata()
	if dto.HasGeminiUsageMetadataTokens(metadata) {
		usage := buildUsageFromGeminiMetadata(metadata, info.GetEstimatePromptTokens())
		var inlineOutput geminiInlineOutput
		if usage.CompletionTokens == 0 {
			inlineOutput.observe(response)
		}
		patchGeminiZeroCompletionUsage(c, info, &usage, geminiResponseUsageText(response), inlineOutput, false)
		return usage
	}
	var inlineOutput geminiInlineOutput
	inlineOutput.observe(response)
	usage := service.ResponseText2Usage(c, geminiResponseUsageText(response), info.UpstreamModelName, info.GetEstimatePromptTokens())
	usage.PromptTokensDetails.TextTokens = usage.PromptTokens
	inlineOutput.fillAudioZeroCompletion(usage)
	usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
	attachEstimatedGeminiBillingUsage(usage)
	return *usage
}

const (
	geminiInlineImageCompletionTokens = 1400
	geminiAudioTokensPerSecond        = 25
)

type geminiInlineOutput struct {
	images int
	audio  time.Duration
}

func (o *geminiInlineOutput) observe(response *dto.GeminiChatResponse) {
	if response == nil {
		return
	}
	for _, candidate := range response.Candidates {
		for _, part := range candidate.Content.Parts {
			if part.InlineData == nil {
				continue
			}
			mediaType, params, err := mime.ParseMediaType(part.InlineData.MimeType)
			if err != nil {
				continue
			}
			if strings.HasPrefix(mediaType, "image/") {
				if strings.TrimSpace(part.InlineData.Data) != "" {
					o.images++
				}
				continue
			}
			o.audio += geminiPCMDuration(mediaType, params, part.InlineData.Data)
		}
	}
}

func (o geminiInlineOutput) audioTokens() int {
	if o.audio <= 0 {
		return 0
	}
	return common.QuotaFromFloat(math.Ceil(float64(o.audio) / float64(time.Second) * geminiAudioTokensPerSecond))
}

func (o geminiInlineOutput) estimate() (int, int) {
	audioTokens := o.audioTokens()
	completionTokens := common.QuotaFromFloat(float64(o.images*geminiInlineImageCompletionTokens + audioTokens))
	return completionTokens, min(audioTokens, completionTokens)
}

func (o geminiInlineOutput) fillZeroCompletion(usage *dto.Usage) bool {
	completionTokens, audioTokens := o.estimate()
	if usage == nil || usage.CompletionTokens != 0 || completionTokens == 0 {
		return false
	}
	usage.CompletionTokens = completionTokens
	usage.CompletionTokenDetails.AudioTokens = audioTokens
	return true
}

func (o geminiInlineOutput) fillAudioZeroCompletion(usage *dto.Usage) bool {
	if usage == nil || usage.CompletionTokens != 0 {
		return false
	}
	audioTokens := o.audioTokens()
	if audioTokens == 0 {
		return false
	}
	usage.CompletionTokens = audioTokens
	usage.CompletionTokenDetails.AudioTokens = audioTokens
	return true
}

func geminiPCMDuration(mediaType string, params map[string]string, data string) time.Duration {
	if mediaType != "audio/l16" && mediaType != "audio/pcm" {
		return 0
	}
	if bits, ok := params["bits"]; ok && bits != "16" {
		return 0
	}
	if mediaType == "audio/pcm" && params["bits"] != "16" {
		return 0
	}
	rate, err := strconv.Atoi(params["rate"])
	if err != nil || rate < 8000 || rate > 192000 {
		return 0
	}
	channels := 1
	if value, ok := params["channels"]; ok {
		channels, err = strconv.Atoi(value)
		if err != nil || channels < 1 || channels > 8 {
			return 0
		}
	}
	decoded, err := base64.StdEncoding.DecodeString(data)
	if err != nil || len(decoded) == 0 || len(decoded)%(channels*2) != 0 {
		return 0
	}
	return time.Duration(len(decoded)) * time.Second / time.Duration(rate*channels*2)
}

func responseGeminiChat2OpenAI(c *gin.Context, response *dto.GeminiChatResponse) *dto.OpenAITextResponse {
	return relayconvert.ResponseGeminiChat2OpenAI(helper.GetResponseID(c), common.GetTimestamp(), response)
}

func streamResponseGeminiChat2OpenAI(geminiResponse *dto.GeminiChatResponse) (*dto.ChatCompletionsStreamResponse, bool) {
	return relayconvert.StreamResponseGeminiChat2OpenAI(geminiResponse)
}

func handleStream(c *gin.Context, info *relaycommon.RelayInfo, resp *dto.ChatCompletionsStreamResponse) error {
	streamData, err := common.Marshal(resp)
	if err != nil {
		return fmt.Errorf("failed to marshal stream response: %w", err)
	}
	err = openai.HandleStreamFormat(c, info, string(streamData), info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent)
	if err != nil {
		return fmt.Errorf("failed to handle stream format: %w", err)
	}
	return nil
}

func handleFinalStream(c *gin.Context, info *relaycommon.RelayInfo, resp *dto.ChatCompletionsStreamResponse) error {
	streamData, err := common.Marshal(resp)
	if err != nil {
		return fmt.Errorf("failed to marshal stream response: %w", err)
	}
	openai.HandleFinalResponse(c, info, string(streamData), resp.Id, resp.Created, resp.Model, resp.GetSystemFingerprint(), resp.Usage, false)
	return nil
}

// 转换流按模态补齐展示明细。原生流直接透传，不需要收集。
type geminiStreamDetails struct {
	merged *dto.GeminiUsageMetadata
}

func (d *geminiStreamDetails) observe(metadata *dto.GeminiUsageMetadata) {
	if metadata == nil || len(metadata.PromptTokensDetails)+len(metadata.ToolUsePromptTokensDetails)+len(metadata.CandidatesTokensDetails) == 0 {
		return
	}
	d.merged = dto.MergeGeminiUsageMetadataNonZero(d.merged, &dto.GeminiUsageMetadata{
		PromptTokensDetails:        metadata.PromptTokensDetails,
		ToolUsePromptTokensDetails: metadata.ToolUsePromptTokensDetails,
		CandidatesTokensDetails:    metadata.CandidatesTokensDetails,
	})
}

func (d *geminiStreamDetails) clientUsage(settlement *dto.Usage) *dto.Usage {
	client := *settlement
	client.BillingUsage = dto.CloneBillingUsage(settlement.BillingUsage)
	if d.merged == nil {
		return &client
	}
	details := buildUsageFromGeminiMetadata(d.merged, settlement.PromptTokens)
	client.PromptTokensDetails.TextTokens = details.PromptTokensDetails.TextTokens
	client.PromptTokensDetails.ImageTokens = details.PromptTokensDetails.ImageTokens
	client.PromptTokensDetails.AudioTokens = details.PromptTokensDetails.AudioTokens
	client.CompletionTokenDetails.TextTokens = details.CompletionTokenDetails.TextTokens
	client.CompletionTokenDetails.ImageTokens = details.CompletionTokenDetails.ImageTokens
	if details.CompletionTokenDetails.AudioTokens > 0 {
		client.CompletionTokenDetails.AudioTokens = details.CompletionTokenDetails.AudioTokens
	}
	return &client
}

func geminiStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response, callback func(data string, geminiResponse *dto.GeminiChatResponse) bool) (*dto.Usage, *types.NewAPIError) {
	var usage = &dto.Usage{}
	var inlineOutput geminiInlineOutput
	var hasBillableUsageMetadata bool
	var observed relaycommon.GeminiStreamMetrics
	var streamErr *types.NewAPIError
	responseText := strings.Builder{}

	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {
		var geminiResponse dto.GeminiChatResponse
		if err := common.UnmarshalJsonStr(data, &geminiResponse); err != nil {
			sr.Stop(fmt.Errorf("unmarshal: %w", err))
			return
		}
		info.SetUpstreamResponseModelName(geminiResponse.ModelVersion)

		if info.RelayFormat != types.RelayFormatGemini && len(geminiResponse.Candidates) == 0 && geminiResponse.PromptFeedback != nil && geminiResponse.PromptFeedback.BlockReason != nil {
			common.SetContextKey(c, constant.ContextKeyAdminRejectReason, fmt.Sprintf("gemini_block_reason=%s", *geminiResponse.PromptFeedback.BlockReason))
			streamErr = types.NewOpenAIError(
				errors.New("request blocked by Gemini API: "+*geminiResponse.PromptFeedback.BlockReason),
				types.ErrorCodePromptBlocked,
				http.StatusBadRequest,
			)
			service.ResetStatusCode(streamErr, c.GetString("status_code_mapping"))
			sr.Stop(streamErr)
			return
		}

		markGeminiGoogleSearchCall(c, &geminiResponse)

		inlineOutput.observe(&geminiResponse)
		// 统计文本输出
		for _, candidate := range geminiResponse.Candidates {
			for _, part := range candidate.Content.Parts {
				if part.Text != "" {
					responseText.WriteString(part.Text)
				}
			}
		}

		metadata := geminiResponse.GetUsageMetadata()
		if metadata != nil {
			// 上游重复上报累计值。只有显式出现的读取字段能更新观测值，包括单独上报的零。
			observed.PromptTokens = max(observed.PromptTokens, metadata.PromptTokenCount)
			observed.ToolTokens = max(observed.ToolTokens, metadata.ToolUsePromptTokenCount)
			observed.CandidateTokens = max(observed.CandidateTokens, metadata.CandidatesTokenCount)
			observed.ThoughtTokens = max(observed.ThoughtTokens, metadata.ThoughtsTokenCount)
			if metadata.HasCachedContentTokenCount {
				observed.CacheRead = metadata.CachedContentTokenCount
				observed.CacheReadKnown = true
			}
		}
		// Chat 根据外层音频明细选择扣费入口，内外层必须来自同一有效分片。
		if dto.HasGeminiUsageMetadataTokens(metadata) {
			*usage = buildUsageFromGeminiMetadata(metadata, info.GetEstimatePromptTokens())
			hasBillableUsageMetadata = true
		}

		if !callback(data, &geminiResponse) {
			sr.Stop(fmt.Errorf("gemini callback stopped"))
		}
	})
	if streamErr != nil {
		return usage, streamErr
	}

	if !hasBillableUsageMetadata {
		if info.ReceivedResponseCount > 0 {
			usage = service.ResponseText2Usage(c, responseText.String(), info.UpstreamModelName, info.GetEstimatePromptTokens())
			usage.PromptTokensDetails.TextTokens = usage.PromptTokens
		} else {
			usage = &dto.Usage{}
		}
		if inlineOutput.fillAudioZeroCompletion(usage) {
			usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
			common.SetContextKey(c, constant.ContextKeyLocalCountTokens, true)
		}
		if inlineOutput.images > 0 && usage.CompletionTokens == 0 {
			usage.CompletionTokens = inlineOutput.images * geminiInlineImageCompletionTokens
			usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
			common.SetContextKey(c, constant.ContextKeyLocalCountTokens, true)
		}
		attachEstimatedGeminiBillingUsage(usage)
	} else {
		patchGeminiZeroCompletionUsage(c, info, usage, responseText.String(), inlineOutput, true)
	}

	info.ChannelMetricGemini = observed
	return usage, nil
}

func GeminiChatStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	id := helper.GetResponseID(c)
	createAt := common.GetTimestamp()
	finishReason := constant.FinishReasonStop
	finishEmitted := false
	sawToolCall := false
	toolCallIndexByChoice := make(map[int]map[string]int)
	nextToolCallIndexByChoice := make(map[int]int)
	var details geminiStreamDetails

	usage, err := geminiStreamHandler(c, info, resp, func(data string, geminiResponse *dto.GeminiChatResponse) bool {
		details.observe(geminiResponse.GetUsageMetadata())
		response, isStop := streamResponseGeminiChat2OpenAI(geminiResponse)

		response.Id = id
		response.Created = createAt
		response.Model = info.UpstreamModelName
		hasUpstreamFinish := isStop
		upstreamNonStopReason := ""
		hasDelta := false
		for choiceIdx := range response.Choices {
			choice := &response.Choices[choiceIdx]
			if choice.FinishReason != nil && *choice.FinishReason != "" {
				hasUpstreamFinish = true
				if upstreamNonStopReason == "" {
					upstreamNonStopReason = *choice.FinishReason
				}
				choice.FinishReason = nil
			}
			if len(choice.Delta.ToolCalls) > 0 {
				sawToolCall = true
			}
			if choice.Delta.GetContentString() != "" || choice.Delta.GetReasoningContent() != "" || len(choice.Delta.ToolCalls) > 0 {
				hasDelta = true
			}
		}
		if response.IsToolCall() {
			sawToolCall = true
			finishReason = constant.FinishReasonToolCalls
			if info.RelayFormat == types.RelayFormatClaude {
				for choiceIdx := range response.Choices {
					response.Choices[choiceIdx].FinishReason = nil
				}
			}
		}
		for choiceIdx := range response.Choices {
			choiceKey := response.Choices[choiceIdx].Index
			for toolIdx := range response.Choices[choiceIdx].Delta.ToolCalls {
				tool := &response.Choices[choiceIdx].Delta.ToolCalls[toolIdx]
				if tool.ID == "" {
					continue
				}
				m := toolCallIndexByChoice[choiceKey]
				if m == nil {
					m = make(map[string]int)
					toolCallIndexByChoice[choiceKey] = m
				}
				if idx, ok := m[tool.ID]; ok {
					tool.SetIndex(idx)
					continue
				}
				idx := nextToolCallIndexByChoice[choiceKey]
				nextToolCallIndexByChoice[choiceKey] = idx + 1
				m[tool.ID] = idx
				tool.SetIndex(idx)
			}
		}

		logger.LogDebug(c, "info.SendResponseCount = %d", info.SendResponseCount)
		if info.SendResponseCount == 0 {
			// send first response
			emptyResponse := helper.GenerateStartEmptyResponse(id, createAt, info.UpstreamModelName, nil)
			if response.IsToolCall() {
				if len(emptyResponse.Choices) > 0 && len(response.Choices) > 0 {
					toolCalls := response.Choices[0].Delta.ToolCalls
					copiedToolCalls := make([]dto.ToolCallResponse, len(toolCalls))
					for idx := range toolCalls {
						copiedToolCalls[idx] = toolCalls[idx]
						copiedToolCalls[idx].Function.Arguments = ""
					}
					emptyResponse.Choices[0].Delta.ToolCalls = copiedToolCalls
				}
				finishReason = constant.FinishReasonToolCalls
				err := handleStream(c, info, emptyResponse)
				if err != nil {
					logger.LogError(c, err.Error())
				}

				response.ClearToolCalls()
				if response.IsFinished() {
					response.Choices[0].FinishReason = nil
				}
			} else {
				err := handleStream(c, info, emptyResponse)
				if err != nil {
					logger.LogError(c, err.Error())
				}
			}
		}

		if hasDelta && !finishEmitted {
			err := handleStream(c, info, response)
			if err != nil {
				logger.LogError(c, err.Error())
			}
		}
		if upstreamNonStopReason != "" {
			finishReason = upstreamNonStopReason
		} else if sawToolCall {
			finishReason = constant.FinishReasonToolCalls
		}
		if hasUpstreamFinish && !finishEmitted {
			if info.RelayFormat != types.RelayFormatClaude {
				_ = handleStream(c, info, helper.GenerateStopResponse(id, createAt, info.UpstreamModelName, finishReason))
				finishEmitted = true
			}
		}
		return true
	})

	if err != nil {
		return usage, err
	}
	if info.RelayFormat != types.RelayFormatClaude && info.SendResponseCount > 0 && !finishEmitted && info.StreamStatus.IsNormalEnd() && c.Request.Context().Err() == nil {
		_ = handleStream(c, info, helper.GenerateStopResponse(id, createAt, info.UpstreamModelName, finishReason))
	}

	clientUsage := details.clientUsage(usage)
	response := helper.GenerateFinalUsageResponse(id, createAt, info.UpstreamModelName, *clientUsage)
	if info.RelayFormat == types.RelayFormatClaude && info.ClaudeConvertInfo != nil && !info.ClaudeConvertInfo.Done {
		response = helper.GenerateStopResponse(id, createAt, info.UpstreamModelName, finishReason)
		response.Usage = clientUsage
	}
	handleErr := handleFinalStream(c, info, response)
	if handleErr != nil {
		common.SysLog("send final response failed: " + handleErr.Error())
	}
	return usage, nil
}

func GeminiChatHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	service.CloseResponseBodyGracefully(resp)
	logger.LogDebug(c, "Gemini response body: %s", responseBody)
	var geminiResponse dto.GeminiChatResponse
	err = common.Unmarshal(responseBody, &geminiResponse)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	info.SetUpstreamResponseModelName(geminiResponse.ModelVersion)
	markGeminiGoogleSearchCall(c, &geminiResponse)
	if len(geminiResponse.Candidates) == 0 {
		usage := buildUsageFromGeminiResponse(c, info, &geminiResponse)

		var newAPIError *types.NewAPIError
		if geminiResponse.PromptFeedback != nil && geminiResponse.PromptFeedback.BlockReason != nil {
			common.SetContextKey(c, constant.ContextKeyAdminRejectReason, fmt.Sprintf("gemini_block_reason=%s", *geminiResponse.PromptFeedback.BlockReason))
			newAPIError = types.NewOpenAIError(
				errors.New("request blocked by Gemini API: "+*geminiResponse.PromptFeedback.BlockReason),
				types.ErrorCodePromptBlocked,
				http.StatusBadRequest,
			)
		} else {
			common.SetContextKey(c, constant.ContextKeyAdminRejectReason, "gemini_empty_candidates")
			newAPIError = types.NewOpenAIError(
				errors.New("empty response from Gemini API"),
				types.ErrorCodeEmptyResponse,
				http.StatusInternalServerError,
			)
		}

		service.ResetStatusCode(newAPIError, c.GetString("status_code_mapping"))
		return &usage, newAPIError
	}
	fullTextResponse := responseGeminiChat2OpenAI(c, &geminiResponse)
	textOutput, mediaOutput := false, false
	for _, candidate := range geminiResponse.Candidates {
		for _, part := range candidate.Content.Parts {
			textOutput = textOutput || (!part.Thought && part.Text != "")
			mediaOutput = mediaOutput || part.InlineData != nil || part.FileData != nil
		}
	}
	info.ChannelMetricNonStreamText = textOutput && !mediaOutput
	fullTextResponse.Model = info.UpstreamModelName
	usage := buildUsageFromGeminiResponse(c, info, &geminiResponse)

	fullTextResponse.Usage = usage

	switch info.RelayFormat {
	case types.RelayFormatOpenAI:
		responseBody, err = common.Marshal(fullTextResponse)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
	case types.RelayFormatClaude:
		convertResult, err := relayconvert.ConvertResponse(c, info, types.RelayFormatClaude, fullTextResponse)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		claudeRespStr, err := common.Marshal(convertResult.Value)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		responseBody = claudeRespStr
	case types.RelayFormatGemini:
		break
	}

	service.IOCopyBytesGracefully(c, resp, responseBody)

	return &usage, nil
}

func GeminiEmbeddingHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	responseBody, readErr := io.ReadAll(resp.Body)
	if readErr != nil {
		return nil, types.NewOpenAIError(readErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	var geminiResponse dto.GeminiBatchEmbeddingResponse
	if jsonErr := common.Unmarshal(responseBody, &geminiResponse); jsonErr != nil {
		return nil, types.NewOpenAIError(jsonErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	// convert to openai format response
	openAIResponse := dto.OpenAIEmbeddingResponse{
		Object: "list",
		Data:   make([]dto.OpenAIEmbeddingResponseItem, 0, len(geminiResponse.Embeddings)),
		Model:  info.UpstreamModelName,
	}

	for i, embedding := range geminiResponse.Embeddings {
		openAIResponse.Data = append(openAIResponse.Data, dto.OpenAIEmbeddingResponseItem{
			Object:    "embedding",
			Embedding: embedding.Values,
			Index:     i,
		})
	}

	// calculate usage
	// https://ai.google.dev/gemini-api/docs/pricing?hl=zh-cn#text-embedding-004
	// Google has not yet clarified how embedding models will be billed
	// refer to openai billing method to use input tokens billing
	// https://platform.openai.com/docs/guides/embeddings#what-are-embeddings
	usage := service.ResponseText2Usage(c, "", info.UpstreamModelName, info.GetEstimatePromptTokens())
	openAIResponse.Usage = *usage

	jsonResponse, jsonErr := common.Marshal(openAIResponse)
	if jsonErr != nil {
		return nil, types.NewOpenAIError(jsonErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	service.IOCopyBytesGracefully(c, resp, jsonResponse)
	return usage, nil
}

func GeminiNativeImageHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	service.CloseResponseBodyGracefully(resp)
	logger.LogDebug(c, "Gemini native image response body: %s", responseBody)

	var geminiResponse dto.GeminiChatResponse
	if err := common.Unmarshal(responseBody, &geminiResponse); err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	info.SetUpstreamResponseModelName(geminiResponse.ModelVersion)
	usage := buildUsageFromGeminiResponse(c, info, &geminiResponse)

	if len(geminiResponse.Candidates) == 0 {
		if geminiResponse.PromptFeedback != nil && geminiResponse.PromptFeedback.BlockReason != nil {
			common.SetContextKey(c, constant.ContextKeyAdminRejectReason, fmt.Sprintf("gemini_block_reason=%s", *geminiResponse.PromptFeedback.BlockReason))
			return &usage, types.NewOpenAIError(
				errors.New("request blocked by Gemini API: "+*geminiResponse.PromptFeedback.BlockReason),
				types.ErrorCodePromptBlocked,
				http.StatusBadRequest,
			)
		}
		return &usage, types.NewOpenAIError(errors.New("empty response from Gemini API"), types.ErrorCodeEmptyResponse, http.StatusInternalServerError)
	}

	openAIResponse := dto.ImageResponse{
		Created: common.GetTimestamp(),
		Data:    make([]dto.ImageData, 0),
	}
	partCount := 0
	textPartCount := 0
	inlineDataPartCount := 0
	fileDataPartCount := 0
	markdownImagePartCount := 0
	otherPartCount := 0
	finishReasons := make([]string, 0, len(geminiResponse.Candidates))
	seenFinishReasons := make(map[string]struct{}, len(geminiResponse.Candidates))
	for _, candidate := range geminiResponse.Candidates {
		if candidate.FinishReason != nil {
			reason := geminiDiagnosticFinishReason(*candidate.FinishReason)
			if _, exists := seenFinishReasons[reason]; !exists {
				seenFinishReasons[reason] = struct{}{}
				finishReasons = append(finishReasons, reason)
			}
		}
		for _, part := range candidate.Content.Parts {
			partCount++
			switch {
			case part.InlineData != nil:
				inlineDataPartCount++
				if part.InlineData.Data == "" {
					continue
				}
				openAIResponse.Data = append(openAIResponse.Data, dto.ImageData{
					B64Json: part.InlineData.Data,
				})
			case part.FileData != nil:
				fileDataPartCount++
				fileURI := strings.TrimSpace(part.FileData.FileUri)
				mimeType := strings.TrimSpace(part.FileData.MimeType)
				if !isGeminiImageHTTPURL(fileURI) ||
					(mimeType != "" && !strings.HasPrefix(strings.ToLower(mimeType), "image/")) {
					continue
				}
				openAIResponse.Data = append(openAIResponse.Data, dto.ImageData{
					Url: fileURI,
				})
			case part.Text != "":
				textPartCount++
				markdownImages, markdownImageCount := geminiMarkdownImageData(part.Text)
				markdownImagePartCount += markdownImageCount
				openAIResponse.Data = append(openAIResponse.Data, markdownImages...)
			default:
				otherPartCount++
			}
		}
	}
	if len(openAIResponse.Data) == 0 {
		if len(finishReasons) == 0 {
			finishReasons = append(finishReasons, "-")
		}
		blockReason := "-"
		if geminiResponse.PromptFeedback != nil && geminiResponse.PromptFeedback.BlockReason != nil {
			blockReason = geminiDiagnosticBlockReason(*geminiResponse.PromptFeedback.BlockReason)
		}
		shape := fmt.Sprintf(
			"gemini_native_image_no_media candidates=%d parts=%d text=%d inline_data=%d file_data=%d markdown_image=%d other=%d finish_reasons=%s block_reason=%s",
			len(geminiResponse.Candidates), partCount, textPartCount, inlineDataPartCount,
			fileDataPartCount, markdownImagePartCount, otherPartCount, strings.Join(finishReasons, ","), blockReason,
		)
		common.SetContextKey(c, constant.ContextKeyAdminRejectReason, shape)
		logger.LogWarn(c, shape)
		return &usage, types.NewOpenAIError(errors.New("no images generated"), types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	jsonResponse, err := common.Marshal(openAIResponse)
	if err != nil {
		return &usage, types.NewError(err, types.ErrorCodeBadResponseBody)
	}

	c.Writer.Header().Set("Content-Type", "application/json")
	status := resp.StatusCode
	if status == 0 {
		status = http.StatusOK
	}
	c.Writer.WriteHeader(status)
	_, _ = c.Writer.Write(jsonResponse)
	return &usage, nil
}

func geminiMarkdownImageData(value string) ([]dto.ImageData, int) {
	root := goldmark.New().Parser().Parse(text.NewReader([]byte(value)))
	images := make([]dto.ImageData, 0)
	markdownImageCount := 0
	_ = ast.Walk(root, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		image, ok := node.(*ast.Image)
		if !ok {
			return ast.WalkContinue, nil
		}
		markdownImageCount++
		imageURL := strings.TrimSpace(string(goldmarkutil.URLEscape(image.Destination, true)))
		if isGeminiImageHTTPURL(imageURL) {
			images = append(images, dto.ImageData{Url: imageURL})
		}
		return ast.WalkContinue, nil
	})
	return images, markdownImageCount
}

func isGeminiImageHTTPURL(value string) bool {
	parsed, err := url.Parse(strings.TrimSpace(value))
	return err == nil && parsed.Hostname() != "" &&
		(parsed.Scheme == "http" || parsed.Scheme == "https")
}

func geminiDiagnosticFinishReason(value string) string {
	value = strings.ToUpper(strings.TrimSpace(value))
	switch value {
	case "FINISH_REASON_UNSPECIFIED", "STOP", "MAX_TOKENS", "SAFETY", "RECITATION",
		"LANGUAGE", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII",
		"MALFORMED_FUNCTION_CALL", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT",
		"IMAGE_OTHER", "UNEXPECTED_TOOL_CALL", "TOO_MANY_TOOL_CALLS":
		return value
	default:
		return "OTHER"
	}
}

func geminiDiagnosticBlockReason(value string) string {
	value = strings.ToUpper(strings.TrimSpace(value))
	switch value {
	case "BLOCK_REASON_UNSPECIFIED", "SAFETY", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT",
		"IMAGE_SAFETY", "MODEL_ARMOR":
		return value
	default:
		return "OTHER"
	}
}

func GeminiImageHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	responseBody, readErr := io.ReadAll(resp.Body)
	if readErr != nil {
		return nil, types.NewOpenAIError(readErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	_ = resp.Body.Close()

	var geminiResponse dto.GeminiImageResponse
	if jsonErr := common.Unmarshal(responseBody, &geminiResponse); jsonErr != nil {
		return nil, types.NewOpenAIError(jsonErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	if len(geminiResponse.Predictions) == 0 {
		return nil, types.NewOpenAIError(errors.New("no images generated"), types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	// convert to openai format response
	openAIResponse := dto.ImageResponse{
		Created: common.GetTimestamp(),
		Data:    make([]dto.ImageData, 0, len(geminiResponse.Predictions)),
	}

	for _, prediction := range geminiResponse.Predictions {
		if prediction.RaiFilteredReason != "" {
			continue // skip filtered image
		}
		openAIResponse.Data = append(openAIResponse.Data, dto.ImageData{
			B64Json: prediction.BytesBase64Encoded,
		})
	}

	jsonResponse, jsonErr := common.Marshal(openAIResponse)
	if jsonErr != nil {
		return nil, types.NewError(jsonErr, types.ErrorCodeBadResponseBody)
	}

	c.Writer.Header().Set("Content-Type", "application/json")
	c.Writer.WriteHeader(resp.StatusCode)
	_, _ = c.Writer.Write(jsonResponse)

	// https://github.com/google-gemini/cookbook/blob/719a27d752aac33f39de18a8d3cb42a70874917e/quickstarts/Counting_Tokens.ipynb
	// each image has fixed 258 tokens
	const imageTokens = 258
	generatedImages := len(openAIResponse.Data)

	usage := &dto.Usage{
		PromptTokens:     imageTokens * generatedImages, // each generated image has fixed 258 tokens
		CompletionTokens: 0,                             // image generation does not calculate completion tokens
		TotalTokens:      imageTokens * generatedImages,
	}

	return usage, nil
}

type GeminiModelsResponse struct {
	Models        []dto.GeminiModel `json:"models"`
	NextPageToken string            `json:"nextPageToken"`
}

func FetchGeminiModels(baseURL, apiKey, proxyURL string) ([]string, error) {
	client, err := service.GetHttpClientWithProxy(proxyURL)
	if err != nil {
		return nil, fmt.Errorf("创建HTTP客户端失败: %v", err)
	}

	allModels := make([]string, 0)
	nextPageToken := ""
	maxPages := 100 // Safety limit to prevent infinite loops

	for page := 0; page < maxPages; page++ {
		url := fmt.Sprintf("%s/v1beta/models", baseURL)
		if nextPageToken != "" {
			url = fmt.Sprintf("%s?pageToken=%s", url, nextPageToken)
		}

		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		request, err := http.NewRequestWithContext(ctx, "GET", url, nil)
		if err != nil {
			cancel()
			return nil, fmt.Errorf("创建请求失败: %v", err)
		}

		request.Header.Set("x-goog-api-key", apiKey)

		response, err := client.Do(request)
		if err != nil {
			cancel()
			return nil, fmt.Errorf("请求失败: %v", err)
		}

		if response.StatusCode != http.StatusOK {
			body, _ := io.ReadAll(response.Body)
			response.Body.Close()
			cancel()
			return nil, fmt.Errorf("服务器返回错误 %d: %s", response.StatusCode, string(body))
		}

		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		cancel()
		if err != nil {
			return nil, fmt.Errorf("读取响应失败: %v", err)
		}

		var modelsResponse GeminiModelsResponse
		if err = common.Unmarshal(body, &modelsResponse); err != nil {
			return nil, fmt.Errorf("解析响应失败: %v", err)
		}

		for _, model := range modelsResponse.Models {
			modelNameValue, ok := model.Name.(string)
			if !ok {
				continue
			}
			modelName := strings.TrimPrefix(modelNameValue, "models/")
			allModels = append(allModels, modelName)
		}

		nextPageToken = modelsResponse.NextPageToken
		if nextPageToken == "" {
			break
		}
	}

	return allModels, nil
}
