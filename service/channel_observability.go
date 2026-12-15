package service

import (
	"context"
	"encoding/hex"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"github.com/QuantumNous/new-api/setting/channel_metrics_setting"
	"gorm.io/gorm"
)

const (
	ChannelObservabilityImpact     = "impact"
	ChannelObservabilityModels     = "model-performance"
	ChannelObservabilityHealth     = "health"
	ChannelObservabilityTrend      = "performance-trend"
	ChannelObservabilityIssues     = "issues"
	ChannelObservabilityErrors     = "errors"
	ChannelObservabilityErrorTrend = "error-trend"
)

var channelHealthLevels = [...]string{"insufficient_data", "normal", "attention", "abnormal"}

type ChannelObservabilityQuery struct {
	dto.ChannelAnalyticsQuery
	Context                      context.Context
	View                         string
	Impact                       impactOptions
	HealthLevel                  int
	ChannelPage, ChannelPageSize int
	HealthWindow                 dto.ChannelHealthWindow
}

func parseChannelObservabilityErrorFilters(query *dto.ChannelAnalyticsQuery, values url.Values) error {
	query.Search = strings.TrimSpace(values.Get("q"))
	query.Fingerprint = strings.ToLower(strings.TrimSpace(values.Get("fingerprint")))
	query.IssueType = strings.TrimSpace(values.Get("issue_type"))
	query.Classification = strings.TrimSpace(values.Get("classification"))
	if len(query.Search) > 191 {
		return invalidChannelAnalyticsQuery("q 不能超过 191 字节")
	}
	if query.Fingerprint != "" {
		if _, err := hex.DecodeString(query.Fingerprint); err != nil || len(query.Fingerprint) != 64 {
			return invalidChannelAnalyticsQuery("fingerprint 必须是 64 位十六进制指纹")
		}
	}
	if query.IssueType != "" && channelMetricErrorLabels[query.IssueType] == "" {
		return invalidChannelAnalyticsQuery("未知 issue_type")
	}
	if query.Classification != "" && query.Classification != "classified" && query.Classification != "unclassified" {
		return invalidChannelAnalyticsQuery("classification 仅支持 classified 或 unclassified")
	}
	return nil
}

func ParseChannelObservabilityQuery(values url.Values, endpoint string) (ChannelObservabilityQuery, error) {
	return parseChannelObservabilityQueryAt(values, endpoint, time.Now().Unix())
}

