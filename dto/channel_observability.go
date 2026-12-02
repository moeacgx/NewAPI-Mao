package dto

type ChannelObservabilityWindow struct {
	StartTimestamp int64 `json:"start_timestamp"`
	EndTimestamp   int64 `json:"end_timestamp"`
}

type ChannelHealthWindow struct {
	CurrentStart  int64 `json:"current_start_timestamp"`
	CurrentEnd    int64 `json:"current_end_timestamp"`
	BaselineStart int64 `json:"baseline_start_timestamp"`
	BaselineEnd   int64 `json:"baseline_end_timestamp"`
}

type ChannelObservabilityIdentity struct {
	Group     string `json:"group"`
	GroupName string `json:"group_name"`
	Model     string `json:"model"`
	ModelHash string `json:"model_hash"`
	ModelName string `json:"model_name"`
}

type ChannelHealthReason struct {
	ChannelObservabilityIdentity
	Code                   string   `json:"code"`
	Metric                 string   `json:"metric"`
	Level                  string   `json:"level"`
	Stream                 bool     `json:"stream"`
	CurrentValue           *float64 `json:"current_value"`
	BaselineValue          *float64 `json:"baseline_value"`
	CurrentSamples         int64    `json:"current_samples"`
	BaselineSamples        int64    `json:"baseline_samples"`
	CurrentCoverage        *float64 `json:"current_coverage"`
	BaselineCoverage       *float64 `json:"baseline_coverage"`
	Threshold              *float64 `json:"threshold"`
	MinimumCurrentValue    float64  `json:"minimum_current_value,omitempty"`
	MinimumCurrentSamples  int      `json:"minimum_current_samples"`
	MinimumBaselineSamples int      `json:"minimum_baseline_samples"`
	MinimumCoverage        float64  `json:"minimum_coverage"`
}

type ChannelPerformanceItem struct {
	ChannelId                 int                   `json:"channel_id"`
	ChannelName               string                `json:"channel_name"`
	ChannelType               int                   `json:"channel_type"`
	Stream                    bool                  `json:"stream"`
	ChannelAttemptCount       int64                 `json:"channel_attempt_count"`
	FailureCount              int64                 `json:"failure_count"`
	QualityEligibleCount      int64                 `json:"quality_eligible_count"`
	QualitySuccessCount       int64                 `json:"quality_success_count"`
	ChannelQualitySuccessRate *float64              `json:"channel_quality_success_rate"`
	AttemptSuccessRate        *float64              `json:"attempt_success_rate"`
	UsageSampleCount          int64                 `json:"usage_sample_count"`
	OutputTokens              int64                 `json:"output_tokens"`
	StreamTps                 *float64              `json:"stream_tps"`
	NonstreamTps              *float64              `json:"nonstream_tps"`
	GenerationSampleCount     int64                 `json:"generation_sample_count"`
	GenerationCandidateCount  int64                 `json:"generation_candidate_count"`
	GenerationOutputTokens    int64                 `json:"generation_output_tokens"`
	GenerationDurationMs      int64                 `json:"generation_duration_ms"`
	GenerationCoverage        *float64              `json:"generation_coverage"`
	GenerationExclusions      map[string]int64      `json:"generation_exclusions"`
	TtftSampleCount           int64                 `json:"ttft_sample_count"`
	TtftCoverage              *float64              `json:"ttft_coverage"`
	AvgTtftMs                 *float64              `json:"avg_ttft_ms"`
	SpeedRankEligible         bool                  `json:"speed_rank_eligible"`
	HealthLevel               string                `json:"health_level"`
	HealthReasons             []ChannelHealthReason `json:"health_reasons"`
}

type ChannelModelPerformanceItem struct {
	ChannelObservabilityIdentity
	ChannelTotal    int64                    `json:"channel_total"`
	ChannelPage     int                      `json:"channel_page"`
	ChannelPageSize int                      `json:"channel_page_size"`
	Channels        []ChannelPerformanceItem `json:"channels"`
}

type ChannelPerformanceTrendPoint struct {
	ChannelObservabilityIdentity
	ChannelPerformanceItem
	BucketTs int64 `json:"bucket_ts"`
}

type ChannelHealthItem struct {
	ChannelId           int                   `json:"channel_id"`
	ChannelName         string                `json:"channel_name"`
	ChannelType         int                   `json:"channel_type"`
	HealthLevel         string                `json:"health_level"`
	HealthReasons       []ChannelHealthReason `json:"health_reasons"`
	ChannelAttemptCount int64                 `json:"channel_attempt_count"`
	AffectedModelCount  int64                 `json:"affected_model_count"`
}

