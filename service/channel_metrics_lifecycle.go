package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/gin-gonic/gin"
)

const (
	channelMetricStateContextKey         constant.ContextKey = "channel_metric_state"
	channelMetricContentPolicyContextKey constant.ContextKey = "channel_metric_content_policy_rejected"
)

type ChannelMetricUsage struct {
	InputTokensTotal                                                                                int64
	UncachedInputTokens                                                                             int64
	OutputTokens                                                                                    int64
	CacheReadTokens                                                                                 int64
	CacheWriteTokens                                                                                int64
	ChargedQuota                                                                                    int64
	NonTextOutput                                                                                   bool
	CacheUsageInput, CacheUsageOutput, CacheUsageWrite, CacheUsagePairedInput, CacheUsagePairedRead int64
	CacheUsageInputKnown, CacheUsageOutputKnown, CacheUsageWriteKnown, CacheUsagePairKnown          bool
}

func channelMetricUsageFromDTO(usage *dto.Usage, semantic ...string) ChannelMetricUsage {
	if usage == nil {
		return ChannelMetricUsage{}
	}
	inputTokens := usage.PromptTokens
	outputTokens := usage.CompletionTokens
	cacheReadTokens := usage.PromptTokensDetails.CachedTokens
	cacheWriteTokens := usage.PromptTokensDetails.CacheCreationTokensTotal()
	if usage.InputTokens > inputTokens {
		inputTokens = usage.InputTokens
	}
	if usage.OutputTokens > outputTokens {
		outputTokens = usage.OutputTokens
	}
	if usage.InputTokensDetails != nil {
		if usage.InputTokensDetails.CachedTokens > cacheReadTokens {
			cacheReadTokens = usage.InputTokensDetails.CachedTokens
		}
		if value := usage.InputTokensDetails.CacheCreationTokensTotal(); value > cacheWriteTokens {
			cacheWriteTokens = value
		}
	}
	result := ChannelMetricUsage{
		InputTokensTotal: int64(inputTokens),
		OutputTokens:     int64(outputTokens),
		CacheReadTokens:  int64(cacheReadTokens),
		CacheWriteTokens: int64(cacheWriteTokens),
		NonTextOutput: usage.CompletionTokenDetails.AudioTokens > 0 || usage.CompletionTokenDetails.ImageTokens > 0 ||
			(usage.OutputTokensDetails != nil && (usage.OutputTokensDetails.AudioTokens > 0 || usage.OutputTokensDetails.ImageTokens > 0)),
	}
	if (usage.HasCompletionTokens || usage.HasOutputTokens || outputTokens != 0) && outputTokens >= 0 {
		result.CacheUsageOutputKnown = true
		result.CacheUsageOutput = int64(outputTokens)
	}
	mode := usage.UsageSemantic
	if len(semantic) > 0 && mode == "" {
		mode = semantic[0]
	}
	result.recordCacheUsage(usage, mode)
	return result
}

// 观测用的读写量按协议配对，不修改结算快照或使用旧桶归一化后的估计值。
func (result *ChannelMetricUsage) recordCacheUsage(usage *dto.Usage, mode string) {
	prompt := usage.PromptTokensDetails
	read := int64(prompt.CachedTokens)
	readKnown := prompt.HasCachedTokens || read != 0
	readConflict := false
	if details := usage.InputTokensDetails; details != nil && (details.HasCachedTokens || details.CachedTokens != 0) {
		readConflict = readKnown && read != int64(details.CachedTokens)
		read, readKnown = int64(details.CachedTokens), true
	}
	if !readKnown && promptCacheHitTokensPresent(usage) {
		read, readKnown = int64(usage.PromptCacheHitTokens), true
	}
	canonical, writeKnown := usage.GetCacheCreationTokensWithPresence()
	write := int64(canonical)
	short, long := int64(usage.ClaudeCacheCreation5mTokens), int64(usage.ClaudeCacheCreation1hTokens)
	writeValid := short >= 0 && long >= 0 && short <= math.MaxInt64-long
	// 计费接口会把负写入归零，观测层不能把这样的零当成上游明确上报。
	if canonical == 0 && writeKnown {
		writeValid = writeValid && usage.CacheWriteTokens >= 0 && usage.CacheCreationInputTokens >= 0 &&
			usage.CacheWriteInputTokens >= 0 && usage.CacheCreationTokens >= 0 &&
			prompt.CacheWriteTokens >= 0 && prompt.CacheCreationTokens >= 0 && prompt.CachedCreationTokens >= 0
		if details := usage.InputTokensDetails; details != nil {
			writeValid = writeValid && details.CacheWriteTokens >= 0 && details.CacheCreationTokens >= 0 && details.CachedCreationTokens >= 0
		}
	}
	if writeValid && short+long > write {
		write, writeKnown = short+long, true
	}
	input, inputKnown := usagePromptTokensWithPresence(usage)
	total := int64(input)
	switch mode {
	case dto.BillingUsageSemanticAnthropic:
		// 结算 DTO 的 PromptTokens 是未缓存输入，InputTokens 已经含读写。
		// 分时写入和写入总量取较大值，避免重复累计同一批写入。
		total = int64(usage.PromptTokens)
		inputKnown = usage.HasPromptTokens || usage.PromptTokens != 0
		if usage.BillingUsage != nil && usage.BillingUsage.ClaudeUsage != nil {
			raw := usage.BillingUsage.ClaudeUsage
			total = int64(raw.InputTokens)
			inputKnown = raw.HasInputTokens || raw.InputTokens != 0
			writeValid = writeValid && raw.CacheCreationInputTokens >= 0
		}
		if writeValid && writeKnown {
			result.CacheUsageWriteKnown = true
			result.CacheUsageWrite = write
		}
		if !writeValid || readConflict || total < 0 || read < 0 || read > math.MaxInt64-total || write > math.MaxInt64-total-read {
			return
		}
		total += read + write
	case dto.BillingUsageSemanticGemini:
		// Gemini 的 promptTokenCount 已含缓存，工具提示另计，不能给缓存读取扩充上限。
		if usage.BillingUsage != nil && usage.BillingUsage.GeminiUsageMetadata != nil {
			metadata := usage.BillingUsage.GeminiUsageMetadata
			promptTokens, toolTokens := int64(metadata.PromptTokenCount), int64(metadata.ToolUsePromptTokenCount)
			if promptTokens < 0 || toolTokens < 0 || promptTokens > math.MaxInt64-toolTokens {
				return
			}
			total = promptTokens + toolTokens
			inputKnown = total > 0
			readKnown = readKnown && read <= promptTokens
		}
	case dto.BillingUsageSemanticOpenAI:
		if usage.HasPromptTokens && usage.HasInputTokens && usage.PromptTokens != usage.InputTokens {
			return
		}
	default:
		return
	}
	// 单独越界的写入舍弃。两项各自合法但合计矛盾时，不能据此给出读取占比。
	if writeKnown && writeValid && (!inputKnown || write <= total) {
		result.CacheUsageWriteKnown = true
		result.CacheUsageWrite = write
	}
	if !inputKnown || total < 0 {
		return
	}
	result.CacheUsageInputKnown = true
	result.CacheUsageInput = total
	if readKnown && !readConflict && read >= 0 && total > 0 && read <= total-result.CacheUsageWrite {
		result.CacheUsagePairKnown = true
		result.CacheUsagePairedInput = total
		result.CacheUsagePairedRead = read
	}
}

