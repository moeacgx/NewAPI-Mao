package controller

import (
	"errors"
	"fmt"
	"math"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extension"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const (
	maxExtensionNotificationEventBodyBytes     = 16 << 10
	maxExtensionNotificationEventKeyRunes      = 128
	maxExtensionNotificationPayloadFields      = 32
	maxExtensionNotificationPayloadStringRunes = 1024
)

type notificationEventTypeDefinition struct {
	Value           string         `json:"value"`
	Label           string         `json:"label"`
	Description     string         `json:"description,omitempty"`
	DefaultTemplate string         `json:"default_template"`
	Variables       []string       `json:"variables"`
	Owner           string         `json:"owner"`
	Available       bool           `json:"available"`
	SamplePayload   map[string]any `json:"-"`
}

type extensionNotificationEventRequest struct {
	EventType string         `json:"event_type"`
	EventKey  string         `json:"event_key"`
	Payload   map[string]any `json:"payload"`
}

type extensionNotificationEnqueueFunc func(
	tx *gorm.DB,
	eventType string,
	eventKey string,
	payload map[string]any,
) (model.NotificationEnqueueResult, error)

func notificationEventDefinitions(includeDisabled bool) []notificationEventTypeDefinition {
	backupVariables := []string{"mention", "last_success", "last_success_time", "failures", "reason", "create_time"}
	// 校验按最大整数、带时区的时间文本和转义后的最长原因计算，预览另用可读样例。
	backupSample := map[string]any{
		"last_success":      int64(math.MaxInt64),
		"last_success_time": strings.Repeat("0", 34),
		"failures":          math.MaxInt,
		"reason":            strings.Repeat("\"", model.NotificationDatabaseBackupReasonMaxRunes),
		"create_time":       int64(math.MaxInt64),
	}
	definitions := []notificationEventTypeDefinition{
		{
			Value:           model.NotificationEventTypeInvoicePending,
			Label:           "新待开票订单",
			DefaultTemplate: model.NotificationTaskDefaultTemplate,
			Variables: []string{
				"mention", "invoice_id", "source_type", "source_id", "user_id", "title", "total_amount", "create_time",
			},
			Owner:         "core",
			Available:     true,
			SamplePayload: invoicePendingTemplateSample,
		},
		{
			Value:           model.NotificationEventTypeChannelDisabled,
			Label:           "Channel disabled",
			Description:     "Triggered after a channel is automatically disabled.",
			DefaultTemplate: model.NotificationChannelDisabledTemplate,
			Variables:       []string{"mention", "channel_name", "channel_id", "status_code", "error_code", "error_message", "reason"},
			Owner:           "core",
			Available:       true,
			SamplePayload: map[string]any{
				"channel_name":  "Example channel",
				"channel_id":    123,
				"status_code":   403,
				"error_code":    "bad_response_status_code",
				"error_message": "Insufficient account balance",
				"reason":        "status_code=403, Insufficient account balance",
			},
		},
		{
			Value:           model.NotificationEventTypeChannelEnabled,
			Label:           "Channel enabled",
			Description:     "Triggered after an automatically disabled channel recovers.",
			DefaultTemplate: model.NotificationChannelEnabledTemplate,
			Variables:       []string{"mention", "channel_name", "channel_id"},
			Owner:           "core",
			Available:       true,
			SamplePayload: map[string]any{
				"channel_name": "Example channel",
				"channel_id":   123,
			},
		},
		{
			Value:           model.NotificationEventTypeChannelSpeedLow,
			Label:           "Sustained output speed below threshold",
			Description:     "Triggered when the output speed stays below the configured threshold for the configured duration.",
			DefaultTemplate: model.NotificationChannelSpeedLowTemplate,
			Variables:       []string{"mention", "group", "group_name", "model_dimension", "model", "model_name", "channel_name", "channel_id", "stream", "metric_value", "metric_unit", "threshold", "effective_samples", "window_seconds", "duration_seconds", "create_time"},
			Owner:           "core",
			Available:       true,
			SamplePayload: map[string]any{
				"group": "Standard group", "group_name": "Standard group", "model_dimension": "requested", "model": "gpt-4.1", "model_name": "gpt-4.1",
				"channel_name": "Primary channel", "channel_id": 123, "stream": true, "metric_value": 7.0, "metric_unit": "token/s",
				"threshold": 10.0, "effective_samples": 8, "window_seconds": 300, "duration_seconds": 600, "create_time": 1797283200,
			},
		},
		{
			Value:           model.NotificationEventTypeChannelTTFTSlow,
			Label:           "Sustained first-token wait above threshold",
			Description:     "Triggered when the mean real streaming first-token wait stays above the configured threshold for the configured duration.",
			DefaultTemplate: model.NotificationChannelTTFTSlowTemplate,
			Variables:       []string{"mention", "group", "group_name", "model_dimension", "model", "model_name", "channel_name", "channel_id", "stream", "metric_value", "metric_unit", "threshold", "effective_samples", "window_seconds", "duration_seconds", "create_time"},
			Owner:           "core",
			Available:       true,
			SamplePayload: map[string]any{
				"group": "Standard group", "group_name": "Standard group", "model_dimension": "requested", "model": "gpt-4.1", "model_name": "gpt-4.1",
				"channel_name": "Primary channel", "channel_id": 123, "stream": true, "metric_value": 6.2, "metric_unit": "s",
				"threshold": 2.0, "effective_samples": 8, "window_seconds": 300, "duration_seconds": 600, "create_time": 1797283200,
			},
		},
		{
			Value:           model.NotificationEventTypeChannelSpeedRecovered,
			Label:           "Channel speed recovered",
			Description:     "Triggered once when a previously active speed or first-token alert receives a valid healthy window.",
			DefaultTemplate: model.NotificationChannelSpeedRecoveredTemplate,
			Variables:       []string{"mention", "group", "group_name", "model_dimension", "model", "model_name", "channel_name", "channel_id", "stream", "metric_label", "metric_value", "metric_unit", "threshold", "effective_samples", "window_seconds", "create_time"},
			Owner:           "core",
			Available:       true,
			SamplePayload: map[string]any{
				"group": "Standard group", "group_name": "Standard group", "model_dimension": "requested", "model": "gpt-4.1", "model_name": "gpt-4.1",
				"channel_name": "Primary channel", "channel_id": 123, "stream": true, "metric_label": "Output speed",
				"metric_value": 42.0, "metric_unit": "token/s", "threshold": 10.0, "effective_samples": 8, "window_seconds": 300, "create_time": 1797283200,
			},
		},
		{
			Value:           model.NotificationEventTypeDatabaseBackupFailed,
			Label:           "Database backup failed",
			Description:     "Triggered once per database backup incident.",
			DefaultTemplate: model.NotificationDatabaseBackupFailedTemplate,
			Variables:       backupVariables,
			Owner:           "core",
			Available:       true,
			SamplePayload:   backupSample,
		},
		{
			Value:           model.NotificationEventTypeDatabaseBackupRecovered,
			Label:           "Database backup recovered",
			Description:     "Triggered when database backups resume after an alert.",
			DefaultTemplate: model.NotificationDatabaseBackupRecoveredTemplate,
			Variables:       backupVariables,
			Owner:           "core",
			Available:       true,
			SamplePayload:   backupSample,
		},
	}
	definitions = append(definitions, ticketNotificationEventDefinitions()...)
	for _, registered := range extension.DefaultManager.NotificationEvents(includeDisabled) {
		variables := []string{"mention", "module_id", "event_type", "event_key"}
		sample := map[string]any{
			"module_id":  registered.ModuleID,
			"event_type": registered.EventType,
			"event_key":  strings.Repeat("k", maxExtensionNotificationEventKeyRunes),
		}
		for _, variable := range registered.Event.Variables {
			variables = append(variables, variable.Name)
			sample[variable.Name] = notificationVariableSample(variable)
		}
		definitions = append(definitions, notificationEventTypeDefinition{
			Value:           registered.EventType,
			Label:           registered.Event.Label,
			Description:     registered.Event.Description,
			DefaultTemplate: registered.Event.DefaultTemplate,
			Variables:       variables,
			Owner:           registered.ModuleID,
			Available:       registered.Enabled,
			SamplePayload:   sample,
		})
	}
	return definitions
}

