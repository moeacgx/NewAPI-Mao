package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func applyExplicitLogTextFilter(tx *gorm.DB, column string, value string) (*gorm.DB, error) {
	if value == "" {
		return tx, nil
	}
	if strings.Contains(value, "%") {
		condition, pattern, err := buildLogLikeCondition(column, value)
		if err != nil {
			return nil, err
		}
		return tx.Where(condition, pattern), nil
	}
	return tx.Where(column+" = ?", value), nil
}

func buildLogLikeCondition(column string, value string) (string, string, error) {
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		pattern, err := sanitizeClickHouseLikePattern(value)
		if err != nil {
			return "", "", err
		}
		return column + " LIKE ?", pattern, nil
	}

	pattern, err := sanitizeLikePattern(value)
	if err != nil {
		return "", "", err
	}
	return column + " LIKE ? ESCAPE '!'", pattern, nil
}

func sanitizeClickHouseLikePattern(input string) (string, error) {
	input = strings.ReplaceAll(input, `\`, `\\`)
	input = strings.ReplaceAll(input, `_`, `\_`)

	if err := validateLikePattern(input); err != nil {
		return "", err
	}
	return input, nil
}

type Log struct {
	Id                int     `json:"id" gorm:"index:idx_created_at_id,priority:2;index:idx_user_id_id,priority:2"`
	UserId            int     `json:"user_id" gorm:"index;index:idx_user_id_id,priority:1"`
	CreatedAt         int64   `json:"created_at" gorm:"bigint;index:idx_created_at_id,priority:1;index:idx_created_at_type"`
	Type              int     `json:"type" gorm:"index:idx_created_at_type"`
	Content           string  `json:"content"`
	Username          string  `json:"username" gorm:"index;index:index_username_model_name,priority:2;default:''"`
	TokenName         string  `json:"token_name" gorm:"index;default:''"`
	ModelName         string  `json:"model_name" gorm:"index;index:index_username_model_name,priority:1;default:''"`
	Quota             int     `json:"quota" gorm:"default:0"`
	PromptTokens      int     `json:"prompt_tokens" gorm:"default:0"`
	CompletionTokens  int     `json:"completion_tokens" gorm:"default:0"`
	UseTime           int     `json:"use_time" gorm:"default:0"`
	IsStream          bool    `json:"is_stream"`
	ChannelId         int     `json:"channel" gorm:"index"`
	ChannelName       string  `json:"channel_name" gorm:"->"`
	TokenId           int     `json:"token_id" gorm:"default:0;index"`
	Group             string  `json:"group" gorm:"index"`
	GroupName         string  `json:"group_name" gorm:"-"`
	Ip                string  `json:"ip" gorm:"index;default:''"`
	RequestId         string  `json:"request_id,omitempty" gorm:"type:varchar(64);index:idx_logs_request_id;default:''"`
	IdempotencyKey    *string `json:"-" gorm:"type:varchar(191);uniqueIndex:uidx_logs_idempotency_key"`
	UpstreamRequestId string  `json:"upstream_request_id,omitempty" gorm:"type:varchar(128);index:idx_logs_upstream_request_id;default:''"`
	Other             string  `json:"other"`
}

func applyLogGroupNames(logs []*Log, groupNames map[string]string) {
	for _, log := range logs {
		if log == nil {
			continue
		}
		group := strings.TrimSpace(log.Group)
		if group == "" {
			other, _ := common.StrToMap(log.Other)
			if value, ok := other["group"].(string); ok {
				group = strings.TrimSpace(value)
			}
		}
		if group == "" {
			continue
		}
		log.GroupName = FormatGroupDisplayNames(group, groupNames)
	}
}

func hydrateLogGroupNames(logs []*Log) {
	groupNames, err := GetGroupDisplayNameMap()
	if err != nil {
		groupNames = map[string]string{}
	}
	applyLogGroupNames(logs, groupNames)
}

// resolveLogGroupFilterValues 将日志筛选输入解析为可命中的历史标识集合。
// 日志表仍保存字符串 code/alias；无法解析的输入回退为原值，兼容旧数据和旧分组。
func resolveLogGroupFilterValues(group string) ([]string, error) {
	if group == "" {
		return nil, nil
	}
	values, err := ResolveGroupLogIdentifiers(group)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return []string{group}, nil
	}
	if err != nil {
		return nil, err
	}
	if len(values) == 0 {
		return []string{group}, nil
	}
	return values, nil
}

func applyLogGroupFilter(tx *gorm.DB, column string, group string) (*gorm.DB, error) {
	values, err := resolveLogGroupFilterValues(group)
	if err != nil {
		return nil, err
	}
	if len(values) == 0 {
		return tx, nil
	}
	return tx.Where(column+" IN ?", values), nil
}

// don't use iota, avoid change log type value
const (
	LogTypeUnknown = 0
	LogTypeTopup   = 1
	LogTypeConsume = 2
	LogTypeManage  = 3
	LogTypeSystem  = 4
	LogTypeError   = 5
	LogTypeRefund  = 6
	LogTypeLogin   = 7
)

func ensureLogRequestId(log *Log) {
	if log != nil && log.RequestId == "" {
		log.RequestId = common.NewRequestId()
	}
}

func createLog(log *Log) error {
	stripTopupLogIP(log)
	ensureLogRequestId(log)
	return LOG_DB.Create(log).Error
}

func createLogWithID(log *Log) (int, error) {
	stripTopupLogIP(log)
	ensureLogRequestId(log)
	if err := LOG_DB.Create(log).Error; err != nil {
		return 0, err
	}
	return log.Id, nil
}

// stripTopupLogIP 仅保留新订单日志明确标记的下单 IP，历史记录继续脱敏。
func stripTopupLogIP(log *Log) {
	if log == nil || log.Type != LogTypeTopup {
		return
	}
	originalIP := log.Ip
	log.Ip = ""
	if log.Other == "" {
		return
	}
	// 保留金额的原始 JSON 数值，避免 int64 余额经 float64 转换丢失精度。
	var other map[string]json.RawMessage
	if err := common.UnmarshalJsonStr(log.Other, &other); err != nil {
		// 无法解析的历史审计不原样返回，避免通过损坏的 JSON 泄露旧 IP。
		log.Other = ""
		return
	}
	rawAdminInfo, ok := other["admin_info"]
	if !ok {
		return
	}
	var adminInfo map[string]json.RawMessage
	if err := common.Unmarshal(rawAdminInfo, &adminInfo); err != nil {
		delete(other, "admin_info")
	} else {
		var source, requestIP string
		// 新标识只能由订单日志入口生成；不能让旧回调地址因恢复显示而重新暴露。
		if common.Unmarshal(adminInfo["request_ip_source"], &source) == nil && source == "order_request" &&
			common.Unmarshal(adminInfo["request_ip"], &requestIP) == nil &&
			requestIP == originalIP && net.ParseIP(requestIP) != nil {
			log.Ip = requestIP
		}
		changed := false
		for _, key := range []string{"caller_ip", "request_ip", "request_ip_source", "callback_ip", "server_ip"} {
			if log.Ip != "" && (key == "request_ip" || key == "request_ip_source") {
				continue
			}
			if _, exists := adminInfo[key]; exists {
				delete(adminInfo, key)
				changed = true
			}
		}
		if !changed {
			return
		}
		other["admin_info"], _ = common.Marshal(adminInfo)
	}
	data, _ := common.Marshal(other)
	log.Other = string(data)
}

func clickHouseLogOrder(prefix string) string {
	return prefix + "created_at desc, " + prefix + "request_id desc"
}

func assignDisplayLogIds(logs []*Log, startIdx int) {
	for i := range logs {
		logs[i].Id = startIdx + i + 1
	}
}

func formatUserLogs(logs []*Log, startIdx int) {
	hydrateLogGroupNames(logs)
	for i := range logs {
		stripTopupLogIP(logs[i])
		logs[i].ChannelName = ""
		if logs[i].Type == LogTypeManage {
			logs[i].Ip = ""
		}
		var otherMap map[string]interface{}
		otherMap, _ = common.StrToMap(logs[i].Other)
		if otherMap != nil {
			// Remove admin-only debug fields.
			delete(otherMap, "admin_info")
			delete(otherMap, "root_info")
			// Remove operation-audit details (operator/route info), admin-only.
			delete(otherMap, "audit_info")
			delete(otherMap, "is_model_mapped")
			delete(otherMap, "upstream_model_name")
			delete(otherMap, "upstream_response_model_name")
			delete(otherMap, "upstream_error")
			// delete(otherMap, "reject_reason")
			// delete(otherMap, "stream_status")
		}
		logs[i].Other = common.MapToJsonStr(otherMap)
	}
	assignDisplayLogIds(logs, startIdx)
}

func GetLogByTokenId(tokenId int) (logs []*Log, err error) {
	order := "id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("")
	}
	err = LOG_DB.Model(&Log{}).Where("token_id = ?", tokenId).Order(order).Limit(common.MaxRecentItems).Find(&logs).Error
	formatUserLogs(logs, 0)
	return logs, err
}

func RecordLog(userId int, logType int, content string) {
	if logType == LogTypeConsume && !common.LogConsumeEnabled {
		return
	}
	username, _ := GetUsernameById(userId, false)
	log := &Log{
		UserId:    userId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      logType,
		Content:   content,
	}
	err := createLog(log)
	if err != nil {
		common.SysLog("failed to record log: " + err.Error())
	}
}

// RecordLogWithAdminInfo 记录操作日志，并将管理员相关信息存入 Other.admin_info，
func RecordLogWithAdminInfo(userId int, logType int, content string, adminInfo map[string]interface{}) {
	if logType == LogTypeConsume && !common.LogConsumeEnabled {
		return
	}
	username, _ := GetUsernameById(userId, false)
	log := &Log{
		UserId:    userId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      logType,
		Content:   content,
	}
	if len(adminInfo) > 0 {
		other := map[string]interface{}{
			"admin_info": adminInfo,
		}
		log.Other = common.MapToJsonStr(other)
	}
	if err := createLog(log); err != nil {
		common.SysLog("failed to record log: " + err.Error())
	}
}

// buildOpField 构建语言无关的操作描述（写入 Other.op）。
// 前端依据 action(稳定操作标识) + params(结构化参数) 在渲染期用 i18n 本地化展示，
// 因此不在数据库中存储自然语言句子。
func buildOpField(action string, params map[string]interface{}) map[string]interface{} {
	op := map[string]interface{}{
		"action": action,
	}
	if len(params) > 0 {
		op["params"] = params
	}
	return op
}

// RecordLoginLog 记录用户登录成功的审计日志（type=LogTypeLogin）。
// username 由调用方传入（登录流程已持有用户对象），避免额外的数据库查询。
// content 为英文兜底文本（用于导出）；action+params 供前端本地化渲染。
// extra 可携带 login_method、user_agent 等附加信息（普通用户可见）。
func RecordLoginLog(userId int, username string, content string, ip string, action string, params map[string]interface{}, extra map[string]interface{}) {
	other := map[string]interface{}{}
	for k, v := range extra {
		other[k] = v
	}
	other["op"] = buildOpField(action, params)
	log := &Log{
		UserId:    userId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      LogTypeLogin,
		Content:   content,
		Ip:        ip,
		Other:     common.MapToJsonStr(other),
	}
	if err := createLog(log); err != nil {
		common.SysLog("failed to record login log: " + err.Error())
	}
}

// RecordOperationAuditLog 记录管理/高危操作审计日志（type=LogTypeManage）。
// logUserId 为日志归属者，管理审计日志应归属实际操作者；目标资源/用户放入
// action params。username 内部按 logUserId 查询。content 为英文兜底文本（供导出使用）。
// action+params 写入 Other.op，供前端本地化渲染（普通用户可见，不含敏感信息）。
// adminInfo 存放操作者身份（写入 Other.admin_info，普通用户查询时剥离）；
// auditInfo 存放路由/方法/结果等中间件兜底信息（写入 Other.audit_info，普通用户查询时剥离）。
func RecordOperationAuditLog(logUserId int, content string, ip string, action string, params map[string]interface{}, adminInfo map[string]interface{}, auditInfo map[string]interface{}) {
	// ApiPanelWatch 会周期性同步渠道配置；这类同步审计没有排障价值，
	// 只过滤精确的 channel.update，保留创建、删除、启停和其他管理审计。
	if action == "channel.update" {
		return
	}
	username, _ := GetUsernameById(logUserId, false)
	other := map[string]interface{}{
		"op": buildOpField(action, params),
	}
	if len(adminInfo) > 0 {
		other["admin_info"] = adminInfo
	}
	if len(auditInfo) > 0 {
		other["audit_info"] = auditInfo
	}
	log := &Log{
		UserId:    logUserId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      LogTypeManage,
		Content:   content,
		Ip:        ip,
		Other:     common.MapToJsonStr(other),
	}
	if err := createLog(log); err != nil {
		common.SysLog("failed to record operation audit log: " + err.Error())
	}
}

// TopupLogDetails 是充值成功审计日志的稳定字段契约。
// 余额快照只允许由同一充值事务在完成额度更新后显式标记，避免失败或重复回调伪造快照。
type TopupLogDetails struct {
	PaymentMethod         string
	CallbackPaymentMethod string
	TradeNo               string
	RequestIP             string
	BalanceBefore         int64
	BalanceAfter          int64
	CreditedQuota         int64
	PaidAmountCNY         float64
	HasBalanceSnapshot    bool
	HasPaidAmountSnapshot bool
}

// RecordTopupLogWithDetails 记录充值成功日志及管理员专用审计字段。
func RecordTopupLogWithDetails(userId int, content string, details TopupLogDetails) {
	username, _ := GetUsernameById(userId, false)
	adminInfo := map[string]interface{}{
		"node_name":               common.NodeName,
		"payment_method":          details.PaymentMethod,
		"callback_payment_method": details.CallbackPaymentMethod,
		"version":                 common.Version,
	}
	if tradeNo := strings.TrimSpace(details.TradeNo); tradeNo != "" {
		adminInfo["trade_no"] = tradeNo
	}
	requestIP := ""
	if strings.TrimSpace(details.TradeNo) != "" && net.ParseIP(details.RequestIP) != nil {
		needRecordIP := common.ForceRecordLogIpEnabled
		if !needRecordIP {
			if settings, err := GetUserSetting(userId, false); err == nil {
				needRecordIP = settings.RecordIpLog
			}
		}
		if needRecordIP {
			requestIP = details.RequestIP
			adminInfo["request_ip"] = requestIP
			adminInfo["request_ip_source"] = "order_request"
		}
	}
	if details.HasBalanceSnapshot {
		adminInfo["balance_before"] = details.BalanceBefore
		adminInfo["credited_quota"] = details.CreditedQuota
		adminInfo["balance_after"] = details.BalanceAfter
	}
	if details.HasPaidAmountSnapshot {
		adminInfo["paid_amount_cny"] = details.PaidAmountCNY
	}
	other := map[string]interface{}{
		"admin_info": adminInfo,
	}
	log := &Log{
		UserId:    userId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      LogTypeTopup,
		Content:   content,
		Ip:        requestIP,
		Other:     common.MapToJsonStr(other),
	}
	if err := createLog(log); err != nil {
		common.SysLog("failed to record topup log: " + err.Error())
	}
}

// RecordTopupLog 保留非订单充值日志调用方的基础审计行为。
func RecordTopupLog(userId int, content string, paymentMethod string, callbackPaymentMethod string) {
	RecordTopupLogWithDetails(userId, content, TopupLogDetails{
		PaymentMethod:         paymentMethod,
		CallbackPaymentMethod: callbackPaymentMethod,
	})
}

// RecordTopupOrderLog 记录成功订单的完整充值审计快照。
func RecordTopupOrderLog(topUp *TopUp, content string, callbackPaymentMethod string) {
	if topUp == nil {
		return
	}
	paidAmountCNY := topUp.PaidAmountCNY
	if paidAmountCNY <= 0 {
		paidAmount := invoiceOrderPaidAmount(topUp.Money, topUp.ActualMoney, topUp.PromoCodeId)
		provider := invoiceOrderPaymentProvider(topUp.PaymentProvider, topUp.PaymentMethod)
		paidAmountCNY = invoiceOrderAmountCNY(paidAmount, provider)
	}
	RecordTopupLogWithDetails(topUp.UserId, content, TopupLogDetails{
		PaymentMethod:         topUp.PaymentMethod,
		CallbackPaymentMethod: callbackPaymentMethod,
		TradeNo:               topUp.TradeNo,
		RequestIP:             topUp.RequestIP,
		BalanceBefore:         topUp.BalanceBefore,
		BalanceAfter:          topUp.BalanceAfter,
		CreditedQuota:         topUp.CreditedQuota,
		PaidAmountCNY:         paidAmountCNY,
		HasBalanceSnapshot:    topUp.HasBalanceSnapshot,
		HasPaidAmountSnapshot: true,
	})
}

func RecordErrorLog(c *gin.Context, userId int, channelId int, modelName string, tokenName string, content string, tokenId int, useTimeSeconds int,
	isStream bool, group string, other map[string]interface{}) {
	logger.LogInfo(c, fmt.Sprintf("record error log: userId=%d, channelId=%d, modelName=%s, tokenName=%s, content=%s", userId, channelId, modelName, tokenName, common.LocalLogPreview(content)))
	username := c.GetString("username")
	requestId := c.GetString(common.RequestIdKey)
	upstreamRequestId := c.GetString(common.UpstreamRequestIdKey)
	otherStr := common.MapToJsonStr(other)
	needRecordIp := common.ForceRecordLogIpEnabled
	if !needRecordIp {
		if settingMap, err := GetUserSetting(userId, false); err == nil {
			needRecordIp = settingMap.RecordIpLog
		}
	}
	log := &Log{
		UserId:           userId,
		Username:         username,
		CreatedAt:        common.GetTimestamp(),
		Type:             LogTypeError,
		Content:          content,
		PromptTokens:     0,
		CompletionTokens: 0,
		TokenName:        tokenName,
		ModelName:        modelName,
		Quota:            0,
		ChannelId:        channelId,
		TokenId:          tokenId,
		UseTime:          useTimeSeconds,
		IsStream:         isStream,
		Group:            group,
		Ip: func() string {
			if needRecordIp {
				return c.ClientIP()
			}
			return ""
		}(),
		RequestId:         requestId,
		UpstreamRequestId: upstreamRequestId,
		Other:             otherStr,
	}
	err := createLog(log)
	if err != nil {
		logger.LogError(c, "failed to record log: "+err.Error())
	}
}

type RecordConsumeLogParams struct {
	LogType          int                    `json:"-"`
	ChannelId        int                    `json:"channel_id"`
	PromptTokens     int                    `json:"prompt_tokens"`
	CompletionTokens int                    `json:"completion_tokens"`
	ModelName        string                 `json:"model_name"`
	TokenName        string                 `json:"token_name"`
	Quota            int                    `json:"quota"`
	Content          string                 `json:"content"`
	TokenId          int                    `json:"token_id"`
	UseTimeSeconds   int                    `json:"use_time_seconds"`
	IsStream         bool                   `json:"is_stream"`
	Group            string                 `json:"group"`
	Other            map[string]interface{} `json:"other"`
}

func RecordConsumeLog(c *gin.Context, userId int, params RecordConsumeLogParams) int {
	logType := params.LogType
	if logType == LogTypeUnknown {
		logType = LogTypeConsume
	}
	if logType == LogTypeConsume && !common.LogConsumeEnabled {
		return 0
	}
	logger.LogInfo(c, fmt.Sprintf("record consume log: userId=%d, params=%s", userId, common.GetJsonString(params)))
	username := c.GetString("username")
	requestId := c.GetString(common.RequestIdKey)
	upstreamRequestId := c.GetString(common.UpstreamRequestIdKey)
	createdAt := common.GetTimestamp()
	otherStr := common.MapToJsonStr(params.Other)
	needRecordIp := common.ForceRecordLogIpEnabled
	if !needRecordIp {
		if settingMap, err := GetUserSetting(userId, false); err == nil {
			needRecordIp = settingMap.RecordIpLog
		}
	}
	log := &Log{
		UserId:           userId,
		Username:         username,
		CreatedAt:        createdAt,
		Type:             logType,
		Content:          params.Content,
		PromptTokens:     params.PromptTokens,
		CompletionTokens: params.CompletionTokens,
		TokenName:        params.TokenName,
		ModelName:        params.ModelName,
		Quota:            params.Quota,
		ChannelId:        params.ChannelId,
		TokenId:          params.TokenId,
		UseTime:          params.UseTimeSeconds,
		IsStream:         params.IsStream,
		Group:            params.Group,
		Ip: func() string {
			if needRecordIp {
				return c.ClientIP()
			}
			return ""
		}(),
		RequestId:         requestId,
		UpstreamRequestId: upstreamRequestId,
		Other:             otherStr,
	}
	logID, err := createLogWithID(log)
	if err != nil {
		logger.LogError(c, "failed to record log: "+err.Error())
	}
	if logType == LogTypeConsume && common.DataExportEnabled {
		LogQuotaData(QuotaDataLogParams{
			UserID:    userId,
			Username:  username,
			ModelName: params.ModelName,
			Quota:     params.Quota,
			CreatedAt: createdAt,
			TokenUsed: params.PromptTokens + params.CompletionTokens,
			UseGroup:  params.Group,
			TokenID:   params.TokenId,
			ChannelID: params.ChannelId,
			NodeName:  common.NodeName,
		})
	}
	return logID
}

type RecordTaskBillingLogParams struct {
	UserId    int
	LogType   int
	Content   string
	ChannelId int
	ModelName string
	Quota     int
	TokenId   int
	Group     string
	Other     map[string]interface{}
	NodeName  string // 任务发起节点；为空时回退当前节点
	RequestId string // durable task request ID for idempotent reconciliation
}

func buildTaskBillingLog(params RecordTaskBillingLogParams) *Log {
	username, _ := GetUsernameById(params.UserId, false)
	tokenName := ""
	if params.TokenId > 0 {
		if token, err := GetTokenById(params.TokenId); err == nil {
			tokenName = token.Name
		}
	}
	log := &Log{
		UserId: params.UserId, Username: username, CreatedAt: common.GetTimestamp(),
		Type: params.LogType, Content: params.Content, TokenName: tokenName,
		ModelName: params.ModelName, Quota: params.Quota, ChannelId: params.ChannelId,
		TokenId: params.TokenId, Group: params.Group, RequestId: params.RequestId,
		Other: common.MapToJsonStr(params.Other),
	}
	if params.LogType == LogTypeRefund && params.RequestId != "" {
		key := "task-refund:" + params.RequestId
		log.IdempotencyKey = &key
	}
	return log
}

func RecordTaskBillingLog(params RecordTaskBillingLogParams) {
	if params.LogType == LogTypeConsume && !common.LogConsumeEnabled {
		return
	}
	log := buildTaskBillingLog(params)
	if err := createLog(log); err != nil {
		common.SysLog("failed to record task billing log: " + err.Error())
	}
	if params.LogType == LogTypeConsume && common.DataExportEnabled {
		nodeName := params.NodeName
		if nodeName == "" {
			nodeName = common.NodeName
		}
		LogQuotaData(QuotaDataLogParams{
			UserID: params.UserId, Username: log.Username, ModelName: params.ModelName,
			Quota: params.Quota, CreatedAt: log.CreatedAt, UseGroup: params.Group,
			TokenID: params.TokenId, ChannelID: params.ChannelId, NodeName: nodeName,
		})
	}
}

func recordTaskBillingLogOnceWithDB(db *gorm.DB, log *Log) error {
	if db == nil || log == nil || log.RequestId == "" || log.IdempotencyKey == nil || *log.IdempotencyKey == "" {
		return errors.New("task billing log persistence is invalid")
	}
	if db.Dialector != nil && db.Dialector.Name() == "clickhouse" {
		// The main Task marker is the durable single-writer fence. MergeTree has
		// no relational unique key, so do exactly one plain insert without a
		// preflight lookup that could encourage an ambiguous retry.
		return db.Create(log).Error
	}
	// Recognize both current deterministic keys and refund rows written before
	// the additive idempotency-key migration.
	var count int64
	if err := db.Model(&Log{}).
		Where("idempotency_key = ? OR (request_id = ? AND type = ?)", *log.IdempotencyKey, log.RequestId, log.Type).
		Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "idempotency_key"}},
		DoNothing: true,
	}).Create(log).Error
}

func GetAllLogs(logType int, startTimestamp int64, endTimestamp int64, modelName string, username string, tokenName string, startIdx int, num int, channel int, group string, requestId string, upstreamRequestId string, options ...LogQueryOptions) (logs []*Log, total int64, err error) {
	return GetAllLogsByUserID(logType, startTimestamp, endTimestamp, modelName, username, 0, tokenName, startIdx, num, channel, group, requestId, upstreamRequestId, options...)
}

func GetAllLogsByUserID(logType int, startTimestamp int64, endTimestamp int64, modelName string, username string, userId int, tokenName string, startIdx int, num int, channel int, group string, requestId string, upstreamRequestId string, options ...LogQueryOptions) (logs []*Log, total int64, err error) {
	query, cancel, err := logQueryContext(options)
	if err != nil {
		return nil, 0, err
	}
	defer cancel()
	var tx *gorm.DB
	if logType == LogTypeUnknown {
		tx = LOG_DB
	} else {
		tx = LOG_DB.Where("logs.type = ?", logType)
	}

	tx = tx.WithContext(query.Context)

	if tx, err = applyExplicitLogTextFilter(tx, "logs.model_name", modelName); err != nil {
		return nil, 0, err
	}
	if userId != 0 {
		tx = tx.Where("logs.user_id = ?", userId)
	} else if tx, err = applyExplicitLogTextFilter(tx, "logs.username", username); err != nil {
		return nil, 0, err
	}
	if tokenName != "" {
		tx = tx.Where("logs.token_name = ?", tokenName)
	}
	if requestId != "" {
		tx = tx.Where("logs.request_id = ?", requestId)
	}
	if upstreamRequestId != "" {
		tx = tx.Where("logs.upstream_request_id = ?", upstreamRequestId)
	}
	if startTimestamp != 0 {
		tx = tx.Where("logs.created_at >= ?", startTimestamp)
	}
	if endTimestamp != 0 {
		tx = tx.Where("logs.created_at <= ?", endTimestamp)
	}
	if channel != 0 {
		tx = tx.Where("logs.channel_id = ?", channel)
	}
	if tx, err = applyLogGroupFilter(tx, "logs."+logGroupCol, group); err != nil {
		return nil, 0, err
	}
	order := "logs.created_at desc, logs.id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("logs.")
	}
	if query.Skill == "used" {
		logs, total, err = getSkillFilteredLogs(tx, order, startIdx, num)
	} else {
		err = tx.Model(&Log{}).Count(&total).Error
		if err != nil {
			return nil, 0, err
		}
		err = tx.Order(order).Limit(num).Offset(startIdx).Find(&logs).Error
	}
	if err != nil {
		return nil, 0, err
	}
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		assignDisplayLogIds(logs, startIdx)
	}

	channelIds := types.NewSet[int]()
	for _, log := range logs {
		stripTopupLogIP(log)
		if log.ChannelId != 0 {
			channelIds.Add(log.ChannelId)
		}
	}

	if channelIds.Len() > 0 {
		var channels []struct {
			Id   int    `gorm:"column:id"`
			Name string `gorm:"column:name"`
		}
		if common.MemoryCacheEnabled {
			// Cache get channel
			for _, channelId := range channelIds.Items() {
				if cacheChannel, err := CacheGetChannel(channelId); err == nil {
					channels = append(channels, struct {
						Id   int    `gorm:"column:id"`
						Name string `gorm:"column:name"`
					}{
						Id:   channelId,
						Name: cacheChannel.Name,
					})
				}
			}
		} else {
			// Bulk query channels from DB
			if err = DB.Table("channels").Select("id, name").Where("id IN ?", channelIds.Items()).Find(&channels).Error; err != nil {
				return logs, total, err
			}
		}
		channelMap := make(map[int]string, len(channels))
		for _, channel := range channels {
			channelMap[channel.Id] = channel.Name
		}
		for i := range logs {
			logs[i].ChannelName = channelMap[logs[i].ChannelId]
		}
	}
	hydrateLogGroupNames(logs)

	return logs, total, err
}

const logSearchCountLimit = 10000

func GetUserLogs(userId int, logType int, startTimestamp int64, endTimestamp int64, modelName string, tokenName string, startIdx int, num int, group string, requestId string, upstreamRequestId string, options ...LogQueryOptions) (logs []*Log, total int64, err error) {
	query, cancel, err := logQueryContext(options)
	if err != nil {
		return nil, 0, err
	}
	defer cancel()
	var tx *gorm.DB
	if logType == LogTypeUnknown {
		tx = LOG_DB.Where("logs.user_id = ?", userId)
	} else {
		tx = LOG_DB.Where("logs.user_id = ? and logs.type = ?", userId, logType)
	}

	tx = tx.WithContext(query.Context)

	if tx, err = applyExplicitLogTextFilter(tx, "logs.model_name", modelName); err != nil {
		return nil, 0, err
	}
	if tokenName != "" {
		tx = tx.Where("logs.token_name = ?", tokenName)
	}
	if requestId != "" {
		tx = tx.Where("logs.request_id = ?", requestId)
	}
	if upstreamRequestId != "" {
		tx = tx.Where("logs.upstream_request_id = ?", upstreamRequestId)
	}
	if startTimestamp != 0 {
		tx = tx.Where("logs.created_at >= ?", startTimestamp)
	}
	if endTimestamp != 0 {
		tx = tx.Where("logs.created_at <= ?", endTimestamp)
	}
	if tx, err = applyLogGroupFilter(tx, "logs."+logGroupCol, group); err != nil {
		return nil, 0, err
	}
	order := "logs.id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("logs.")
	}
	if query.Skill == "used" {
		logs, total, err = getSkillFilteredLogs(tx, order, startIdx, num)
	} else {
		err = tx.Model(&Log{}).Limit(logSearchCountLimit).Count(&total).Error
		if err != nil {
			common.SysError("failed to count user logs: " + err.Error())
			return nil, 0, errors.New("查询日志失败")
		}
		err = tx.Order(order).Limit(num).Offset(startIdx).Find(&logs).Error
	}
	if err != nil {
		common.SysError("failed to search user logs: " + err.Error())
		return nil, 0, errors.New("查询日志失败")
	}

	formatUserLogs(logs, startIdx)
	return logs, total, err
}

type Stat struct {
	Quota int `json:"quota"`
	Rpm   int `json:"rpm"`
	Tpm   int `json:"tpm"`
}

func SumUsedQuota(logType int, startTimestamp int64, endTimestamp int64, modelName string, username string, tokenName string, channel int, group string, options ...LogQueryOptions) (stat Stat, err error) {
	return SumUsedQuotaByUserID(logType, startTimestamp, endTimestamp, modelName, username, 0, tokenName, channel, group, options...)
}

func SumUsedQuotaByUserID(logType int, startTimestamp int64, endTimestamp int64, modelName string, username string, userId int, tokenName string, channel int, group string, options ...LogQueryOptions) (stat Stat, err error) {
	query, cancel, err := logQueryContext(options)
	if err != nil {
		return stat, err
	}
	defer cancel()
	tx := LOG_DB.WithContext(query.Context).Table("logs").Select("COALESCE(sum(quota), 0) quota")

	// 为rpm和tpm创建单独的查询
	rpmTpmQuery := LOG_DB.WithContext(query.Context).Table("logs").Select("count(*) rpm, COALESCE(sum(prompt_tokens), 0) + COALESCE(sum(completion_tokens), 0) tpm")

	if userId != 0 {
		tx = tx.Where("user_id = ?", userId)
		rpmTpmQuery = rpmTpmQuery.Where("user_id = ?", userId)
	} else {
		if tx, err = applyExplicitLogTextFilter(tx, "username", username); err != nil {
			return stat, err
		}
		if rpmTpmQuery, err = applyExplicitLogTextFilter(rpmTpmQuery, "username", username); err != nil {
			return stat, err
		}
	}
	if tokenName != "" {
		tx = tx.Where("token_name = ?", tokenName)
		rpmTpmQuery = rpmTpmQuery.Where("token_name = ?", tokenName)
	}
	if startTimestamp != 0 {
		tx = tx.Where("created_at >= ?", startTimestamp)
	}
	if endTimestamp != 0 {
		tx = tx.Where("created_at <= ?", endTimestamp)
	}
	if tx, err = applyExplicitLogTextFilter(tx, "model_name", modelName); err != nil {
		return stat, err
	}
	if rpmTpmQuery, err = applyExplicitLogTextFilter(rpmTpmQuery, "model_name", modelName); err != nil {
		return stat, err
	}
	if channel != 0 {
		tx = tx.Where("channel_id = ?", channel)
		rpmTpmQuery = rpmTpmQuery.Where("channel_id = ?", channel)
	}
	groupValues, err := resolveLogGroupFilterValues(group)
	if err != nil {
		return stat, err
	}
	if len(groupValues) > 0 {
		tx = tx.Where(logGroupCol+" IN ?", groupValues)
		rpmTpmQuery = rpmTpmQuery.Where(logGroupCol+" IN ?", groupValues)
	}

	tx = tx.Where("type = ?", LogTypeConsume)
	rpmTpmQuery = rpmTpmQuery.Where("type = ?", LogTypeConsume)

	// 只统计最近60秒的rpm和tpm
	rpmTpmQuery = rpmTpmQuery.Where("created_at >= ?", time.Now().Add(-60*time.Second).Unix())

	if query.Skill == "used" {
		return sumSkillFilteredLogs(tx, rpmTpmQuery)
	}

	// 执行查询
	if err := tx.Scan(&stat).Error; err != nil {
		common.SysError("failed to query log stat: " + err.Error())
		return stat, errors.New("查询统计数据失败")
	}
	if err := rpmTpmQuery.Scan(&stat).Error; err != nil {
		common.SysError("failed to query rpm/tpm stat: " + err.Error())
		return stat, errors.New("查询统计数据失败")
	}

	return stat, nil
}

func SumUsedToken(logType int, startTimestamp int64, endTimestamp int64, modelName string, username string, tokenName string) (token int) {
	tx := LOG_DB.Table("logs").Select("COALESCE(sum(prompt_tokens), 0) + COALESCE(sum(completion_tokens), 0)")
	if username != "" {
		tx = tx.Where("username = ?", username)
	}
	if tokenName != "" {
		tx = tx.Where("token_name = ?", tokenName)
	}
	if startTimestamp != 0 {
		tx = tx.Where("created_at >= ?", startTimestamp)
	}
	if endTimestamp != 0 {
		tx = tx.Where("created_at <= ?", endTimestamp)
	}
	if modelName != "" {
		tx = tx.Where("model_name = ?", modelName)
	}
	tx.Where("type = ?", LogTypeConsume).Scan(&token)
	return token
}

// LogFilter is the usage-log search shared by the log list and the log export.
// Username, Channel, and UserId are administrator filters. Skill is available to all users.
type LogFilter struct {
	Type              int
	StartTimestamp    int64
	EndTimestamp      int64
	ModelName         string
	Username          string
	TokenName         string
	Channel           int
	Group             string
	RequestId         string
	UpstreamRequestId string
	Skill             string
	UserId            int
}

func (f LogFilter) Apply(tx *gorm.DB) (*gorm.DB, error) {
	var err error
	if f.Type != LogTypeUnknown {
		tx = tx.Where("logs.type = ?", f.Type)
	}
	if tx, err = applyExplicitLogTextFilter(tx, "logs.model_name", f.ModelName); err != nil {
		return nil, err
	}
	if tx, err = applyExplicitLogTextFilter(tx, "logs.username", f.Username); err != nil {
		return nil, err
	}
	if f.TokenName != "" {
		tx = tx.Where("logs.token_name = ?", f.TokenName)
	}
	if f.RequestId != "" {
		tx = tx.Where("logs.request_id = ?", f.RequestId)
	}
	if f.UpstreamRequestId != "" {
		tx = tx.Where("logs.upstream_request_id = ?", f.UpstreamRequestId)
	}
	if f.StartTimestamp != 0 {
		tx = tx.Where("logs.created_at >= ?", f.StartTimestamp)
	}
	if f.EndTimestamp != 0 {
		tx = tx.Where("logs.created_at <= ?", f.EndTimestamp)
	}
	if f.Channel != 0 {
		tx = tx.Where("logs.channel_id = ?", f.Channel)
	}
	if f.Group != "" {
		tx = tx.Where("logs."+logGroupCol+" = ?", f.Group)
	}
	if f.Skill != "" {
		if f.Skill == "used" {
			tx = tx.Where("logs.skill != '' AND logs.skill IS NOT NULL")
		} else {
			tx = tx.Where("logs.skill = ?", f.Skill)
		}
	}
	if f.UserId != 0 {
		tx = tx.Where("logs.user_id = ?", f.UserId)
	}
	return tx, nil
}

// StreamAllLogs calls fn with each log matching filter, newest first, as an
// administrator with role sees it. Rows are read one at a time, so an export
// never holds the whole result in memory.
func StreamAllLogs(ctx context.Context, filter LogFilter, role int, fn func(*Log) error) error {
	tx, err := filter.Apply(LOG_DB.WithContext(ctx))
	if err != nil {
		return err
	}
	channelNames := make(map[int]string)
	return streamLogs(tx, "logs.created_at desc, logs.id desc", func(log *Log) error {
		stripTopupLogIP(log)
		if log.ChannelId != 0 {
			name, ok := channelNames[log.ChannelId]
			if !ok {
				if channel, err := CacheGetChannel(log.ChannelId); err == nil {
					name = channel.Name
				}
				channelNames[log.ChannelId] = name
			}
			log.ChannelName = name
		}
		// Apply role-based filtering
		if role < common.RoleRootUser {
			var otherMap map[string]interface{}
			otherMap, _ = common.StrToMap(log.Other)
			if otherMap != nil {
				delete(otherMap, "root_info")
				if role < common.RoleAdminUser {
					delete(otherMap, "admin_info")
					delete(otherMap, "audit_info")
				}
			}
			log.Other = common.MapToJsonStr(otherMap)
		}
		return fn(log)
	})
}

// StreamUserLogs is StreamAllLogs for one user's own logs, shaped like the
// user log list.
func StreamUserLogs(ctx context.Context, userId int, filter LogFilter, fn func(*Log) error) error {
	tx, err := filter.Apply(LOG_DB.WithContext(ctx).Where("logs.user_id = ?", userId))
	if err != nil {
		return err
	}
	count := 0
	return streamLogs(tx, "logs.id desc", func(log *Log) error {
		count++
		log.Id = count
		stripTopupLogIP(log)
		log.ChannelName = ""
		if log.Type == LogTypeManage {
			log.Ip = ""
		}
		var otherMap map[string]interface{}
		otherMap, _ = common.StrToMap(log.Other)
		if otherMap != nil {
			// Remove admin-only debug fields.
			delete(otherMap, "admin_info")
			delete(otherMap, "root_info")
			delete(otherMap, "audit_info")
			delete(otherMap, "is_model_mapped")
			delete(otherMap, "upstream_model_name")
			delete(otherMap, "upstream_response_model_name")
			delete(otherMap, "upstream_error")
		}
		log.Other = common.MapToJsonStr(otherMap)
		return fn(log)
	})
}

func streamLogs(tx *gorm.DB, order string, fn func(*Log) error) error {
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("logs.")
	}
	rows, err := tx.Model(&Log{}).Order(order).Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var log Log
		if err := LOG_DB.ScanRows(rows, &log); err != nil {
			return err
		}
		if err := fn(&log); err != nil {
			return err
		}
	}
	return rows.Err()
}

func CountOldLog(ctx context.Context, targetTimestamp int64) (int64, error) {
	var total int64
	if err := LOG_DB.WithContext(ctx).Model(&Log{}).Where("created_at < ?", targetTimestamp).Count(&total).Error; err != nil {
		return 0, err
	}
	return total, nil
}

func DeleteOldLogBatch(ctx context.Context, targetTimestamp int64, limit int) (int64, error) {
	if limit <= 0 {
		limit = 100
	}
	if nil != ctx.Err() {
		return 0, ctx.Err()
	}

	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		// ClickHouse DELETE is a heavy mutation that rewrites data parts, so
		// per-batch mutations would be pathologically slow. Remove all matching
		// rows in a single synchronous mutation regardless of limit; the reported
		// count lets the caller's progress loop complete in one pass.
		total, err := CountOldLog(ctx, targetTimestamp)
		if err != nil {
			return 0, err
		}
		if total == 0 {
			return 0, nil
		}
		if err := LOG_DB.WithContext(ctx).Exec(
			"ALTER TABLE logs DELETE WHERE created_at < ? SETTINGS mutations_sync = 1",
			targetTimestamp,
		).Error; err != nil {
			return 0, err
		}
		return total, nil
	}

	result := LOG_DB.WithContext(ctx).Where("created_at < ?", targetTimestamp).Limit(limit).Delete(&Log{})
	if nil != result.Error {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}