func channelMetricUsageFromRealtime(usage *dto.RealtimeUsage) ChannelMetricUsage {
	if usage == nil {
		return ChannelMetricUsage{}
	}
	return ChannelMetricUsage{
		InputTokensTotal: int64(usage.InputTokens),
		OutputTokens:     int64(usage.OutputTokens),
		CacheReadTokens:  int64(usage.InputTokenDetails.CachedTokens),
		CacheWriteTokens: int64(usage.InputTokenDetails.CacheCreationTokensTotal()),
	}
}

type channelMetricCallState struct {
	index         int
	startedAt     time.Time
	headerAt      time.Time
	status        channelmetrics.StatusCode
	transportFail bool
	transportErr  error
	routedModel   string
}

type channelMetricAttemptState struct {
	seq                int
	retryMetricSeq     int
	startedAt          time.Time
	channelID          int
	channelName        string
	channelType        int
	upstreamModel      string
	calls              []channelMetricCallState
	usage              *ChannelMetricUsage
	receivedCount      int
	sentCount          int
	sentResponse       bool
	upstreamStreamErr  error
	taskBusinessFailed bool
}

type channelMetricFailureDraft struct {
	attemptSeq      int
	createdAt       time.Time
	channelID       int
	channelName     string
	channelType     int
	requestedModel  string
	upstreamModel   string
	group           string
	trafficSource   channelmetrics.TrafficSource
	outcome         channelmetrics.Outcome
	failureOwner    channelmetrics.FailureOwner
	qualityEligible bool
	partialResponse bool
	errorStage      channelmetrics.ErrorStage
	streamEndReason string
	retryPlanned    bool
	retryReason     string
	latencyMs       int64
	ttftPresent     bool
	ttftMs          int64
	maskedError     string
	fingerprint     string
	issueType       string
	errorCode       string
	stream          bool
	causalCall      *channelMetricCallState
	normalized      channelmetrics.StatusCode
}

type channelMetricRequestState struct {
	mu sync.Mutex

	requestID      string
	eventTraceID   string
	startedAt      time.Time
	requestedModel string
	group          string
	stream         bool
	trafficSource  channelmetrics.TrafficSource

	attemptSeq         int
	retryCount         int
	gatewaySkillRounds bool
	gatewayRetryIndex  int
	current            *channelMetricAttemptState
	finished           bool

	finalChannelPresent bool
	finalChannelID      int
	finalChannelName    string
	finalChannelType    int
	finalUpstreamModel  string
	failures            []channelMetricFailureDraft
}

// BeginChannelMetricRequest 必须在错误响应 defer 之前调用，使最终状态码在写回后再采集。
func BeginChannelMetricRequest(c *gin.Context) {
	if c == nil || channelMetricCollector() == nil || !channelMetricsEffectiveSetting().Enabled {
		return
	}
	startedAt := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
	if startedAt.IsZero() {
		startedAt = time.Now()
	}
	state := &channelMetricRequestState{
		requestID:      common.GetContextKeyString(c, common.RequestIdKey),
		startedAt:      startedAt,
		requestedModel: common.GetContextKeyString(c, constant.ContextKeyOriginalModel),
		group:          common.GetContextKeyString(c, constant.ContextKeyUsingGroup),
		trafficSource:  channelmetrics.TrafficSourceRelay,
	}
	if state.requestID == "" {
		state.requestID = common.GetTimeString() + common.GetRandomString(8)
	}
	common.SetContextKey(c, channelMetricStateContextKey, state)
}

// MarkChannelMetricProbeRequest 在 RelayInfo 生成前固定主动探测来源，避免本地失败污染真实转发统计。
func MarkChannelMetricProbeRequest(c *gin.Context) {
	setChannelMetricTrafficSource(c, channelmetrics.TrafficSourceProbe)
}

// MarkChannelMetricTaskRequest 在 RelayInfo 生成前固定异步任务来源。
func MarkChannelMetricTaskRequest(c *gin.Context) {
	setChannelMetricTrafficSource(c, channelmetrics.TrafficSourceTask)
}

// MarkChannelMetricPlaygroundRequest 在 RelayInfo 生成前固定后台调试来源。
func MarkChannelMetricPlaygroundRequest(c *gin.Context) {
	setChannelMetricTrafficSource(c, channelmetrics.TrafficSourcePlayground)
}

// MarkChannelMetricCanvasRequest records traffic from a server-validated
// Canvas session. Callers must not derive this source from the URL alone.
func MarkChannelMetricCanvasRequest(c *gin.Context) {
	setChannelMetricTrafficSource(c, channelmetrics.TrafficSourceCanvas)
}

// MarkChannelMetricContentPolicyRejected excludes local policy blocks from
// channel-quality denominators without coupling analytics to audit internals.
func MarkChannelMetricContentPolicyRejected(c *gin.Context) {
	if c != nil {
		common.SetContextKey(c, channelMetricContentPolicyContextKey, true)
	}
}

func channelMetricContentPolicyRejected(c *gin.Context) bool {
	return c != nil && common.GetContextKeyBool(c, channelMetricContentPolicyContextKey)
}

func setChannelMetricTrafficSource(c *gin.Context, source channelmetrics.TrafficSource) {
	if c == nil || !source.Valid() {
		return
	}
	common.SetContextKey(c, constant.ContextKeyChannelMetricTrafficSource, string(source))
	state := getChannelMetricRequestState(c)
	if state == nil {
		return
	}
	state.mu.Lock()
	state.trafficSource = source
	state.mu.Unlock()
}

func BindChannelMetricRelayInfo(c *gin.Context, info *relaycommon.RelayInfo) {
	state := getChannelMetricRequestState(c)
	if state == nil || info == nil {
		return
	}
	source := channelMetricTrafficSource(info)
	common.SetContextKey(c, constant.ContextKeyChannelMetricTrafficSource, string(source))
	state.mu.Lock()
	state.requestedModel = info.OriginModelName
	state.group = info.UsingGroup
	state.stream = info.IsStream
	state.trafficSource = source
	state.mu.Unlock()
}

