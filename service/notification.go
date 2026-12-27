package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
)

const (
	notificationDispatchInterval    = 10 * time.Second
	notificationDispatchBatchSize   = 50
	notificationDeliveryLease       = 2 * time.Minute
	notificationMaxAttempts         = 8
	notificationTelegramResponseMax = 64 * 1024
)

var (
	notificationTelegramAPIBase  = "https://api.telegram.org"
	notificationTemplateVariable = regexp.MustCompile(`\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}`)
)

// NotificationDispatcherSystemTaskHandler is registered by startup integration
// with RegisterSystemTaskHandler. The SystemTask runner supplies cross-instance
// leasing, cancellation, and durable run history.
type NotificationDispatcherSystemTaskHandler struct{}

var _ ScheduledSystemTaskHandler = NotificationDispatcherSystemTaskHandler{}

func (NotificationDispatcherSystemTaskHandler) Type() string {
	return model.SystemTaskTypeNotificationDispatch
}

func (NotificationDispatcherSystemTaskHandler) Enabled() bool {
	hasWork, err := model.HasNotificationDeliveryWork(time.Now().Unix(), int64(notificationDeliveryLease/time.Second))
	if err != nil || hasWork {
		return true
	}
	hasEdits, err := model.HasTicketNotificationEditWork(time.Now().Unix())
	return err != nil || hasEdits
}

func (NotificationDispatcherSystemTaskHandler) Interval() time.Duration {
	return notificationDispatchInterval
}

func (NotificationDispatcherSystemTaskHandler) NewPayload() any { return nil }

type NotificationDispatchResult struct {
	Claimed   int `json:"claimed"`
	Processed int `json:"processed"`
}

func (NotificationDispatcherSystemTaskHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	result, runErr := RunNotificationDispatcherPass(ctx)
	status := model.SystemTaskStatusSucceeded
	errorMessage := ""
	if runErr != nil {
		status = model.SystemTaskStatusFailed
		errorMessage = "notification dispatcher pass failed"
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, status, result, errorMessage); err != nil && !errors.Is(err, model.ErrSystemTaskLockLost) {
		logger.LogWarn(ctx, fmt.Sprintf("notification system task finish failed: %v", err))
	}
}

// RunNotificationDispatcherPass runs one bounded, cancelable delivery pass.
// It contains no process-local ticker or ownership guard; callers must supply a
// SystemTask lease when invoking it in production.
func RunNotificationDispatcherPass(ctx context.Context) (NotificationDispatchResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	now := time.Now().Unix()
	workItems, claimErr := model.ClaimNotificationDeliveries(notificationDispatchBatchSize, now, int64(notificationDeliveryLease/time.Second))
	result := NotificationDispatchResult{Claimed: len(workItems)}
	for _, work := range workItems {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		dispatchNotificationDelivery(ctx, work)
		result.Processed++
	}
	return result, errors.Join(claimErr, dispatchTicketNotificationEdits(ctx))
}

// RunNotificationDispatcherOnce is retained for diagnostics and tests only.
func RunNotificationDispatcherOnce() {
	_, _ = RunNotificationDispatcherPass(context.Background())
}

func logNotificationTransitionError(deliveryID int, action string, err error) bool {
	if err == nil {
		return true
	}
	logger.LogWarn(context.Background(), fmt.Sprintf("notification delivery %d %s failed: %v", deliveryID, action, err))
	return false
}