func parseChannelObservabilityQueryAt(values url.Values, endpoint string, now int64) (ChannelObservabilityQuery, error) {
	settings := channelMetricsEffectiveSetting()
	seconds := int64(settings.BucketSeconds)
	if endpoint == ChannelObservabilityImpact {
		return parseImpact(values, now)
	}
	end, err := parseOptionalPositiveInt64(values.Get("end_timestamp"), now, "end_timestamp")
	if err != nil {
		return ChannelObservabilityQuery{}, err
	}
	end = min(end, now)
	healthEnd := floorTimestamp(end, seconds)
	healthStart := floorTimestamp(healthEnd-int64(settings.HealthWindowMinutes)*60, seconds)
	params := values
	if endpoint == ChannelObservabilityModels && values.Get("closed") == "1" {
		// 模型详情和榜单进入失败页时使用同一对已闭合的桶边界。
		stableEnd := floorTimestamp(now-int64(settings.FlushIntervalSeconds)*2, seconds)
		end = min(stableEnd, floorTimestamp(end, seconds))
		start, parseErr := parseOptionalPositiveInt64(values.Get("start_timestamp"), end-86400, "start_timestamp")
		if parseErr != nil {
			return ChannelObservabilityQuery{}, parseErr
		}
		params = make(url.Values, len(values)+2)
		for key, value := range values {
			params[key] = value
		}
		params.Set("start_timestamp", strconv.FormatInt(max(start, ceilTimestamp(now-int64(settings.RetentionDays)*86400, seconds)), 10))
		params.Set("end_timestamp", strconv.FormatInt(end, 10))
	}
	errorReport := endpoint == ChannelObservabilityIssues || endpoint == ChannelObservabilityErrors || endpoint == ChannelObservabilityErrorTrend
	if endpoint == ChannelObservabilityHealth || (errorReport && values.Get("end_timestamp") == "") {
		params = make(url.Values, len(values)+2)
		for key, value := range values {
			params[key] = value
		}
		if errorReport {
			stableEnd := floorTimestamp(now-int64(settings.FlushIntervalSeconds)*2, seconds)
			params.Set("end_timestamp", strconv.FormatInt(stableEnd, 10))
		} else {
			params.Set("end_timestamp", strconv.FormatInt(healthEnd, 10))
		}
		if endpoint == ChannelObservabilityHealth && params.Get("start_timestamp") == "" {
			params.Set("start_timestamp", strconv.FormatInt(healthStart, 10))
		}
	}
	retentionDays := settings.RetentionDays
	if errorReport {
		retentionDays = settings.FailureRetentionDays
	}
	base, err := parseChannelAnalyticsQueryAt(params, retentionDays, now)
	if err != nil {
		return ChannelObservabilityQuery{}, err
	}
	if base.EndTimestamp-base.StartTimestamp > 31*86400 || (base.EndTimestamp-base.StartTimestamp)/base.BucketSeconds > 20000 {
		return ChannelObservabilityQuery{}, invalidChannelAnalyticsQuery("查询最多支持 31 天及 20000 个时间桶，请缩小范围")
	}
	if base.MetricScope != "" && base.MetricScope != string(channelmetrics.ScopeChannelAttempt) {
		return ChannelObservabilityQuery{}, invalidChannelAnalyticsQuery("仅支持 channel_attempt")
	}
	if err := parseChannelObservabilityErrorFilters(&base, values); err != nil {
		return ChannelObservabilityQuery{}, err
	}
	if !errorReport && (len(base.ClientStatusCodes)+len(base.UpstreamStatusCodes)+len(base.Outcomes)+len(base.FailureOwners)+len(base.ErrorStages) > 0 || base.Fingerprint != "" || base.IssueType != "" || base.Classification != "") {
		return ChannelObservabilityQuery{}, invalidChannelAnalyticsQuery("性能和健康查询仅接受流量维度筛选")
	}
	if endpoint == ChannelObservabilityTrend {
		modelHashes := base.RequestedModelHash
		if base.ModelDimension == "upstream" {
			modelHashes = base.UpstreamModelHash
		}
		if len(modelHashes) != 1 {
			return ChannelObservabilityQuery{}, invalidChannelAnalyticsQuery("性能趋势需要一个精确模型或模型哈希")
		}
	}
	query := ChannelObservabilityQuery{ChannelAnalyticsQuery: base, HealthLevel: -1, ChannelPage: 1, ChannelPageSize: 30}
	if endpoint == ChannelObservabilityHealth {
		healthStart = base.StartTimestamp
	}
	query.HealthWindow = dto.ChannelHealthWindow{
		CurrentStart: healthStart, CurrentEnd: healthEnd,
		BaselineStart: floorTimestamp(healthStart-int64(settings.HealthBaselineHours)*3600, seconds), BaselineEnd: healthStart,
	}
	if level := strings.TrimSpace(values.Get("health_level")); level != "" {
		for index, name := range channelHealthLevels {
			if level == name {
				query.HealthLevel = index
			}
		}
		if query.HealthLevel < 0 || (endpoint != ChannelObservabilityModels && endpoint != ChannelObservabilityHealth) {
			return ChannelObservabilityQuery{}, invalidChannelAnalyticsQuery("不支持该 health_level 筛选")
		}
	}
	for _, field := range []struct {
		name   string
		target *int
		max    int
	}{
		{"channel_page", &query.ChannelPage, channelAnalyticsMaxPage},
		{"channel_page_size", &query.ChannelPageSize, 100},
	} {
		if raw := params.Get(field.name); raw != "" {
			value, err := strconv.Atoi(raw)
			if err != nil || value < 1 || value > field.max {
				return ChannelObservabilityQuery{}, invalidChannelAnalyticsQuery("%s 不在允许范围", field.name)
			}
			*field.target = value
		}
	}
	if errorReport {
		query.View = strings.TrimSpace(values.Get("view"))
		if query.View == "" {
			query.View = "errors"
			if endpoint == ChannelObservabilityIssues {
				query.View = "types"
			}
		}
		validView := query.View == "channels" || query.View == "models" ||
			endpoint == ChannelObservabilityIssues && query.View == "types" ||
			endpoint != ChannelObservabilityIssues && (query.View == "errors" || query.View == "matrix")
		if !validView || query.Classification == "unclassified" {
			return ChannelObservabilityQuery{}, invalidChannelAnalyticsQuery("不支持的报错聚合视角，未分类记录请使用 failures")
		}
		switch query.SortBy {
		case "", "count", "channel_incidence_rate", "last_seen_at", "first_seen_at":
		default:
			return ChannelObservabilityQuery{}, invalidChannelAnalyticsQuery("不支持的报错排序")
		}
	} else {
		switch query.SortBy {
		case "", "stream_tps", "nonstream_tps", "output_tokens", "attempt_success_rate", "avg_ttft_ms", "request_count", "channel_name", "health_level":
		default:
			return ChannelObservabilityQuery{}, invalidChannelAnalyticsQuery("不支持的性能排序")
		}
	}
	return query, nil
}