func BeginChannelMetricAttempt(c *gin.Context, info *relaycommon.RelayInfo, channelID int, channelName string, channelType int) {
	beginChannelMetricAttempt(c, info, channelID, channelName, channelType, false)
}

// BeginChannelMetricGatewaySkillAttempt 保留每轮读取的独立用量，但仅统计外层渠道重试。
// 启用后，最终生成或切换到无技能的渠道也沿用同一请求的外层重试口径。
func BeginChannelMetricGatewaySkillAttempt(c *gin.Context, info *relaycommon.RelayInfo, channelID int, channelName string, channelType int) {
	beginChannelMetricAttempt(c, info, channelID, channelName, channelType, true)
}

func beginChannelMetricAttempt(c *gin.Context, info *relaycommon.RelayInfo, channelID int, channelName string, channelType int, gatewaySkillRound bool) {
	state := getChannelMetricRequestState(c)
	if state == nil || info == nil {
		return
	}
	now := time.Now()
	info.ChannelMetricTextEnabled = true
	info.ChannelMetricFirstText = time.Time{}
	info.ChannelMetricStreamCompletedAt = time.Time{}
	info.ChannelMetricStreamIncomplete = false
	info.ChannelMetricStreamMedia = false
	info.ChannelMetricTextStreams = 0
	info.ChannelMetricPreviousStatus = info.StreamStatus
	info.ChannelMetricNonStreamText = false
	info.ChannelMetricGemini = relaycommon.GeminiStreamMetrics{}
	info.ChannelEventCaptureModels = currentChannelEventWriter() != nil
	info.ChannelEventOverrideModel = nil
	info.ChannelEventRouteModel = ""
	state.mu.Lock()
	state.attemptSeq++
	state.gatewaySkillRounds = state.gatewaySkillRounds || gatewaySkillRound
	retryMetricSeq := state.attemptSeq
	if state.gatewaySkillRounds {
		// 聚合器通过 AttemptSeq > 1 统计重试；同一外层尝试的后续模型轮次不能重复贡献。
		retryMetricSeq = 1
		if info.RetryIndex > state.gatewayRetryIndex {
			retryMetricSeq = info.RetryIndex + 1
			state.gatewayRetryIndex = info.RetryIndex
		}
		state.retryCount = channelMetricMaxInt(state.retryCount, info.RetryIndex)
	} else {
		state.retryCount = state.attemptSeq - 1
	}
	state.current = &channelMetricAttemptState{
		seq:            state.attemptSeq,
		retryMetricSeq: retryMetricSeq,
		startedAt:      now,
		channelID:      channelID,
		channelName:    channelName,
		channelType:    channelType,
		upstreamModel:  info.OriginModelName,
		receivedCount:  info.ReceivedResponseCount,
		sentCount:      info.SendResponseCount,
		sentResponse:   info.HasSendResponse(),
	}
	state.finalChannelPresent = true
	state.finalChannelID = channelID
	state.finalChannelName = channelName
	state.finalChannelType = channelType
	state.mu.Unlock()
}

// BeginChannelMetricUpstreamCall 返回当前尝试内从 1 开始的调用序号；0 表示未启用采集。
func BeginChannelMetricUpstreamCall(c *gin.Context) int {
	return beginChannelMetricUpstreamCall(c, "")
}

func beginChannelMetricUpstreamCall(c *gin.Context, routedModel string) int {
	state := getChannelMetricRequestState(c)
	if state == nil {
		return 0
	}
	state.mu.Lock()
	defer state.mu.Unlock()
	if state.current == nil {
		return 0
	}
	index := len(state.current.calls) + 1
	state.current.calls = append(state.current.calls, channelMetricCallState{
		index: index, startedAt: time.Now(), routedModel: routedModel,
	})
	return index
}

func BeginChannelMetricTransport(c *gin.Context, info *relaycommon.RelayInfo) int {
	modelName := ""
	if info != nil && info.ChannelEventCaptureModels {
		switch {
		case info.ChannelEventRouteModel != "":
			modelName = info.ChannelEventRouteModel
		case info.ChannelEventOverrideModel != nil:
			modelName = *info.ChannelEventOverrideModel
		case info.TaskRelayInfo == nil && info.ChannelMeta != nil && !info.ChannelSetting.PassThroughBodyEnabled &&
			!model_setting.GetGlobalSettings().PassThroughRequestEnabled:
			modelName = info.GetUpstreamModelName()
		}
	}
	return beginChannelMetricUpstreamCall(c, modelName)
}

func DoChannelMetricHTTP(c *gin.Context, info *relaycommon.RelayInfo, client *http.Client, req *http.Request) (*http.Response, error) {
	callIndex := BeginChannelMetricTransport(c, info)
	response, err := client.Do(req)
	status := 0
	if response != nil {
		status = response.StatusCode
	}
	CompleteChannelMetricUpstreamHeader(c, callIndex, status, err)
	return response, err
}

func RecordChannelMetricUpstreamStreamError(c *gin.Context, err error) {
	if err == nil {
		return
	}
	state := getChannelMetricRequestState(c)
	if state == nil {
		return
	}
	state.mu.Lock()
	defer state.mu.Unlock()
	if state.current != nil {
		state.current.upstreamStreamErr = err
	}
}

func RecordChannelMetricTaskBusinessFailure(c *gin.Context) {
	state := getChannelMetricRequestState(c)
	if state == nil {
		return
	}
	state.mu.Lock()
	defer state.mu.Unlock()
	if state.current != nil {
		state.current.taskBusinessFailed = true
	}
}

// CompleteChannelMetricUpstreamHeader 只记录 transport/header 证据，业务结果在尝试结束后判定。
func CompleteChannelMetricUpstreamHeader(c *gin.Context, callIndex int, statusCode int, transportErr error) {
	if callIndex <= 0 {
		return
	}
	state := getChannelMetricRequestState(c)
	if state == nil {
		return
	}
	state.mu.Lock()
	defer state.mu.Unlock()
	if state.current == nil || callIndex > len(state.current.calls) {
		return
	}
	call := &state.current.calls[callIndex-1]
	call.transportFail = transportErr != nil
	call.transportErr = transportErr
	if statusCode >= 100 {
		call.headerAt = time.Now()
		call.status = channelmetrics.PresentStatus(statusCode)
		return
	}
	if transportErr != nil {
		call.status = channelmetrics.PresentStatus(0)
	}
}

func AttachChannelMetricUsage(c *gin.Context, usage ChannelMetricUsage) {
	state := getChannelMetricRequestState(c)
	if state == nil {
		return
	}
	usage = normalizeChannelMetricUsage(usage)
	state.mu.Lock()
	if state.current != nil {
		copyUsage := usage
		state.current.usage = &copyUsage
	}
	state.mu.Unlock()
}