func findNotificationEventDefinition(eventType string) (notificationEventTypeDefinition, bool) {
	eventType = strings.TrimSpace(eventType)
	for _, definition := range notificationEventDefinitions(true) {
		if definition.Value == eventType {
			return definition, true
		}
	}
	return notificationEventTypeDefinition{}, false
}

func notificationEventNames() map[string]string {
	result := make(map[string]string)
	for _, definition := range notificationEventDefinitions(true) {
		result[definition.Value] = definition.Label
	}
	return result
}

func notificationVariableSample(variable extension.NotificationVariable) any {
	switch variable.Type {
	case "number":
		return "-9223372036854775808.123456"
	case "boolean":
		return true
	default:
		return strings.Repeat("x", maxExtensionNotificationPayloadStringRunes)
	}
}

// PublishExtensionNotificationEvent accepts a manifest-declared module event.
// Bot selection, targets, persistence, deduplication, and dispatch stay in the notification subsystem.
func PublishExtensionNotificationEvent(c *gin.Context) {
	publishExtensionNotificationEvent(c, model.EnqueueNotificationEventTxWithResult)
}

func publishExtensionNotificationEvent(c *gin.Context, enqueue extensionNotificationEnqueueFunc) {
	if c.GetInt("role") != common.RoleRootUser {
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"message": "仅 Root 可以发布扩展通知事件",
		})
		return
	}
	if enqueue == nil {
		common.SysError("extension notification publisher has no enqueue implementation")
		common.ApiErrorMsg(c, "通知中心暂时不可用")
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxExtensionNotificationEventBodyBytes)
	var req extensionNotificationEventRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			common.ApiErrorMsg(c, "通知事件请求体不能超过 16 KiB")
			return
		}
		common.ApiErrorMsg(c, "通知事件参数无效")
		return
	}
	registered, err := extension.DefaultManager.ResolveNotificationEvent(c.Param("id"), req.EventType, c.GetInt("role"))
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	req.EventKey = strings.TrimSpace(req.EventKey)
	if err := validateExtensionNotificationEventKey(req.EventKey); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	payload, err := validateExtensionNotificationPayload(registered, req.Payload)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	payload["module_id"] = registered.ModuleID
	payload["event_type"] = registered.EventType
	payload["event_key"] = req.EventKey

	var result model.NotificationEnqueueResult
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var enqueueErr error
		result, enqueueErr = enqueue(tx, registered.EventType, req.EventKey, payload)
		return enqueueErr
	})
	if err != nil {
		if errors.Is(err, model.ErrNotificationStorageUnavailable) {
			common.ApiErrorMsg(c, "通知中心存储尚未就绪")
			return
		}
		common.SysError("failed to enqueue extension notification event")
		common.ApiErrorMsg(c, "通知事件入队失败，请稍后重试")
		return
	}
	common.ApiSuccess(c, gin.H{
		"status":         result.Status,
		"event_type":     registered.EventType,
		"event_key":      req.EventKey,
		"delivery_count": result.DeliveryCount,
	})
}

