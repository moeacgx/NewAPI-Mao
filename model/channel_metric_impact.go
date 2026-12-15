package model

import (
	"strconv"

	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"gorm.io/gorm"
)

// 超出组合数上限时要求缩小范围，避免返回截断的榜单。
const ImpactLimit = 50000

type ImpactStatus struct {
	StatusPresent bool  `json:"status_present"`
	StatusCode    int   `json:"status_code"`
	Count         int64 `json:"count"`
}

// 状态分布与样本使用同一套事件条件，保留无 HTTP 响应和未知状态的区别。
func ChannelImpactStatuses(db *gorm.DB, filter ChannelFailureEventFilter, client bool) ([]ImpactStatus, error) {
	q, err := applyChannelFailureEventFilter(db.Model(&ChannelFailureEvent{}), filter)
	if err != nil {
		return nil, err
	}
	prefix := "upstream_status_"
	if client {
		prefix = "client_status_"
	}
	var rows []ImpactStatus
	err = q.Select(prefix + "present AS status_present, " + prefix + "code AS status_code, COUNT(*) AS count").Group(prefix + "present, " + prefix + "code").Order("count DESC, status_code ASC").Scan(&rows).Error
	return rows, err
}

// 按创建时刻拆分复用标识的历史记录，精确筛选时在分页和聚合前排除旧身份。
func applyImpactGroupDates(q *gorm.DB, column string, dates map[string]int64) *gorm.DB {
	for hash, from := range dates {
		q = q.Where("(group_hash <> ? OR "+column+" >= ?)", hash, from)
	}
	return q
}

func impactIdentityPartition(q *gorm.DB, column string, dates map[string]int64) (*gorm.DB, string) {
	if len(dates) == 0 {
		return q, ""
	}
	// 在子查询中命名分区，兼容三种数据库对 GROUP BY 表达式和占位符的处理。
	expr := "CASE "
	args := make([]any, 0, len(dates)*2)
	for hash, from := range dates {
		expr += "WHEN group_hash = ? AND " + column + " < ? THEN 1 "
		args = append(args, hash, from)
	}
	source := q.Select("*, "+expr+"ELSE 0 END AS prior_identity", args...)
	return q.Session(&gorm.Session{NewDB: true}).Table("(?) AS scoped", source), ", prior_identity"
}

func ChannelImpactMetrics(db *gorm.DB, options ChannelPerformanceQuery, starts []int64, dates map[string]int64) ([]ChannelPerformanceRow, error) {
	q, err := applyChannelMetricBucketFilter(db.Model(&ChannelMetricBucket{}), options.Display)
	if err != nil {
		return nil, err
	}
	q = applyChannelPerformanceScopes(q, options)
	q, partition := impactIdentityPartition(q, "bucket_ts", dates)
	prefix := "requested_model"
	if !options.Requested {
		prefix = "upstream_model"
	}
	// 服务端生成的非重叠时间段按起点降序匹配。
	band := "CASE "
	for _, start := range starts {
		s := strconv.FormatInt(start, 10)
		band += "WHEN bucket_ts >= " + s + " THEN " + s + " "
	}
	band += "ELSE 0 END"
	cols := "MIN(bucket_ts) AS first_bucket, group_hash, MIN(" + channelMetricQuotedGroupColumn(db) + ") AS group_code, " + prefix + "_hash AS model_hash, MIN(" + prefix + ") AS model_name, channel_id, MAX(channel_name_snapshot) AS channel_name, stream, " + band + ` AS bucket_ts,
 SUM(event_count) AS attempts, SUM(quality_eligible_count) AS quality_eligible, SUM(quality_success_count) AS quality_success,
 SUM(observability_v2_count) AS v2_attempts, SUM(success_count) AS successes,
 SUM(generation_candidate_count) AS candidates, SUM(generation_sample_count) AS generation_samples,
 SUM(generation_output_tokens) AS generation_tokens, SUM(generation_duration_ms) AS generation_ms,
 SUM(real_ttft_count) AS real_ttft_samples, SUM(real_ttft_sum_ms) AS real_ttft_ms,
 SUM(usage_sample_count) AS usage_samples, SUM(cache_usage_input) AS cache_usage_input, SUM(cache_usage_output) AS cache_usage_output, SUM(cache_usage_write) AS cache_usage_write,
 SUM(cache_usage_paired_input) AS cache_usage_paired_input, SUM(cache_usage_paired_read) AS cache_usage_paired_read,
 SUM(cache_usage_input_count) AS cache_usage_input_count, SUM(cache_usage_output_count) AS cache_usage_output_count, SUM(cache_usage_write_count) AS cache_usage_write_count, SUM(cache_usage_pair_count) AS cache_usage_pair_count`
	var rows []ChannelPerformanceRow
	err = q.Select(cols).Group("group_hash, " + prefix + "_hash, channel_id, stream, " + band + partition).Limit(ImpactLimit + 1).Scan(&rows).Error
	return rows, err
}

type ImpactFailure struct {
	ChannelErrorAggregateRow `gorm:"embedded"`
	QualityEligible          bool
	LastSeen                 int64
	FirstSeen                int64
}

func CountUnattributedChannelFailures(db *gorm.DB, filter ChannelFailureEventFilter) (int64, error) {
	filter.ExactGroupHashes = nil
	filter.GroupValidFrom = nil
	filter.ImpactScope = nil
	filter.Groups = nil
	filter.GroupHashes = nil
	q, err := applyChannelFailureEventFilter(db.Model(&ChannelFailureEvent{}), filter)
	if err != nil {
		return 0, err
	}
	var count int64
	err = q.Where("group_hash = '' OR group_hash = ?", channelmetrics.SHA256String("__other__")).Count(&count).Error
	return count, err
}

func ChannelImpactFailures(db *gorm.DB, filter ChannelFailureEventFilter, options ChannelPerformanceQuery, fingerprints bool, dates map[string]int64) ([]ImpactFailure, error) {
	q, err := applyChannelFailureEventFilter(db.Model(&ChannelFailureEvent{}), filter)
	if err != nil {
		return nil, err
	}
	prefix := "requested_model"
	if !options.Requested {
		prefix = "upstream_model"
	}
	cols := "group_hash, MIN(" + channelMetricQuotedGroupColumn(db) + ") AS group_code, " + prefix + "_hash AS model_hash, MIN(" + prefix + ") AS model_name, channel_id, MAX(channel_name_snapshot) AS channel_name, quality_eligible, issue_type, COUNT(*) AS count, MAX(created_at) AS last_seen, MIN(created_at) AS first_seen"
	q, partition := impactIdentityPartition(q, "created_at", dates)
	keys := "group_hash, " + prefix + "_hash, channel_id, quality_eligible, issue_type" + partition
	if fingerprints {
		cols += ", fingerprint, MIN(safe_error_template) AS error_summary"
		keys += ", fingerprint"
	}
	var rows []ImpactFailure
	err = q.Select(cols).Group(keys).Limit(ImpactLimit + 1).Scan(&rows).Error
	return rows, err
}