// AttachChannelMetricUsageAfterSettlement 始终记录上游返回的用量，只有结算成功时
// 才把额度计入已收费额度，避免计费故障把 Token 和缓存数据一并丢失。
func AttachChannelMetricUsageAfterSettlement(c *gin.Context, usage ChannelMetricUsage, quota int, settleErr error) {
	if settleErr == nil {
		usage.ChargedQuota = int64(quota)
	}
	AttachChannelMetricUsage(c, usage)
}

func FinishChannelMetricAttempt(c *gin.Context, info *relaycommon.RelayInfo, relayErr *types.NewAPIError, retryPlanned bool, retryReason string) {
	finishChannelMetricAttempt(c, info, relayErr, retryPlanned, retryReason, false)
}

func FinishChannelMetricTaskAttempt(c *gin.Context, info *relaycommon.RelayInfo, relayErr *types.NewAPIError, retryPlanned bool, retryReason string, localFailure bool) {
	finishChannelMetricAttempt(c, info, relayErr, retryPlanned, retryReason, localFailure)
}

func finishChannelMetricAttempt(c *gin.Context, info *relaycommon.RelayInfo, relayErr *types.NewAPIError, retryPlanned bool, retryReason string, localTaskFailure bool) {
	state := getChannelMetricRequestState(c)
	if state == nil || info == nil {
		return
	}
	finishedAt := time.Now()

	state.mu.Lock()
	attempt := state.current
	if attempt == nil {
		state.mu.Unlock()
		return
	}
	state.current = nil
	if info.ChannelMeta != nil {
		attempt.upstreamModel = info.ChannelMeta.UpstreamModelName
	}
	if attempt.upstreamModel == "" {
		attempt.upstreamModel = info.OriginModelName
	}
	state.finalUpstreamModel = attempt.upstreamModel
	outcome, owner, stage, eligible := classifyChannelMetricAttempt(c, info, relayErr, len(attempt.calls) > 0)
	if localTaskFailure && len(attempt.calls) > 0 && !attempt.taskBusinessFailed {
		stage, eligible = channelmetrics.ErrorStageSettlement, false
		if requestWasCancelled(c) {
			outcome, owner = channelmetrics.OutcomeClientCancelled, channelmetrics.FailureOwnerClient
		} else {
			outcome, owner = channelmetrics.OutcomeLocalError, channelmetrics.FailureOwnerGateway
		}
	}
	partial := (!attempt.sentResponse && info.HasSendResponse()) || info.SendResponseCount > attempt.sentCount || info.ReceivedResponseCount > attempt.receivedCount
	latency := nonNegativeMilliseconds(finishedAt.Sub(attempt.startedAt))
	ttft, ttftPresent := channelMetricAttemptTTFT(attempt, info)
	streamEndReason := ""
	if info.StreamStatus != nil && info.StreamStatus != info.ChannelMetricPreviousStatus {
		streamEndReason = string(info.StreamStatus.EndReason)
	}
	requestedModel := state.requestedModel
	group := info.UsingGroup
	if group == "" {
		group = state.group
	}
	state.group = group
	trafficSource := state.trafficSource
	var publicFailure channelMetricFailureDraft

	if outcome != channelmetrics.OutcomeSuccess {
		draft := channelMetricFailureDraft{
			attemptSeq: attempt.seq, createdAt: finishedAt,
			channelID: attempt.channelID, channelName: attempt.channelName, channelType: attempt.channelType,
			requestedModel: requestedModel, upstreamModel: attempt.upstreamModel, group: group,
			trafficSource: trafficSource, outcome: outcome, failureOwner: owner,
			qualityEligible: eligible, partialResponse: partial, errorStage: stage,
			streamEndReason: streamEndReason, retryPlanned: retryPlanned, retryReason: retryReason,
			stream:    info.IsStream,
			latencyMs: latency, ttftPresent: ttftPresent, ttftMs: ttft,
		}
		if relayErr != nil {
			if relayErr.StatusCode >= 100 && relayErr.StatusCode <= 999 {
				draft.normalized = channelmetrics.PresentStatus(relayErr.StatusCode)
			}
		}
		if causalCall := selectCausalChannelMetricCall(attempt.calls, outcome, relayErr); causalCall != nil {
			causal := *causalCall
			draft.causalCall = &causal
		}
		var streamErr error
		if info.StreamStatus != nil && info.StreamStatus != info.ChannelMetricPreviousStatus {
			streamErr = info.StreamStatus.EndError
		}
		identifyChannelMetricFailure(&draft, relayErr, streamErr)
		state.failures = append(state.failures, draft)
		publicFailure = draft
	}
	eventWriter := currentChannelEventWriter()
	if eventWriter != nil && state.eventTraceID == "" {
		state.eventTraceID = newChannelEventID()
	}
	eventTraceID := state.eventTraceID
	state.mu.Unlock()

	attemptSample := channelmetrics.NewLiveSample(channelmetrics.ScopeChannelAttempt, outcome)
	attemptSample.OccurredAt = finishedAt
	attemptSample.RequestID = state.requestID
	attemptSample.AttemptSeq = attempt.retryMetricSeq
	attemptSample.RetryPlanned = retryPlanned
	applyChannelMetricAttemptDimensions(&attemptSample, attempt, requestedModel, group, trafficSource, info.IsStream)
	attemptSample.FailureOwner = owner
	attemptSample.QualityEligible = eligible
	attemptSample.PartialResponse = partial
	attemptSample.UpstreamStarted = len(attempt.calls) > 0
	attemptSample.ErrorStage = stage
	attemptSample.StreamEndReason = streamEndReason
	attemptSample.LatencyPresent = true
	attemptSample.LatencyMs = latency
	attemptSample.TTFTPresent = ttftPresent
	attemptSample.TTFTMs = ttft
	attemptSample.ObservabilityV2 = true
	if outcome == channelmetrics.OutcomeSuccess && attempt.usage != nil {
		applyChannelMetricUsage(&attemptSample, *attempt.usage)
		if info.IsStream && len(attempt.calls) <= 1 {
			applyGeminiStreamMetrics(&attemptSample, info.ChannelMetricGemini)
		}
		if !info.IsStream && info.ChannelMetricNonStreamText && len(attempt.calls) <= 1 && attemptSample.OutputTokens > 0 && !attempt.usage.NonTextOutput {
			attemptSample.GenerationDurationMs = latency
		}
	}
	if outcome == channelmetrics.OutcomeSuccess && info.IsStream && len(attempt.calls) <= 1 && info.ChannelMetricTextStreams <= 1 &&
		!info.ChannelMetricFirstText.IsZero() && !info.ChannelMetricFirstText.Before(attempt.startedAt) {
		attemptSample.RealTTFTPresent = true
		attemptSample.RealTTFTMs = info.ChannelMetricFirstText.Sub(attempt.startedAt).Milliseconds()
		if attempt.usage != nil && attemptSample.OutputTokens > 0 && !attempt.usage.NonTextOutput && !info.ChannelMetricStreamMedia {
			attemptSample.GenerationDurationMs = nonNegativeMilliseconds(info.ChannelMetricStreamCompletedAt.Sub(info.ChannelMetricFirstText))
		}
	}
	recordChannelMetric(attemptSample)
	if eventWriter != nil {
		eventWriter.record(c, attemptSample, eventTraceID, publicFailure, attempt, localTaskFailure)
	}
	recordChannelMetricCalls(state.requestID, attempt, requestedModel, group, trafficSource, info.IsStream, finishedAt, outcome, owner, stage, partial, relayErr)
}