type ChannelObservabilityPage[Item any] struct {
	ChannelObservabilityWindow
	Items    []Item               `json:"items"`
	Total    int64                `json:"total"`
	Page     int                  `json:"page"`
	PageSize int                  `json:"page_size"`
	Meta     ChannelAnalyticsMeta `json:"meta"`
}

type ChannelModelPerformanceResponse struct {
	ChannelObservabilityPage[ChannelModelPerformanceItem]
	HealthWindow ChannelHealthWindow `json:"health_window"`
}

type ChannelHealthResponse struct {
	ChannelObservabilityPage[ChannelHealthItem]
	HealthWindow  ChannelHealthWindow `json:"health_window"`
	LevelCounts   map[string]int64    `json:"level_counts"`
	BaselineStart int64               `json:"baseline_start_timestamp"`
	BaselineEnd   int64               `json:"baseline_end_timestamp"`
}

type ChannelPerformanceTrendResponse struct {
	ChannelObservabilityWindow
	Points   []ChannelPerformanceTrendPoint `json:"points"`
	Total    int64                          `json:"total"`
	Page     int                            `json:"page"`
	PageSize int                            `json:"page_size"`
	Meta     ChannelAnalyticsMeta           `json:"meta"`
}

type ChannelErrorCoverage struct {
	Source                        string   `json:"source"`
	Complete                      bool     `json:"complete"`
	RecordedFailureCount          int64    `json:"recorded_failure_count"`
	TerminalFailureCount          *int64   `json:"terminal_failure_count"`
	ClassifiedFailureCount        int64    `json:"classified_failure_count"`
	UnclassifiedFailureCount      int64    `json:"unclassified_failure_count"`
	CoverageRate                  *float64 `json:"coverage_rate"`
	RangeStartTimestamp           int64    `json:"range_start_timestamp"`
	RangeEndTimestamp             int64    `json:"range_end_timestamp"`
	DetailRetentionStartTimestamp int64    `json:"detail_retention_start_timestamp"`
	Reasons                       []string `json:"reasons"`
}

type ChannelErrorMatrixAxis struct {
	Kind   string `json:"kind"`
	Offset int    `json:"offset"`
	Total  int64  `json:"total"`
}

type ChannelErrorItem struct {
	ChannelObservabilityIdentity
	Fingerprint           string   `json:"fingerprint"`
	IssueType             string   `json:"issue_type"`
	ErrorCode             string   `json:"error_code"`
	ChannelId             int      `json:"channel_id,omitempty"`
	ChannelName           string   `json:"channel_name,omitempty"`
	ChannelType           int      `json:"channel_type,omitempty"`
	ErrorStage            string   `json:"error_stage"`
	FailureOwner          string   `json:"failure_owner"`
	Outcome               string   `json:"outcome"`
	StreamEndReason       string   `json:"stream_end_reason"`
	UpstreamStatusPresent bool     `json:"upstream_status_present"`
	UpstreamStatusCode    int      `json:"upstream_status_code"`
	ErrorSummary          string   `json:"error_summary"`
	Count                 int64    `json:"count"`
	FirstSeenAt           int64    `json:"first_seen_at"`
	LastSeenAt            int64    `json:"last_seen_at"`
	FailureDenominator    *int64   `json:"failure_denominator"`
	ErrorDenominator      *int64   `json:"error_denominator"`
	AttemptDenominator    *int64   `json:"attempt_denominator"`
	FailureShare          *float64 `json:"failure_share"`
	ErrorShare            *float64 `json:"error_share"`
	ChannelIncidenceRate  *float64 `json:"channel_incidence_rate"`
	LowSample             bool     `json:"low_sample"`
}

type ChannelErrorsResponse struct {
	ChannelObservabilityPage[ChannelErrorItem]
	Coverage   ChannelErrorCoverage    `json:"coverage"`
	MatrixAxis *ChannelErrorMatrixAxis `json:"matrix_axis,omitempty"`
}

type ChannelErrorTrendPoint struct {
	BucketTs int64 `json:"bucket_ts"`
	Count    int64 `json:"count"`
}

type ChannelErrorTrendResponse struct {
	ChannelObservabilityWindow
	Points   []ChannelErrorTrendPoint `json:"points"`
	Coverage ChannelErrorCoverage     `json:"coverage"`
	Meta     ChannelAnalyticsMeta     `json:"meta"`
}
