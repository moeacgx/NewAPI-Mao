package service

import (
	"context"
	"errors"
	"fmt"
	"net"
	"regexp"
	"strings"

	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"github.com/QuantumNous/new-api/relaykit/types"
)

var channelMetricDynamicErrorValues = regexp.MustCompile(`(?i)\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b|\b\d{4}-\d{2}-\d{2}[t ][\d:.]+(?:z|[+-]\d\d:\d\d)?\b|\b(?:request[_ -]?id|trace[_ -]?id|correlation[_ -]?id)\s*[:=]\s*["']?[a-z0-9_./-]+["']?`)

var channelMetricSafeMessagePrefixes = []string{
	"rate limit exceeded", "too many requests", "you exceeded your current quota", "insufficient quota", "overloaded",
	"service unavailable", "internal server error", "bad gateway", "gateway timeout", "context deadline exceeded", "unexpected eof",
	"invalid api key", "invalid request", "authentication failed",
}

var channelMetricPublicErrorCodes = map[string]string{
	"rate_limit_exceeded": "rate_limit", "rate_limit_error": "rate_limit", "rate_limit": "rate_limit", "too_many_requests": "rate_limit",
	"insufficient_quota": "insufficient_quota", "quota_exceeded": "insufficient_quota", "billing_hard_limit_reached": "insufficient_quota",
	"insufficient_user_quota": "client_error", "pre_consume_token_quota_failed": "client_error", "access_denied": "client_error",
	"invalid_request": "client_error", "invalid_request_error": "client_error", "prompt_blocked": "client_error",
	"authentication_error": "", "permission_error": "", "invalid_api_key": "", "resource_exhausted": "",
	"api_error": "", "server_error": "", "overloaded_error": "", "bad_response_status_code": "",
	"bad_response_body": "", "bad_response": "", "empty_response": "", "read_response_body_failed": "",
	"do_request_failed": "", "channel:response_time_exceeded": "timeout", "request_timeout": "timeout", "deadline_exceeded": "timeout",
}

var channelMetricErrorLabels = map[string]string{
	"timeout": "请求超时", "rate_limit": "上游限流", "insufficient_quota": "上游额度不足", "upstream_error": "上游返回服务错误",
	"transport_error": "上游连接或传输失败", "stream_interrupted": "上游响应流中断", "protocol_error": "上游响应无法解析",
	"client_error": "客户端请求失败", "client_cancelled": "客户端取消请求", "gateway_error": "网关处理失败", "unknown": "未识别错误",
}

func identifyChannelMetricFailure(draft *channelMetricFailureDraft, relayErr *types.NewAPIError, streamErr error) {
	providerCode := strings.ToLower(strings.TrimSpace(string(channelMetricRelayErrorCode(relayErr))))
	internalCode := string(relayErr.GetErrorCode())
	if relayErr != nil && (providerCode == "" || providerCode == "<nil>") {
		providerType := ""
		switch providerError := relayErr.RelayError.(type) {
		case types.OpenAIError:
			providerType = strings.ToLower(providerError.Type)
		case *types.OpenAIError:
			if providerError != nil {
				providerType = strings.ToLower(providerError.Type)
			}
		}
		if _, allowed := channelMetricPublicErrorCodes[providerType]; allowed && providerType != "api_error" {
			providerCode = providerType
		}
	}
	if providerCode == "" || providerCode == "<nil>" {
		providerCode = internalCode
	}
	publicCode := ""
	issueType := ""
	if classification, ok := channelMetricPublicErrorCodes[providerCode]; ok {
		publicCode, issueType = providerCode, classification
	}
	status := channelmetrics.StatusCode{}
	if draft.causalCall != nil {
		status = draft.causalCall.status
	}
	var transportTimeout net.Error
	transportError := error(nil)
	if draft.causalCall != nil {
		transportError = draft.causalCall.transportErr
	}
	if draft.outcome == channelmetrics.OutcomeClientCancelled {
		issueType = "client_cancelled"
	} else if draft.failureOwner == channelmetrics.FailureOwnerClient {
		issueType = "client_error"
	} else if draft.streamEndReason == "timeout" || internalCode == string(types.ErrorCodeChannelResponseTimeExceeded) ||
		(draft.outcome == channelmetrics.OutcomeTransportError && (errors.Is(relayErr, context.DeadlineExceeded) ||
			errors.Is(transportError, context.DeadlineExceeded) || errors.As(transportError, &transportTimeout) && transportTimeout.Timeout())) ||
		(status.Present && (status.Code == 408 || status.Code == 504)) {
		issueType = "timeout"
	} else if issueType == "" {
		switch {
		case draft.outcome == channelmetrics.OutcomeStreamError:
			issueType = "stream_interrupted"
		case draft.outcome == channelmetrics.OutcomeTransportError:
			issueType = "transport_error"
		case draft.outcome == channelmetrics.OutcomeProtocolError:
			issueType = "protocol_error"
		case status.Present && status.Code >= 500:
			issueType = "upstream_error"
		case draft.failureOwner == channelmetrics.FailureOwnerGateway:
			issueType = "gateway_error"
		default:
			issueType = "unknown"
		}
	}
	message := ""
	if relayErr != nil {
		message = relayErr.Error()
	} else if streamErr != nil {
		message = streamErr.Error()
	}
	message = strings.ToLower(channelmetrics.TruncateUTF8(message, 1024))
	template := channelMetricDynamicErrorValues.ReplaceAllString(channelMetricSafeError(errors.New(message)), "<dynamic>")
	template = strings.Join(strings.Fields(template), " ")
	groupKey := fmt.Sprintf("v1|%s|%s|%s|%s|%s|%s|%t|%d|%s", issueType, channelmetrics.SHA256String(providerCode), draft.outcome,
		draft.failureOwner, draft.errorStage, draft.streamEndReason, status.Present, status.Code, template)
	draft.fingerprint = channelmetrics.SHA256String(groupKey)
	draft.issueType = issueType
	draft.errorCode = publicCode
	draft.maskedError = channelMetricErrorLabels[issueType]
	if publicCode != "" {
		draft.maskedError += "（" + publicCode + "）"
	}
	if status.NoHTTPResponse() {
		draft.maskedError += "，未收到 HTTP 响应"
	}
	for _, prefix := range channelMetricSafeMessagePrefixes {
		if message == prefix || (strings.HasPrefix(message, prefix) && strings.ContainsRune(" .,:;!\r\n", rune(message[len(prefix)]))) {
			draft.maskedError += " · " + prefix
			break
		}
	}
}