func FinishChannelMetricRequest(c *gin.Context, info *relaycommon.RelayInfo, relayErr *types.NewAPIError) {
	state := getChannelMetricRequestState(c)
	if state == nil {
		return
	}
	finishedAt := time.Now()
	state.mu.Lock()
	if state.finished {
		state.mu.Unlock()
		return
	}
	state.finished = true
	requestedModel := state.requestedModel
	group := state.group
	stream := state.stream
	trafficSource := state.trafficSource
	requestID := state.requestID
	startedAt := state.startedAt
	attemptSeq := state.attemptSeq
	retryCount := state.retryCount
	finalChannelPresent := state.finalChannelPresent
	finalChannelID := state.finalChannelID
	finalChannelName := state.finalChannelName
	finalChannelType := state.finalChannelType
	finalUpstreamModel := state.finalUpstreamModel
	failures := append([]channelMetricFailureDraft(nil), state.failures...)
	state.mu.Unlock()

	outcome, _, stage, _ := classifyChannelMetricAttempt(c, info, relayErr, attemptSeq > 0)
	status := 0
	if c != nil && c.Writer != nil {
		status = c.Writer.Status()
	}

	sample := channelmetrics.NewLiveSample(channelmetrics.ScopeFinalRequest, outcome)
	sample.OccurredAt = finishedAt
	sample.RequestID = requestID
	sample.RetryCount = retryCount
	if attemptSeq > 0 {
		sample.LastStartedAttemptPresent = true
		sample.LastStartedAttemptSeq = attemptSeq
	}
	sample.RequestedModelPresent = requestedModel != ""
	sample.RequestedModel = requestedModel
	sample.UpstreamModelPresent = finalUpstreamModel != ""
	sample.UpstreamModel = finalUpstreamModel
	sample.Group = group
	sample.TrafficSource = trafficSource
	sample.Stream = stream
	sample.PartialResponse = info != nil && (info.HasSendResponse() || info.SendResponseCount > 0 || info.ReceivedResponseCount > 0)
	sample.ChannelPresent = finalChannelPresent
	sample.ChannelID = finalChannelID
	sample.ChannelNameSnapshot = finalChannelName
	sample.ChannelType = finalChannelType
	if status >= 100 && status <= 999 {
		sample.ClientStatus = channelmetrics.PresentStatus(status)
	}
	sample.ErrorStage = stage
	sample.LatencyPresent = true
	sample.LatencyMs = nonNegativeMilliseconds(finishedAt.Sub(startedAt))
	recordChannelMetric(sample)

	if len(failures) > 0 {
		enqueueChannelFailureEvents(buildChannelFailureEvents(failures, requestID, attemptSeq, status))
	}
}

func getChannelMetricRequestState(c *gin.Context) *channelMetricRequestState {
	if c == nil {
		return nil
	}
	state, ok := common.GetContextKeyType[*channelMetricRequestState](c, channelMetricStateContextKey)
	if !ok {
		return nil
	}
	return state
}

func channelMetricTrafficSource(info *relaycommon.RelayInfo) channelmetrics.TrafficSource {
	if info == nil {
		return channelmetrics.TrafficSourceRelay
	}
	if info.IsCanvas {
		return channelmetrics.TrafficSourceCanvas
	}
	if info.IsChannelTest {
		return channelmetrics.TrafficSourceProbe
	}
	if info.IsPlayground || strings.HasPrefix(info.OriginalRequestURLPath, "/pg/") {
		return channelmetrics.TrafficSourcePlayground
	}
	// RelayFormatTask / RelayFormatMjProxy 目前都通过 TaskRelayInfo 表示任务型请求。
	// 部分任务入口由 genBaseRelayInfo 构造，RelayFormat 可能尚未回填，不能因此
	// 将真实任务流量误归类为普通 relay。
	if info.RelayFormat == types.RelayFormatTask || info.TaskRelayInfo != nil {
		return channelmetrics.TrafficSourceTask
	}
	return channelmetrics.TrafficSourceRelay
}

