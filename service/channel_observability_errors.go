package service

import (
	"database/sql"
	"time"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
)

func channelErrorReportOptions(query ChannelObservabilityQuery) (model.ChannelErrorAggregateQuery, dto.ChannelAnalyticsMeta, error) {
	if err := ensureChannelAnalyticsAvailable(); err != nil {
		return model.ChannelErrorAggregateQuery{}, dto.ChannelAnalyticsMeta{}, err
	}
	selected := channelAnalyticsFailureFilter(query.ChannelAnalyticsQuery)
	selected.Classification = "classified"
	base := selected
	base.Fingerprint, base.IssueType, base.Search, base.Classification = "", "", "", ""
	base.Outcomes, base.ErrorStages, base.FailureOwners = nil, nil, nil
	base.UpstreamStatusCodes, base.ClientStatusCodes = nil, nil
	attempts := channelObservabilityAttemptFilter(query.ChannelAnalyticsQuery)
	options := model.ChannelErrorAggregateQuery{Selected: selected, Base: base, Attempts: attempts, Upstream: query.ModelDimension == "upstream",
		View: query.View, SortBy: query.SortBy, SortOrder: query.SortOrder, Limit: query.PageSize, Offset: (query.Page - 1) * query.PageSize}
	meta, err := channelAnalyticsMeta(query.ChannelAnalyticsQuery, attempts, true)
	return options, meta, err
}

func channelErrorReportCoverage(db *gorm.DB, query ChannelObservabilityQuery, options model.ChannelErrorAggregateQuery, meta dto.ChannelAnalyticsMeta) (dto.ChannelErrorCoverage, bool, error) {
	settings := channelMetricsEffectiveSetting()
	coverage := dto.ChannelErrorCoverage{Source: "failure_events", RangeStartTimestamp: query.StartTimestamp, RangeEndTimestamp: query.EndTimestamp,
		DetailRetentionStartTimestamp: time.Unix(meta.GeneratedAt, 0).AddDate(0, 0, -settings.FailureRetentionDays).Unix(), Reasons: []string{}}
	records, err := model.CountChannelErrorCoverage(db, options.Base)
	if err != nil {
		return coverage, false, err
	}
	coverage.RecordedFailureCount = records.RecordedCount
	coverage.ClassifiedFailureCount = records.ClassifiedCount
	coverage.UnclassifiedFailureCount = records.RecordedCount - records.ClassifiedCount
	metricCounts, err := model.CountChannelAttemptCoverage(db, options.Attempts)
	if err != nil {
		return coverage, false, err
	}
	useAttemptCounts := false
	if !channelObservabilityMetricReliable(meta, options.Attempts, settings) || metricCounts.AttemptCount <= 0 ||
		len(meta.UncoveredChannelTypes) > 0 ||
		meta.ReliableFromTs == 0 || query.StartTimestamp < meta.ReliableFromTs {
		coverage.Reasons = append(coverage.Reasons, "attempts_unverified")
	} else {
		useAttemptCounts = true
		coverage.TerminalFailureCount = &metricCounts.FailureCount
		if records.RecordedCount <= metricCounts.FailureCount {
			coverage.CoverageRate = ratioPointer(records.RecordedCount, metricCounts.FailureCount)
		}
	}
	if query.StartTimestamp < coverage.DetailRetentionStartTimestamp {
		coverage.Reasons = append(coverage.Reasons, "failure_retention")
	}
	grace := int64(settings.FlushIntervalSeconds) * 2
	quality, err := model.GetChannelMetricDataQuality(db, query.StartTimestamp, query.EndTimestamp+grace)
	if err != nil {
		return coverage, false, err
	}
	if query.EndTimestamp > meta.GeneratedAt-grace {
		coverage.Reasons = append(coverage.Reasons, "window_pending_flush")
	}
	if metricCounts.V2Count != metricCounts.AttemptCount || records.ClassifiedCount != records.RecordedCount {
		coverage.Reasons = append(coverage.Reasons, "mixed_classification_coverage")
	}
	if records.LimitedCount > 0 {
		coverage.Reasons = append(coverage.Reasons, "fingerprint_cardinality_limit")
	}
	if records.ClassifiedCount != metricCounts.FailureCount {
		coverage.Reasons = append(coverage.Reasons, "failure_count_mismatch")
	}
	if quality.DroppedFailureEventCount > 0 {
		coverage.Reasons = append(coverage.Reasons, "dropped_failure_events")
	}
	if quality.DroppedMetricEventCount > 0 || quality.InvalidSampleCount > 0 || quality.DimensionOverflowCount > 0 || quality.DimensionHashCollisionCount > 0 {
		coverage.Reasons = append(coverage.Reasons, "metric_collection_gap")
	}
	if len(coverage.Reasons) == 0 && records.RecordedCount > 0 {
		matched, err := model.ReconcileChannelFailureDimensions(db, options, query.BucketSeconds)
		if err != nil {
			return coverage, false, err
		}
		if !matched {
			coverage.Reasons = append(coverage.Reasons, "failure_dimension_mismatch")
		}
	}
	coverage.Complete = len(coverage.Reasons) == 0
	return coverage, useAttemptCounts, nil
}