func dispatchNotificationDelivery(ctx context.Context, work model.NotificationDeliveryWork) {
	if err := refreshNotificationDeliveryConfig(&work); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			logNotificationTransitionError(work.Delivery.Id, "cancel", model.MarkNotificationDeliveryCanceled(work.Delivery.Id, "notification configuration is unavailable"))
		} else {
			logNotificationTransitionError(work.Delivery.Id, "release claim", model.ReleaseNotificationDeliveryClaim(work.Delivery.Id, time.Now().Add(notificationDispatchInterval).Unix(), "notification configuration reload failed"))
		}
		return
	}
	if !work.Task.Enabled || !work.Target.Enabled || !work.Bot.Enabled {
		logNotificationTransitionError(work.Delivery.Id, "cancel", model.MarkNotificationDeliveryCanceled(work.Delivery.Id, "notification task, target, or bot disabled"))
		return
	}
	if work.Bot.Type != model.NotificationEndpointTypeTelegram {
		logNotificationTransitionError(work.Delivery.Id, "mark dead", model.MarkNotificationDeliveryDead(work.Delivery.Id, "unsupported notification bot type"))
		return
	}

	var payload map[string]any
	if err := common.UnmarshalJsonStr(work.Event.Payload, &payload); err != nil {
		logNotificationTransitionError(work.Delivery.Id, "mark dead", model.MarkNotificationDeliveryDead(work.Delivery.Id, "invalid notification event payload"))
		return
	}
	switch work.Event.EventType {
	case model.NotificationEventTypeDatabaseBackupFailed, model.NotificationEventTypeDatabaseBackupRecovered:
		// JSON 数字解码为 float64，模板中的 Unix 秒数和次数按十进制整数显示。
		for _, key := range []string{"last_success", "create_time", "failures"} {
			if value, ok := payload[key].(float64); ok {
				payload[key] = strconv.FormatFloat(value, 'f', 0, 64)
			}
		}
	case model.NotificationEventTypeTicketUserMessage:
		if _, exists := payload["content"]; !exists {
			// 历史事件没有正文快照，不查询后续消息，也不改写历史负载。
			if payload == nil {
				payload = make(map[string]any)
			}
			payload["content"] = "历史通知未保存正文，请查看工单"
		}
	}
	// 兼容旧版前端将发票默认模板带入渠道事件的任务；自定义未知变量仍由渲染器拒绝。
	template := model.NormalizeNotificationTaskTemplate(work.Event.EventType, work.TaskEvent.Template)
	content, err := RenderNotificationTemplate(template, payload, &work.Target)
	if err != nil {
		logNotificationTransitionError(work.Delivery.Id, "mark dead", model.MarkNotificationDeliveryDead(work.Delivery.Id, err.Error()))
		return
	}
	token, err := model.NotificationBotToken(work.Bot.Id)
	if err != nil {
		logNotificationTransitionError(work.Delivery.Id, "release claim", model.ReleaseNotificationDeliveryClaim(work.Delivery.Id, time.Now().Add(notificationDispatchInterval).Unix(), "notification token unavailable"))
		return
	}
	attemptCount, err := model.MarkNotificationDeliverySending(work.Delivery.Id, time.Now().Unix(), work)
	if errors.Is(err, model.ErrSpeedSendPending) {
		logNotificationTransitionError(work.Delivery.Id, "await prior send", model.ReleaseNotificationDeliveryClaim(work.Delivery.Id, time.Now().Unix()+10, err.Error()))
		return
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		logNotificationTransitionError(work.Delivery.Id, "cancel", model.MarkNotificationDeliveryCanceled(work.Delivery.Id, "monitor configuration changed"))
		return
	}
	if !logNotificationTransitionError(work.Delivery.Id, "start sending", err) {
		return
	}
	work.Delivery.AttemptCount = attemptCount
	if work.Event.EventType == model.NotificationEventTypeTicketUserMessage && utf8.RuneCountInString(content)+utf8.RuneCountInString(model.NotificationTicketRepliedPrefix) > 4096 {
		logNotificationTransitionError(work.Delivery.Id, "mark dead", model.MarkNotificationDeliveryDead(work.Delivery.Id, "ticket notification exceeds reserved reply marker budget"))
		return
	}
	sent, err := telegramMessageContext(ctx, token, telegramMessageRequest{
		ChatID: work.Target.ChatId, MessageThreadID: work.Target.MessageThreadID, Text: content,
	})
	if err != nil {
		if retryErr, ok := err.(*telegramDeliveryError); ok && retryErr.retryable && work.Delivery.AttemptCount < notificationMaxAttempts {
			delay := notificationRetryDelay(work.Delivery.AttemptCount)
			if retryErr.retryAfter > 0 {
				delay = time.Duration(retryErr.retryAfter) * time.Second
			}
			logNotificationTransitionError(work.Delivery.Id, "schedule retry", model.MarkNotificationDeliveryRetry(work.Delivery.Id, time.Now().Add(delay).Unix(), err.Error()))
			return
		}
		logNotificationTransitionError(work.Delivery.Id, "mark dead", model.MarkNotificationDeliveryDead(work.Delivery.Id, err.Error()))
		return
	}
	if work.Event.EventType == model.NotificationEventTypeTicketUserMessage && sent.MessageID > 0 {
		var source struct {
			TicketID      int `json:"ticket_id"`
			UserMessageID int `json:"user_message_id"`
		}
		if err := common.UnmarshalJsonStr(work.Event.Payload, &source); err == nil && source.TicketID > 0 && source.UserMessageID > 0 {
			chatID := work.Target.ChatId
			if sent.Chat.ID != 0 {
				chatID = strconv.FormatInt(sent.Chat.ID, 10)
			}
			receipt := model.TicketNotificationMessage{
				DeliveryId: work.Delivery.Id, TicketId: source.TicketID, UserMessageId: source.UserMessageID,
				BotId: work.Bot.Id, ChatId: chatID, MessageId: sent.MessageID, Content: content,
				Status: model.NotificationDeliveryPending, CreatedAt: time.Now().Unix(),
			}
			if err := model.CompleteTicketNotificationDelivery(&receipt); err != nil {
				logger.LogWarn(ctx, fmt.Sprintf("ticket notification delivery %d message reference save failed", work.Delivery.Id))
				logNotificationTransitionError(work.Delivery.Id, "mark dead", model.MarkNotificationDeliveryDead(work.Delivery.Id, "notification sent but ticket message reference could not be saved"))
			} else {
				logNotificationTransitionError(work.Delivery.Id, "prune history", model.PruneNotificationHistoryForTask(work.Task.Id))
			}
			return
		}
	}
	if err := model.MarkNotificationDeliverySuccess(work.Delivery.Id, time.Now().Unix()); err != nil {
		logger.LogWarn(ctx, fmt.Sprintf("notification delivery %d success state update failed: %v", work.Delivery.Id, err))
	}
}