func classifyChannelMetricAttempt(c *gin.Context, info *relaycommon.RelayInfo, relayErr *types.NewAPIError, upstreamStarted bool) (channelmetrics.Outcome, channelmetrics.FailureOwner, channelmetrics.ErrorStage, bool) {
	var streamStatus *relaycommon.StreamStatus
	if info != nil && info.StreamStatus != info.ChannelMetricPreviousStatus {
		streamStatus = info.StreamStatus
	}
	if streamStatus != nil && streamStatus.EndReason == relaycommon.StreamEndReasonClientGone {
		return channelmetrics.OutcomeClientCancelled, channelmetrics.FailureOwnerClient, channelmetrics.ErrorStageStream, false
	}
	if channelMetricContentPolicyRejected(c) {
		return channelmetrics.OutcomeLocalError, channelmetrics.FailureOwnerClient, channelmetrics.ErrorStagePreUpstream, false
	}
	if isChannelMetricContentPolicyRejection(relayErr) {
		if isChannelMetricUpstreamPolicyError(relayErr) && upstreamStarted {
			return channelmetrics.OutcomeHTTPError, channelmetrics.FailureOwnerClient, channelmetrics.ErrorStageUpstream, false
		}
		return channelmetrics.OutcomeLocalError, channelmetrics.FailureOwnerClient, channelmetrics.ErrorStagePreUpstream, false
	}
	if IsGatewaySkillResourceError(relayErr) {
		return channelmetrics.OutcomeLocalError, channelmetrics.FailureOwnerGateway, channelmetrics.ErrorStagePreUpstream, false
	}
	if channelMetricRelayErrorCode(relayErr) == "invalid_request_error" {
		if upstreamStarted {
			return channelmetrics.OutcomeHTTPError, channelmetrics.FailureOwnerClient, channelmetrics.ErrorStageUpstream, false
		}
		return channelmetrics.OutcomeLocalError, channelmetrics.FailureOwnerClient, channelmetrics.ErrorStagePreUpstream, false
	}
	if info != nil && info.IsStream && streamStatus != nil && (!streamStatus.IsNormalEnd() || streamStatus.HasErrors()) {
		return channelmetrics.OutcomeStreamError, channelmetrics.FailureOwnerChannel, channelmetrics.ErrorStageStream, upstreamStarted
	}
	if info != nil && info.IsStream && info.ChannelMetricStreamIncomplete {
		return channelmetrics.OutcomeStreamError, channelmetrics.FailureOwnerChannel, channelmetrics.ErrorStageStream, upstreamStarted
	}
	// 流可能已经收到 DONE/EOF，随后仅在处理器收尾时观察到客户端上下文取消。
	// 这种请求已经正常完成，不能被后续上下文状态改记为客户端取消。
	if info != nil && info.IsStream && streamStatus != nil &&
		streamStatus.IsNormalEnd() && !streamStatus.HasErrors() && relayErr == nil {
		return channelmetrics.OutcomeSuccess, channelmetrics.FailureOwnerNone, channelmetrics.ErrorStageNone, upstreamStarted
	}
	if relayErr != nil && requestErrorMatchesCancellation(c, relayErr) {
		return channelmetrics.OutcomeClientCancelled, channelmetrics.FailureOwnerClient, channelmetrics.ErrorStageConnect, false
	}
	if relayErr == nil {
		if requestWasCancelled(c) {
			return channelmetrics.OutcomeClientCancelled, channelmetrics.FailureOwnerClient, channelmetrics.ErrorStageStream, false
		}
		return channelmetrics.OutcomeSuccess, channelmetrics.FailureOwnerNone, channelmetrics.ErrorStageNone, upstreamStarted
	}

	code := relayErr.GetErrorCode()
	status := relayErr.StatusCode
	switch code {
	case types.ErrorCodeDoRequestFailed, types.ErrorCodeChannelResponseTimeExceeded:
		return channelmetrics.OutcomeTransportError, channelmetrics.FailureOwnerChannel, channelmetrics.ErrorStageConnect, upstreamStarted
	case types.ErrorCodeReadResponseBodyFailed, types.ErrorCodeBadResponse, types.ErrorCodeBadResponseBody, types.ErrorCodeEmptyResponse:
		return channelmetrics.OutcomeProtocolError, channelmetrics.FailureOwnerChannel, channelmetrics.ErrorStageParse, upstreamStarted
	case types.ErrorCodeReadRequestBodyFailed, types.ErrorCodeConvertRequestFailed, types.ErrorCodeJsonMarshalFailed, types.ErrorCodeBadRequestBody:
		return channelmetrics.OutcomeLocalError, channelmetrics.FailureOwnerGateway, channelmetrics.ErrorStagePreUpstream, false
	case types.ErrorCodeInvalidRequest, types.ErrorCodeInsufficientUserQuota, types.ErrorCodePreConsumeTokenQuotaFailed, types.ErrorCodeAccessDenied:
		return channelmetrics.OutcomeLocalError, channelmetrics.FailureOwnerClient, channelmetrics.ErrorStagePreUpstream, false
	case types.ErrorCodeGetChannelFailed:
		return channelmetrics.OutcomeDispatchError, channelmetrics.FailureOwnerGateway, channelmetrics.ErrorStageChannelSelect, false
	}
	if status >= 400 && status <= 599 && upstreamStarted {
		owner := channelmetrics.FailureOwnerChannel
		eligible := true
		if status == http.StatusBadRequest || status == http.StatusNotFound || status == http.StatusUnprocessableEntity {
			owner = channelmetrics.FailureOwnerClient
			eligible = false
		}
		return channelmetrics.OutcomeHTTPError, owner, channelmetrics.ErrorStageUpstream, eligible
	}
	return channelmetrics.OutcomeLocalError, channelmetrics.FailureOwnerUnknown, channelmetrics.ErrorStagePreUpstream, false
}

func recordChannelMetricCalls(requestID string, attempt *channelMetricAttemptState, requestedModel string, group string, source channelmetrics.TrafficSource, stream bool, finishedAt time.Time, attemptOutcome channelmetrics.Outcome, owner channelmetrics.FailureOwner, stage channelmetrics.ErrorStage, partial bool, relayErr *types.NewAPIError) {
	for index := range attempt.calls {
		call := attempt.calls[index]
		outcome := channelmetrics.OutcomeSuccess
		callOwner := channelmetrics.FailureOwnerNone
		callStage := channelmetrics.ErrorStageNone
		if !call.status.Present {
			outcome = channelmetrics.OutcomeTransportError
			callOwner = channelmetrics.FailureOwnerUnknown
			callStage = channelmetrics.ErrorStageUnfinalizedCall
		} else if call.transportFail || call.status.NoHTTPResponse() {
			outcome = channelmetrics.OutcomeTransportError
			callOwner = channelmetrics.FailureOwnerChannel
			callStage = channelmetrics.ErrorStageConnect
		} else if call.status.Present && call.status.Code >= 400 {
			outcome = channelmetrics.OutcomeHTTPError
			callOwner = channelmetrics.FailureOwnerChannel
			callStage = channelmetrics.ErrorStageUpstream
		}
		isLast := index == len(attempt.calls)-1
		if isLast && outcome == channelmetrics.OutcomeSuccess && stage != channelmetrics.ErrorStageSettlement &&
			channelMetricCallInheritsAttemptOutcome(attemptOutcome) {
			outcome, callOwner, callStage = attemptOutcome, owner, stage
		}
		end := call.headerAt
		if isLast || end.IsZero() {
			end = finishedAt
		}
		sample := channelmetrics.NewLiveSample(channelmetrics.ScopeUpstreamCall, outcome)
		sample.OccurredAt = finishedAt
		sample.RequestID = requestID
		sample.AttemptSeq = attempt.retryMetricSeq
		sample.CallIndex = call.index
		applyChannelMetricAttemptDimensions(&sample, attempt, requestedModel, group, source, stream)
		sample.FailureOwner = callOwner
		sample.PartialResponse = isLast && partial
		sample.ErrorStage = callStage
		sample.UpstreamStarted = true
		sample.UpstreamStatus = call.status
		if isLast && relayErr != nil && relayErr.StatusCode >= 100 && relayErr.StatusCode <= 999 {
			sample.NormalizedStatus = channelmetrics.PresentStatus(relayErr.StatusCode)
		}
		if !call.headerAt.IsZero() {
			sample.ResponseHeaderPresent = true
			sample.ResponseHeaderMs = nonNegativeMilliseconds(call.headerAt.Sub(call.startedAt))
		}
		sample.LatencyPresent = true
		sample.LatencyMs = nonNegativeMilliseconds(end.Sub(call.startedAt))
		recordChannelMetric(sample)
	}
}