func validateExtensionNotificationEventKey(eventKey string) error {
	if eventKey == "" {
		return fmt.Errorf("event_key 不能为空")
	}
	if !utf8.ValidString(eventKey) || utf8.RuneCountInString(eventKey) > maxExtensionNotificationEventKeyRunes || len(eventKey) > 255 {
		return fmt.Errorf("event_key 最多允许 %d 个字符", maxExtensionNotificationEventKeyRunes)
	}
	for _, value := range eventKey {
		if unicode.IsControl(value) {
			return fmt.Errorf("event_key 不能包含控制字符")
		}
	}
	return nil
}

func validateExtensionNotificationPayload(registered extension.RegisteredNotificationEvent, payload map[string]any) (map[string]any, error) {
	if payload == nil {
		payload = map[string]any{}
	}
	if len(payload) > maxExtensionNotificationPayloadFields {
		return nil, fmt.Errorf("payload 最多允许 %d 个字段", maxExtensionNotificationPayloadFields)
	}
	variables := make(map[string]extension.NotificationVariable, len(registered.Event.Variables))
	for _, variable := range registered.Event.Variables {
		variables[variable.Name] = variable
	}
	for name := range payload {
		if _, exists := variables[name]; !exists {
			return nil, fmt.Errorf("payload 字段 %s 未在 manifest 中声明", name)
		}
	}

	result := make(map[string]any, len(variables)+3)
	for _, variable := range registered.Event.Variables {
		value, exists := payload[variable.Name]
		if !exists || value == nil {
			if variable.Required {
				return nil, fmt.Errorf("payload 缺少必填字段 %s", variable.Name)
			}
			result[variable.Name] = emptyNotificationVariableValue(variable.Type)
			continue
		}
		if err := validateExtensionNotificationVariableValue(variable, value); err != nil {
			return nil, err
		}
		result[variable.Name] = value
	}
	return result, nil
}

func emptyNotificationVariableValue(variableType string) any {
	switch variableType {
	case "number":
		return 0
	case "boolean":
		return false
	default:
		return ""
	}
}

func validateExtensionNotificationVariableValue(variable extension.NotificationVariable, value any) error {
	switch variable.Type {
	case "string":
		text, ok := value.(string)
		if !ok {
			return fmt.Errorf("payload 字段 %s 必须是字符串", variable.Name)
		}
		if !utf8.ValidString(text) || utf8.RuneCountInString(text) > maxExtensionNotificationPayloadStringRunes {
			return fmt.Errorf("payload 字段 %s 最多允许 %d 个字符", variable.Name, maxExtensionNotificationPayloadStringRunes)
		}
		for _, character := range text {
			if unicode.IsControl(character) && character != '\n' && character != '\r' && character != '\t' {
				return fmt.Errorf("payload 字段 %s 包含不支持的控制字符", variable.Name)
			}
		}
	case "number":
		number, ok := value.(float64)
		if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
			return fmt.Errorf("payload 字段 %s 必须是数字", variable.Name)
		}
	case "boolean":
		if _, ok := value.(bool); !ok {
			return fmt.Errorf("payload 字段 %s 必须是布尔值", variable.Name)
		}
	default:
		return fmt.Errorf("payload 字段 %s 的类型声明无效", variable.Name)
	}
	return nil
}
