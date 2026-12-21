package model

import (
	"strconv"

	"gorm.io/gorm"
)

type ChannelErrorAggregateQuery struct {
	Selected, Base    ChannelFailureEventFilter
	Attempts          ChannelMetricBucketFilter
	UseAttemptCounts  bool
	Complete          bool
	ByIssue           bool
	Upstream          bool
	View              string
	SortBy, SortOrder string
	Limit, Offset     int
}

type ChannelErrorAggregateRow struct {
	ChannelPerformanceIdentity
	Fingerprint           string
	IssueType             string
	ErrorCode             string
	ChannelID             int
	ChannelName           string
	ChannelType           int
	ErrorStage            string
	FailureOwner          string
	Outcome               string
	StreamEndReason       string
	UpstreamStatusPresent bool
	UpstreamStatusCode    int
	ErrorSummary          string
	Count                 int64
	FirstSeenAt           int64
	LastSeenAt            int64
	ErrorDenominator      int64
	AttemptDenominator    *int64
}

type ChannelErrorCoverageCounts struct {
	RecordedCount   int64
	ClassifiedCount int64
	LimitedCount    int64
}

type ChannelAttemptCoverageCounts struct {
	AttemptCount int64
	FailureCount int64
	V2Count      int64
}

type ChannelErrorTrendRow struct {
	BucketTs int64
	Count    int64
}

func ReconcileChannelFailureDimensions(db *gorm.DB, options ChannelErrorAggregateQuery, bucketSeconds int64) (bool, error) {
	if bucketSeconds <= 0 {
		return false, ErrChannelMetricInvalidBatch
	}
	metrics, err := applyChannelMetricBucketFilter(db.Model(&ChannelMetricBucket{}), options.Attempts)
	if err != nil {
		return false, err
	}
	records, err := applyChannelFailureEventFilter(db.Model(&ChannelFailureEvent{}), options.Base)
	if err != nil {
		return false, err
	}
	keys := "channel_id, group_hash, requested_model_hash, upstream_model_hash, stream, traffic_source, data_origin"
	metrics = metrics.Select("bucket_ts, " + keys + ", SUM(event_count - success_count) AS delta").Where("event_count > success_count").Group("bucket_ts, " + keys)
	bucket := "created_at - (created_at % " + strconv.FormatInt(bucketSeconds, 10) + ")"
	records = records.Select(bucket + " AS bucket_ts, " + keys + ", -COUNT(*) AS delta").Group(bucket + ", " + keys)
	deltas := db.Raw("SELECT * FROM (?) AS metric_dims UNION ALL SELECT * FROM (?) AS failure_dims", metrics, records)
	grouped := db.Table("(?) AS deltas", deltas).Select("1 AS mismatch").Group("bucket_ts, " + keys).Having("SUM(delta) <> 0")
	var mismatches int64
	err = db.Table("(?) AS mismatched", grouped.Limit(1)).Count(&mismatches).Error
	return mismatches == 0, err
}

func CountChannelErrorCoverage(db *gorm.DB, filter ChannelFailureEventFilter) (ChannelErrorCoverageCounts, error) {
	query, err := applyChannelFailureEventFilter(db.Model(&ChannelFailureEvent{}), filter)
	if err != nil {
		return ChannelErrorCoverageCounts{}, err
	}
	var counts ChannelErrorCoverageCounts
	err = query.Select("COUNT(*) AS recorded_count, COALESCE(SUM(CASE WHEN fingerprint <> '' THEN 1 ELSE 0 END), 0) AS classified_count, COALESCE(SUM(CASE WHEN classification_limited THEN 1 ELSE 0 END), 0) AS limited_count").Scan(&counts).Error
	return counts, err
}

func CountChannelAttemptCoverage(db *gorm.DB, filter ChannelMetricBucketFilter) (ChannelAttemptCoverageCounts, error) {
	query, err := applyChannelMetricBucketFilter(db.Model(&ChannelMetricBucket{}), filter)
	if err != nil {
		return ChannelAttemptCoverageCounts{}, err
	}
	var counts ChannelAttemptCoverageCounts
	err = query.Select("COALESCE(SUM(event_count), 0) AS attempt_count, COALESCE(SUM(event_count - success_count), 0) AS failure_count, COALESCE(SUM(observability_v2_count), 0) AS v2_count").Scan(&counts).Error
	return counts, err
}