func channelMetricCallInheritsAttemptOutcome(outcome channelmetrics.Outcome) bool {
	switch outcome {
	case channelmetrics.OutcomeHTTPError,
		channelmetrics.OutcomeTransportError,
		channelmetrics.OutcomeProtocolError,
		channelmetrics.OutcomeStreamError,
		channelmetrics.OutcomeClientCancelled:
		return true
	default:
		// 选渠、请求转换和其他网关本地失败不应污染已经正常完成的上游调用。
		return false
	}
}

// selectCausalChannelMetricCall 只在证据足够时返回根因调用。
// 多调用尝试不能简单把最后一次调用当作根因，否则 continuation/fallback
// 等正常二次请求会被错误归因。
func selectCausalChannelMetricCall(calls []channelMetricCallState, outcome channelmetrics.Outcome, relayErr *types.NewAPIError) *channelMetricCallState {
	if len(calls) == 0 {
		return nil
	}
	if len(calls) == 1 {
		switch outcome {
		case channelmetrics.OutcomeHTTPError,
			channelmetrics.OutcomeTransportError,
			channelmetrics.OutcomeProtocolError,
			channelmetrics.OutcomeStreamError:
			return &calls[0]
		default:
			return nil
		}
	}

	matching := make([]int, 0, 1)
	for index := range calls {
		call := calls[index]
		switch outcome {
		case channelmetrics.OutcomeTransportError:
			if call.transportFail || call.status.NoHTTPResponse() {
				matching = append(matching, index)
			}
		case channelmetrics.OutcomeHTTPError:
			if !call.status.Present {
				continue
			}
			status := 0
			if relayErr != nil {
				status = relayErr.OriginalStatusCode
				if status == 0 {
					status = relayErr.StatusCode
				}
			}
			if status >= 400 && status <= 599 {
				if call.status.Code == status {
					matching = append(matching, index)
				}
			} else if call.status.Code >= 400 && call.status.Code <= 599 {
				matching = append(matching, index)
			}
		}
	}
	if len(matching) != 1 {
		return nil
	}
	return &calls[matching[0]]
}

func applyChannelMetricAttemptDimensions(sample *channelmetrics.Sample, attempt *channelMetricAttemptState, requestedModel string, group string, source channelmetrics.TrafficSource, stream bool) {
	sample.ChannelPresent = true
	sample.ChannelID = attempt.channelID
	sample.ChannelNameSnapshot = attempt.channelName
	sample.ChannelType = attempt.channelType
	sample.RequestedModelPresent = requestedModel != ""
	sample.RequestedModel = requestedModel
	sample.UpstreamModelPresent = attempt.upstreamModel != ""
	sample.UpstreamModel = attempt.upstreamModel
	sample.Group = group
	sample.TrafficSource = source
	sample.Stream = stream
}

func applyChannelMetricUsage(sample *channelmetrics.Sample, usage ChannelMetricUsage) {
	sample.UsagePresent = true
	sample.InputTokensTotal = usage.InputTokensTotal
	sample.UncachedInputTokens = usage.UncachedInputTokens
	sample.OutputTokens = usage.OutputTokens
	sample.CacheReadTokens = usage.CacheReadTokens
	sample.CacheWriteTokens = usage.CacheWriteTokens
	sample.CacheUsageInput = usage.CacheUsageInput
	sample.CacheUsageOutput = usage.CacheUsageOutput
	sample.CacheUsageWrite = usage.CacheUsageWrite
	sample.CacheUsagePairedInput = usage.CacheUsagePairedInput
	sample.CacheUsagePairedRead = usage.CacheUsagePairedRead
	sample.CacheUsageInputKnown = usage.CacheUsageInputKnown
	sample.CacheUsageOutputKnown = usage.CacheUsageOutputKnown
	sample.CacheUsageWriteKnown = usage.CacheUsageWriteKnown
	sample.CacheUsagePairKnown = usage.CacheUsagePairKnown
	sample.ChargedQuota = usage.ChargedQuota
	if common.QuotaPerUnit > 0 {
		sample.ChargedMicroUSD = int64(float64(usage.ChargedQuota)/common.QuotaPerUnit*1_000_000 + 0.5)
	}
}

// 仅在渠道尝试完成后修正监控样本，结算、日志与下游响应均使用原用量。
func applyGeminiStreamMetrics(sample *channelmetrics.Sample, observed relaycommon.GeminiStreamMetrics) {
	candidates, thoughts := int64(observed.CandidateTokens), int64(observed.ThoughtTokens)
	if candidates <= math.MaxInt64-thoughts && candidates+thoughts > 0 {
		sample.CacheUsageOutput = candidates + thoughts
		sample.CacheUsageOutputKnown = true
	}
	prompt, tool := int64(observed.PromptTokens), int64(observed.ToolTokens)
	if prompt <= 0 || tool > math.MaxInt64-prompt {
		return
	}
	sample.CacheUsageInput = prompt + tool
	sample.CacheUsageInputKnown = true
	if !observed.CacheReadKnown {
		return
	}
	sample.CacheUsagePairKnown = observed.CacheRead >= 0 && observed.CacheRead <= observed.PromptTokens
	sample.CacheUsagePairedInput, sample.CacheUsagePairedRead = 0, 0
	if sample.CacheUsagePairKnown {
		sample.CacheUsagePairedInput = prompt + tool
		sample.CacheUsagePairedRead = int64(observed.CacheRead)
	}
}

func normalizeChannelMetricUsage(usage ChannelMetricUsage) ChannelMetricUsage {
	usage.InputTokensTotal = channelMetricMaxInt64(usage.InputTokensTotal, 0)
	usage.CacheReadTokens = channelMetricMaxInt64(usage.CacheReadTokens, 0)
	usage.CacheWriteTokens = channelMetricMaxInt64(usage.CacheWriteTokens, 0)
	usage.OutputTokens = channelMetricMaxInt64(usage.OutputTokens, 0)
	usage.ChargedQuota = channelMetricMaxInt64(usage.ChargedQuota, 0)
	if usage.InputTokensTotal < usage.CacheReadTokens+usage.CacheWriteTokens {
		usage.InputTokensTotal = usage.CacheReadTokens + usage.CacheWriteTokens
	}
	usage.UncachedInputTokens = usage.InputTokensTotal - usage.CacheReadTokens - usage.CacheWriteTokens
	return usage
}