func (query ChannelObservabilityQuery) logDB() *gorm.DB {
	if query.Context == nil {
		return model.LOG_DB
	}
	return model.LOG_DB.WithContext(query.Context)
}

func channelObservabilityWindow(query dto.ChannelAnalyticsQuery) dto.ChannelObservabilityWindow {
	return dto.ChannelObservabilityWindow{StartTimestamp: query.StartTimestamp, EndTimestamp: query.EndTimestamp}
}

func channelObservabilityPage[Item any](query dto.ChannelAnalyticsQuery, meta dto.ChannelAnalyticsMeta, items []Item, total int64) dto.ChannelObservabilityPage[Item] {
	return dto.ChannelObservabilityPage[Item]{ChannelObservabilityWindow: channelObservabilityWindow(query), Items: items, Total: total, Page: query.Page, PageSize: query.PageSize, Meta: meta}
}

func channelObservabilityAttemptFilter(query dto.ChannelAnalyticsQuery) model.ChannelMetricBucketFilter {
	filter := channelAnalyticsMetricFilter(query, string(channelmetrics.ScopeChannelAttempt))
	filter.Outcomes, filter.ErrorStages, filter.FailureOwners = nil, nil, nil
	filter.ClientStatusCodes, filter.UpstreamStatusCodes = nil, nil
	return filter
}

func channelObservabilityMetricReliable(meta dto.ChannelAnalyticsMeta, filter model.ChannelMetricBucketFilter, settings channel_metrics_setting.ChannelMetricsSetting) bool {
	if meta.GeneratedAt <= 0 || filter.StartTs < meta.GeneratedAt-int64(settings.RetentionDays)*86400 ||
		meta.DroppedMetricEventCount > 0 || meta.DimensionOverflowCount > 0 || meta.DimensionHashCollisionCount > 0 || meta.InvalidSampleCount > 0 ||
		meta.RuntimePendingBatchCount > 0 || meta.RuntimeLastFlushErrorAt > meta.LastFlushedAt {
		return false
	}
	return len(filter.DataOrigins) == 1 && filter.DataOrigins[0] == string(channelmetrics.DataOriginLive)
}

func channelObservabilityIdentity(row model.ChannelPerformanceIdentity, groupNames map[string]string) dto.ChannelObservabilityIdentity {
	return dto.ChannelObservabilityIdentity{Group: row.GroupCode, GroupName: model.FormatGroupDisplayNames(row.GroupCode, groupNames), Model: row.ModelName, ModelName: row.ModelName, ModelHash: row.ModelHash}
}