func QueryChannelErrors(db *gorm.DB, options ChannelErrorAggregateQuery) ([]ChannelErrorAggregateRow, int64, error) {
	selected, err := applyChannelFailureEventFilter(db.Model(&ChannelFailureEvent{}), options.Selected)
	if err != nil {
		return nil, 0, err
	}
	base, err := applyChannelFailureEventFilter(db.Model(&ChannelFailureEvent{}), options.Base)
	if err != nil {
		return nil, 0, err
	}
	identity := "fingerprint"
	if options.ByIssue {
		identity = "issue_type"
	}
	modelColumn := "requested_model"
	if options.Upstream {
		modelColumn = "upstream_model"
	}
	byChannel := options.View == "channels" || options.View == "matrix"
	byModel := options.View == "models"
	dimensions := identity
	columns := identity + " AS error_key, MIN(issue_type) AS issue_type, COUNT(*) AS count, MIN(created_at) AS first_seen_at, MAX(created_at) AS last_seen_at"
	if !options.ByIssue {
		columns += ", fingerprint, MIN(error_code) AS error_code, MIN(error_stage) AS error_stage, MIN(failure_owner) AS failure_owner, " +
			"MIN(outcome) AS outcome, MIN(stream_end_reason) AS stream_end_reason, MAX(CASE WHEN upstream_status_present THEN 1 ELSE 0 END) AS upstream_status_present, " +
			"MAX(upstream_status_code) AS upstream_status_code, MIN(safe_error_template) AS error_summary"
	}
	if byChannel {
		dimensions += ", channel_id"
		columns += ", channel_id, MAX(channel_name_snapshot) AS channel_name, MAX(channel_type) AS channel_type"
	}
	if byModel {
		dimensions += ", group_hash, " + modelColumn + "_hash"
		columns += ", group_hash, " + modelColumn + "_hash AS model_hash, MIN(" + modelColumn + ") AS model_name, MIN(" + channelMetricQuotedGroupColumn(db) + ") AS group_code"
	}
	selected = selected.Select(columns).Group(dimensions)
	query := db.Table("(?) AS selected_errors", selected)
	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	base = base.Select(identity + " AS error_key, COUNT(*) AS error_denominator").Group(identity)
	query = query.Joins("JOIN (?) AS recorded_totals ON selected_errors.error_key = recorded_totals.error_key", base)
	selects := "selected_errors.*, recorded_totals.error_denominator"
	if options.UseAttemptCounts && (byChannel || len(options.Attempts.ChannelIds) == 1) {
		attempts, err := applyChannelMetricBucketFilter(db.Model(&ChannelMetricBucket{}), options.Attempts)
		if err != nil {
			return nil, 0, err
		}
		attemptsColumns := "channel_id, SUM(event_count) AS attempt_denominator"
		attemptsGroup := "channel_id"
		join := "ON selected_errors.channel_id = attempt_totals.channel_id"
		if !byChannel {
			join = "ON 1 = 1"
		}
		if byModel {
			attemptsColumns += ", group_hash, " + modelColumn + "_hash AS model_hash"
			attemptsGroup += ", group_hash, " + modelColumn + "_hash"
			join += " AND selected_errors.group_hash = attempt_totals.group_hash AND selected_errors.model_hash = attempt_totals.model_hash"
		}
		attempts = attempts.Select(attemptsColumns).Group(attemptsGroup)
		query = query.Joins("LEFT JOIN (?) AS attempt_totals "+join, attempts)
		selects += ", attempt_totals.attempt_denominator"
	}
	order := "selected_errors.count"
	switch options.SortBy {
	case "last_seen_at", "first_seen_at":
		order = "selected_errors." + options.SortBy
	case "channel_incidence_rate":
		if options.Complete && options.UseAttemptCounts && (byChannel || len(options.Attempts.ChannelIds) == 1) {
			order = "1.0 * selected_errors.count / NULLIF(attempt_totals.attempt_denominator, 0)"
			query = query.Order("CASE WHEN (" + order + ") IS NULL THEN 1 ELSE 0 END")
		}
	}
	direction := " DESC"
	if options.SortOrder == "asc" {
		direction = " ASC"
	}
	query = query.Order(order + direction).Order("selected_errors.error_key ASC")
	if byChannel {
		query = query.Order("selected_errors.channel_id ASC")
	}
	if byModel {
		query = query.Order("selected_errors.group_hash ASC, selected_errors.model_hash ASC")
	}
	rows := make([]ChannelErrorAggregateRow, 0)
	err = query.Select(selects).Limit(options.Limit).Offset(options.Offset).Scan(&rows).Error
	return rows, total, err
}

func QueryChannelErrorTrend(db *gorm.DB, filter ChannelFailureEventFilter, bucketSeconds int64) ([]ChannelErrorTrendRow, error) {
	if bucketSeconds <= 0 {
		return nil, ErrChannelMetricInvalidBatch
	}
	query, err := applyChannelFailureEventFilter(db.Model(&ChannelFailureEvent{}), filter)
	if err != nil {
		return nil, err
	}
	bucket := "created_at - (created_at % " + strconv.FormatInt(bucketSeconds, 10) + ")"
	rows := make([]ChannelErrorTrendRow, 0)
	err = query.Select(bucket + " AS bucket_ts, COUNT(*) AS count").Group(bucket).Order("bucket_ts ASC").Scan(&rows).Error
	return rows, err
}