func GetChannelErrorReport(query ChannelObservabilityQuery, byIssue bool) (dto.ChannelErrorsResponse, error) {
	options, meta, err := channelErrorReportOptions(query)
	if err != nil {
		return dto.ChannelErrorsResponse{}, err
	}
	db := query.logDB()
	var coverage dto.ChannelErrorCoverage
	var rows []model.ChannelErrorAggregateRow
	var total int64
	err = db.Transaction(func(tx *gorm.DB) error {
		var err error
		coverage, options.UseAttemptCounts, err = channelErrorReportCoverage(tx, query, options, meta)
		if err != nil {
			return err
		}
		options.Complete = coverage.Complete
		options.ByIssue = byIssue
		options.Base.Classification = "classified"
		if byIssue {
			options.Base.Classification = "typed"
			options.Selected.Classification = "typed"
		}
		rows, total, err = model.QueryChannelErrors(tx, options)
		return err
	}, channelErrorReportTxOptions(db))
	if err != nil {
		return dto.ChannelErrorsResponse{}, err
	}
	groups := channelAnalyticsGroupDisplayNames()
	channelIDs := make(map[int]struct{})
	for _, row := range rows {
		if row.ChannelID > 0 {
			channelIDs[row.ChannelID] = struct{}{}
		}
	}
	channels, err := channelObservabilityChannels(channelIDs)
	if err != nil {
		return dto.ChannelErrorsResponse{}, err
	}
	minimum := int64(channelMetricsEffectiveSetting().HealthMinimumSamples)
	items := make([]dto.ChannelErrorItem, 0, len(rows))
	for _, row := range rows {
		item := dto.ChannelErrorItem{
			ChannelObservabilityIdentity: channelObservabilityIdentity(row.ChannelPerformanceIdentity, groups),
			Fingerprint:                  row.Fingerprint, IssueType: row.IssueType, ErrorCode: row.ErrorCode, ChannelId: row.ChannelID, ChannelName: row.ChannelName, ChannelType: row.ChannelType,
			ErrorStage: row.ErrorStage, FailureOwner: row.FailureOwner, Outcome: row.Outcome, StreamEndReason: row.StreamEndReason,
			UpstreamStatusPresent: row.UpstreamStatusPresent, UpstreamStatusCode: row.UpstreamStatusCode, ErrorSummary: row.ErrorSummary,
			Count: row.Count, FirstSeenAt: row.FirstSeenAt, LastSeenAt: row.LastSeenAt, FailureDenominator: coverage.TerminalFailureCount,
			ErrorDenominator: &row.ErrorDenominator, AttemptDenominator: row.AttemptDenominator, ErrorShare: ratioPointer(row.Count, row.ErrorDenominator),
			LowSample: row.AttemptDenominator == nil || *row.AttemptDenominator < minimum,
		}
		if channel := channels[row.ChannelID]; channel.Id > 0 {
			item.ChannelName, item.ChannelType = channel.Name, channel.Type
		}
		if coverage.Complete {
			item.FailureShare = ratioPointer(row.Count, *coverage.TerminalFailureCount)
			if row.AttemptDenominator != nil && row.Count <= *row.AttemptDenominator {
				item.ChannelIncidenceRate = ratioPointer(row.Count, *row.AttemptDenominator)
			}
		}
		items = append(items, item)
	}
	response := dto.ChannelErrorsResponse{ChannelObservabilityPage: channelObservabilityPage(query.ChannelAnalyticsQuery, meta, items, total), Coverage: coverage}
	if query.View == "matrix" {
		response.MatrixAxis = &dto.ChannelErrorMatrixAxis{Kind: "fingerprint_channel", Offset: options.Offset, Total: total}
	}
	return response, nil
}

func GetChannelErrorTrend(query ChannelObservabilityQuery) (dto.ChannelErrorTrendResponse, error) {
	options, meta, err := channelErrorReportOptions(query)
	if err != nil {
		return dto.ChannelErrorTrendResponse{}, err
	}
	db := query.logDB()
	var coverage dto.ChannelErrorCoverage
	var rows []model.ChannelErrorTrendRow
	err = db.Transaction(func(tx *gorm.DB) error {
		var err error
		coverage, _, err = channelErrorReportCoverage(tx, query, options, meta)
		if err != nil {
			return err
		}
		rows, err = model.QueryChannelErrorTrend(tx, options.Selected, query.BucketSeconds)
		return err
	}, channelErrorReportTxOptions(db))
	if err != nil {
		return dto.ChannelErrorTrendResponse{}, err
	}
	points := make([]dto.ChannelErrorTrendPoint, 0, len(rows))
	for _, row := range rows {
		points = append(points, dto.ChannelErrorTrendPoint{BucketTs: row.BucketTs, Count: row.Count})
	}
	return dto.ChannelErrorTrendResponse{ChannelObservabilityWindow: channelObservabilityWindow(query.ChannelAnalyticsQuery), Points: points, Coverage: coverage, Meta: meta}, nil
}

func channelErrorReportTxOptions(db *gorm.DB) *sql.TxOptions {
	if db.Dialector.Name() == "sqlite" {
		return nil
	}
	return &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true}
}