func refreshNotificationDeliveryConfig(work *model.NotificationDeliveryWork) error {
	if work == nil {
		return errors.New("notification delivery work is nil")
	}
	if err := model.DB.First(&work.Task, work.Delivery.TaskId).Error; err != nil {
		return err
	}
	if model.DB.Migrator().HasTable(&model.NotificationTaskEvent{}) {
		if err := model.DB.Where("task_id = ? AND event_type = ?", work.Task.Id, work.Event.EventType).First(&work.TaskEvent).Error; err != nil {
			return err
		}
	} else if work.Task.EventType == work.Event.EventType {
		work.TaskEvent = model.NotificationTaskEvent{TaskId: work.Task.Id, EventType: work.Task.EventType, Template: work.Task.Template, FilterConfig: work.Task.FilterConfig}
	} else {
		return gorm.ErrRecordNotFound
	}
	if err := model.DB.First(&work.Target, work.Delivery.TargetId).Error; err != nil {
		return err
	}
	if err := model.DB.First(&work.Bot, work.Task.BotId).Error; err != nil {
		return err
	}
	return nil
}

func notificationRetryDelay(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	if attempt > 10 {
		attempt = 10
	}
	delay := time.Duration(1<<uint(attempt-1)) * time.Second
	if delay > time.Hour {
		return time.Hour
	}
	return delay
}

type telegramDeliveryError struct {
	err        error
	retryable  bool
	retryAfter int
}

func (e *telegramDeliveryError) Error() string { return e.err.Error() }
func (e *telegramDeliveryError) Unwrap() error { return e.err }

type telegramMessageRequest struct {
	ChatID                string `json:"chat_id"`
	MessageThreadID       *int32 `json:"message_thread_id,omitempty"`
	MessageID             int    `json:"message_id,omitempty"`
	Text                  string `json:"text"`
	ParseMode             string `json:"parse_mode"`
	DisableWebPagePreview bool   `json:"disable_web_page_preview"`
}

type telegramMessageResult struct {
	MessageID int `json:"message_id"`
	Chat      struct {
		ID int64 `json:"id"`
	} `json:"chat"`
}

type telegramMessageResponse struct {
	OK          bool                  `json:"ok"`
	ErrorCode   int                   `json:"error_code"`
	Description string                `json:"description"`
	Result      telegramMessageResult `json:"result"`
	Parameters  struct {
		RetryAfter int `json:"retry_after"`
	} `json:"parameters"`
}