func buildChannelFailureEvents(drafts []channelMetricFailureDraft, requestID string, lastAttemptSeq int, clientStatus int) []model.ChannelFailureEvent {
	events := make([]model.ChannelFailureEvent, 0, len(drafts))
	for _, draft := range drafts {
		isLast := draft.attemptSeq == lastAttemptSeq
		event := model.ChannelFailureEvent{
			EventId:   channelmetrics.SHA256String(fmt.Sprintf("v1:%s:%d:%d:%s", requestID, draft.attemptSeq, draft.channelID, draft.outcome)),
			CreatedAt: draft.createdAt.Unix(), RequestId: channelmetrics.TruncateUTF8(requestID, 128), AttemptSeq: draft.attemptSeq,
			RetryPlanned: draft.retryPlanned, IsLastStartedAttempt: isLast,
			ChannelId: draft.channelID, ChannelNameSnapshot: channelmetrics.TruncateUTF8(draft.channelName, 191), ChannelType: draft.channelType,
			RequestedModel: channelmetrics.TruncateUTF8(draft.requestedModel, 191), RequestedModelHash: channelMetricOptionalHash(draft.requestedModel),
			UpstreamModel: channelmetrics.TruncateUTF8(draft.upstreamModel, 191), UpstreamModelHash: channelMetricOptionalHash(draft.upstreamModel),
			Group:         channelmetrics.TruncateUTF8(draft.group, 64),
			TrafficSource: string(draft.trafficSource), DataOrigin: string(channelmetrics.DataOriginLive), Outcome: string(draft.outcome),
			FailureOwner: string(draft.failureOwner), QualityEligible: draft.qualityEligible,
			PartialResponse: draft.partialResponse, ErrorStage: channelmetrics.TruncateUTF8(string(draft.errorStage), 32),
			StreamEndReason: channelmetrics.TruncateUTF8(draft.streamEndReason, 64), LatencyMs: draft.latencyMs,
			TtftPresent: draft.ttftPresent, TtftMs: draft.ttftMs,
			RetryReason: channelmetrics.TruncateUTF8(draft.retryReason, 128), MaskedErrorSummary: channelmetrics.TruncateUTF8(draft.maskedError, 512),
			NormalizedStatusPresent: draft.normalized.Present, NormalizedStatusCode: draft.normalized.Code,
		}
		if draft.fingerprint != "" {
			event.Fingerprint = draft.fingerprint
			event.IssueType = draft.issueType
			event.ErrorCode = draft.errorCode
			event.Stream = &draft.stream
			event.SafeErrorTemplate = draft.maskedError
			event.GroupHash = channelmetrics.SHA256String(draft.group)
		}
		if draft.causalCall != nil {
			event.CausalCallPresent = true
			event.CausalCallIndex = draft.causalCall.index
			event.UpstreamStatusPresent = draft.causalCall.status.Present
			event.UpstreamStatusCode = draft.causalCall.status.Code
		}
		if isLast && clientStatus >= 100 && clientStatus <= 999 {
			event.ClientStatusPresent = true
			event.ClientStatusCode = clientStatus
		}
		events = append(events, event)
	}
	return events
}

func channelMetricOptionalHash(value string) string {
	if value == "" {
		return ""
	}
	return channelmetrics.SHA256String(value)
}

func requestWasCancelled(c *gin.Context) bool {
	if c == nil || c.Request == nil {
		return false
	}
	err := c.Request.Context().Err()
	return errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}

func requestErrorMatchesCancellation(c *gin.Context, err error) bool {
	if err == nil || c == nil || c.Request == nil {
		return false
	}
	contextErr := c.Request.Context().Err()
	return contextErr != nil && errors.Is(err, contextErr)
}

func nonNegativeMilliseconds(duration time.Duration) int64 {
	if duration <= 0 {
		return 0
	}
	return duration.Milliseconds()
}

func isChannelMetricContentPolicyErrorCode(code types.ErrorCode) bool {
	switch strings.ToLower(strings.TrimSpace(string(code))) {
	case "sensitive_words_detected", "prompt_blocked", "prompt_guard_blocked", "cyber_policy", "biological_risk", "session_blocked_by_security_policy", "session_blocked_by_cyber_policy":
		return true
	default:
		return false
	}
}

func channelMetricRelayErrorCode(err *types.NewAPIError) types.ErrorCode {
	if err == nil {
		return ""
	}
	switch relayErr := err.RelayError.(type) {
	case types.OpenAIError:
		return types.ErrorCode(fmt.Sprint(relayErr.Code))
	case *types.OpenAIError:
		if relayErr != nil {
			return types.ErrorCode(fmt.Sprint(relayErr.Code))
		}
	case types.ClaudeError:
		return types.ErrorCode(relayErr.Type)
	case *types.ClaudeError:
		if relayErr != nil {
			return types.ErrorCode(relayErr.Type)
		}
	}
	return ""
}

func isChannelMetricContentPolicyRejection(err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	if isChannelMetricContentPolicyErrorCode(err.GetErrorCode()) || isChannelMetricContentPolicyErrorCode(channelMetricRelayErrorCode(err)) {
		return true
	}
	errText := strings.ToLower(err.Error())
	return (err.StatusCode == 500 || strings.Contains(errText, "status_code=500")) && strings.Contains(errText, "flagged for possible biological risk")
}

func isChannelMetricUpstreamPolicyError(err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(string(channelMetricRelayErrorCode(err))), "cyber_policy") {
		return true
	}
	errText := strings.ToLower(err.Error())
	return (err.StatusCode == 500 || strings.Contains(errText, "status_code=500")) && strings.Contains(errText, "flagged for possible biological risk")
}

func channelMetricAttemptTTFT(attempt *channelMetricAttemptState, info *relaycommon.RelayInfo) (int64, bool) {
	if attempt == nil {
		return 0, false
	}
	firstResponseAt := time.Time{}
	if info != nil && !info.FirstResponseTime.IsZero() && !info.FirstResponseTime.Before(attempt.startedAt) {
		firstResponseAt = info.FirstResponseTime
	}
	for i := range attempt.calls {
		headerAt := attempt.calls[i].headerAt
		if headerAt.IsZero() || headerAt.Before(attempt.startedAt) {
			continue
		}
		if firstResponseAt.IsZero() || headerAt.Before(firstResponseAt) {
			firstResponseAt = headerAt
		}
	}
	if firstResponseAt.IsZero() {
		return 0, false
	}
	return nonNegativeMilliseconds(firstResponseAt.Sub(attempt.startedAt)), true
}

func channelMetricMaxInt(a int, b int) int {
	if a > b {
		return a
	}
	return b
}

func channelMetricMaxInt64(a int64, b int64) int64 {
	if a > b {
		return a
	}
	return b
}