// telegramMessageContext 共用发送与编辑的 SSRF 防护、期限和脱敏响应处理。
func telegramMessageContext(parent context.Context, token string, message telegramMessageRequest) (telegramMessageResult, error) {
	token = strings.TrimSpace(token)
	message.ChatID = strings.TrimSpace(message.ChatID)
	if token == "" || message.ChatID == "" {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("telegram token and chat id are required")}
	}
	if utf8.RuneCountInString(message.Text) > 4096 {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("telegram message exceeds 4096 characters")}
	}
	if err := ValidateTelegramHTML(message.Text); err != nil {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("invalid Telegram HTML message")}
	}
	message.ParseMode = "HTML"
	message.DisableWebPagePreview = true
	payload, err := common.Marshal(message)
	if err != nil {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("marshal telegram message failed")}
	}
	method := "sendMessage"
	messageID := message.MessageID
	if messageID > 0 {
		method = "editMessageText"
	}
	endpoint := strings.TrimRight(notificationTelegramAPIBase, "/") + "/bot" + url.PathEscape(token) + "/" + method
	if err := ValidateSSRFProtectedFetchURL(endpoint); err != nil {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("telegram endpoint rejected by SSRF policy")}
	}
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("create telegram request failed")}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "NewAPI-Notification/1.0")
	client := GetSSRFProtectedHTTPClient()
	if client == nil {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("notification HTTP client is unavailable")}
	}
	resp, err := client.Do(req)
	if err != nil {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("telegram request failed"), retryable: messageID > 0}
	}
	defer resp.Body.Close()
	limited := &io.LimitedReader{R: resp.Body, N: notificationTelegramResponseMax + 1}
	responseBody, err := io.ReadAll(limited)
	if err != nil {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("read telegram response failed"), retryable: messageID > 0}
	}
	if len(responseBody) > notificationTelegramResponseMax {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("telegram response exceeds size limit")}
	}
	var result telegramMessageResponse
	decodeErr := common.Unmarshal(responseBody, &result)
	if resp.StatusCode == http.StatusTooManyRequests {
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("telegram rate limited"), retryable: true, retryAfter: result.Parameters.RetryAfter}
	}
	if messageID > 0 && resp.StatusCode == http.StatusBadRequest && result.ErrorCode == http.StatusBadRequest && strings.HasPrefix(result.Description, "Bad Request: message is not modified") {
		return telegramMessageResult{MessageID: messageID}, nil
	}
	if decodeErr != nil {
		if resp.StatusCode >= 400 && resp.StatusCode < 500 {
			return telegramMessageResult{}, &telegramDeliveryError{err: fmt.Errorf("telegram returned HTTP %d", resp.StatusCode)}
		}
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("telegram returned an invalid response"), retryable: messageID > 0}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || !result.OK {
		if result.ErrorCode == http.StatusTooManyRequests {
			return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("telegram rate limited"), retryable: true, retryAfter: result.Parameters.RetryAfter}
		}
		return telegramMessageResult{}, &telegramDeliveryError{err: errors.New("telegram rejected message"), retryable: messageID > 0 && resp.StatusCode >= 500}
	}
	return result.Result, nil
}

// SendTelegramNotificationToTopic 按接收目标发送消息，话题为空时使用默认会话。
func SendTelegramNotificationToTopic(token, chatID, content string, threadID *int32) error {
	_, err := telegramMessageContext(context.Background(), token, telegramMessageRequest{
		ChatID: chatID, MessageThreadID: threadID, Text: content,
	})
	return err
}

// SendTelegramNotification sends pre-rendered HTML content through Telegram.
func SendTelegramNotification(token, chatID, content string) error {
	return SendTelegramNotificationToTopic(token, chatID, content, nil)
}

// TestTelegramNotification validates mention/template rendering and sends one test message.
// The token is accepted only as an argument and is never logged or included in an error.
func TestTelegramNotification(token, chatID, mentionUserID, mentionName, template string) error {
	target := &model.NotificationTarget{MentionUserId: mentionUserID, MentionName: mentionName}
	content, err := RenderNotificationTemplate(template, map[string]any{
		"invoice_id":   "TEST",
		"total_amount": "0.00",
	}, target)
	if err != nil {
		return err
	}
	return SendTelegramNotification(token, chatID, content)
}

// RenderNotificationTemplate renders a restricted HTML template and escapes all payload values.
func RenderNotificationTemplate(template string, payload map[string]any, target *model.NotificationTarget) (string, error) {
	if strings.TrimSpace(template) == "" {
		template = model.NotificationTaskDefaultTemplate
	}
	if err := ValidateTelegramHTML(template); err != nil {
		return "", err
	}
	values := make(map[string]string, len(payload)+1)
	for key, value := range payload {
		values[key] = html.EscapeString(fmt.Sprint(value))
	}
	if target != nil && strings.TrimSpace(target.MentionUserId) != "" {
		userID := strings.TrimSpace(target.MentionUserId)
		parsedUserID, err := strconv.ParseInt(userID, 10, 64)
		if err != nil || parsedUserID <= 0 {
			return "", errors.New("mention user id must be a positive number")
		}
		name := strings.TrimSpace(target.MentionName)
		if name == "" {
			name = "用户"
		}
		values["mention"] = fmt.Sprintf(`<a href="tg://user?id=%s">%s</a>`, html.EscapeString(userID), html.EscapeString(name))
	} else {
		values["mention"] = ""
	}
	var renderErr error
	result := notificationTemplateVariable.ReplaceAllStringFunc(template, func(match string) string {
		parts := notificationTemplateVariable.FindStringSubmatch(match)
		if len(parts) != 2 {
			return match
		}
		value, ok := values[parts[1]]
		if !ok {
			renderErr = fmt.Errorf("unknown notification template variable: %s", parts[1])
			return ""
		}
		return value
	})
	if renderErr != nil {
		return "", renderErr
	}
	if err := ValidateTelegramHTML(result); err != nil {
		return "", err
	}
	return result, nil
}
