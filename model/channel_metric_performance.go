package model

import (
	"context"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/setting/channel_metrics_setting"
	"gorm.io/gorm"
)

type ChannelPerformanceQuery struct {
	Display, Current, Baseline ChannelMetricBucketFilter
	Rules                      channel_metrics_setting.ChannelMetricsSetting
	Scopes                     []ChannelPerformanceScope
	Requested                  bool
	CurrentReliable            bool
	BaselineReliable           bool
	DisplayReliable            bool
	Search                     string
	SearchChannelIDs           []int
	Models                     []ChannelPerformanceIdentity
	HealthLevel                int
	SortBy, SortOrder          string
	Limit, Offset              int
}

func applyChannelPerformanceScopes(query *gorm.DB, options ChannelPerformanceQuery) *gorm.DB {
	if len(options.Scopes) == 0 {
		if options.Scopes != nil {
			return query.Where("1 = 0")
		}
		return query
	}
	for _, scope := range options.Scopes {
		if scope.Type == ChannelSpeedScopeAll {
			return query
		}
	}
	modelHashColumn := "requested_model_hash"
	if !options.Requested {
		modelHashColumn = "upstream_model_hash"
	}
	selected := query.Session(&gorm.Session{NewDB: true}).Where("1 = 0")
	for _, scope := range options.Scopes {
		switch scope.Type {
		case ChannelSpeedScopeGroup:
			if scope.GroupHash != "" {
				selected = selected.Or("group_hash = ?", scope.GroupHash)
			}
		case ChannelSpeedScopeModel:
			if scope.GroupHash != "" && scope.ModelHash != "" {
				selected = selected.Or("(group_hash = ? AND "+modelHashColumn+" = ?)", scope.GroupHash, scope.ModelHash)
			}
		case ChannelSpeedScopeChannel:
			if scope.ChannelId > 0 {
				if scope.GroupHash != "" {
					selected = selected.Or("(group_hash = ? AND channel_id = ?)", scope.GroupHash, scope.ChannelId)
				} else {
					selected = selected.Or("channel_id = ?", scope.ChannelId)
				}
			}
		}
	}
	return query.Where(selected)
}

type ChannelPerformanceIdentity struct {
	GroupCode string
	GroupHash string
	ModelName string
	ModelHash string
}

type ChannelPerformanceRow struct {
	FirstBucket               int64
	DurationMs, DurationCount int64
	ChannelPerformanceIdentity
	ChannelID                                                                                       int
	ChannelType                                                                                     int
	ChannelName                                                                                     string
	Stream                                                                                          bool
	BucketTs                                                                                        int64
	Attempts                                                                                        int64
	Successes                                                                                       int64
	QualityEligible                                                                                 int64
	QualitySuccess                                                                                  int64
	UsageSamples                                                                                    int64
	CacheUsageInput, CacheUsageOutput, CacheUsageWrite, CacheUsagePairedInput, CacheUsagePairedRead int64
	CacheUsageInputCount, CacheUsageOutputCount, CacheUsageWriteCount, CacheUsagePairCount          int64
	OutputTokens                                                                                    int64
	V2Attempts                                                                                      int64
	Candidates                                                                                      int64
	GenerationSamples                                                                               int64
	GenerationTokens                                                                                int64
	GenerationMs                                                                                    int64
	RealTtftSamples                                                                                 int64
	RealTtftMs                                                                                      int64
	HealthLevel                                                                                     int
	QualityLevel                                                                                    int
	SpeedLevel                                                                                      int
	TtftLevel                                                                                       int
	HealthAttempts                                                                                  int64
	HealthQualityEligible                                                                           int64
	HealthQualityRate                                                                               *float64
	HealthSpeed                                                                                     *float64
	HealthGenerationSamples                                                                         int64
	HealthGenerationCoverage                                                                        *float64
	HealthTtft                                                                                      *float64
	HealthTtftSamples                                                                               int64
	HealthTtftCoverage                                                                              *float64
	BaselineSpeed                                                                                   *float64
	BaselineGenerationSamples                                                                       int64
	BaselineGenerationCoverage                                                                      *float64
	BaselineTtft                                                                                    *float64
	BaselineTtftSamples                                                                             int64
	BaselineTtftCoverage                                                                            *float64
}

type ChannelHealthOverviewRow struct {
	ChannelID      int
	ChannelType    int
	ChannelName    string
	Attempts       int64
	HealthLevel    int
	AffectedModels int64
}

type ChannelPerformancePage struct {
	Rows  []ChannelPerformanceRow
	Total int64
}

func channelObservabilitySearchPattern(search string) string {
	escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(search))
	return "%" + escaped + "%"
}

// 旧桶可能把非流式总耗时写入生成时间，读取时统一排除。
const streamTimingColumns = `SUM(CASE WHEN stream THEN generation_candidate_count ELSE 0 END) AS candidates,
 SUM(CASE WHEN stream THEN generation_sample_count ELSE 0 END) AS generation_samples,
 SUM(CASE WHEN stream THEN generation_output_tokens ELSE 0 END) AS generation_tokens,
 SUM(CASE WHEN stream THEN generation_duration_ms ELSE 0 END) AS generation_ms,
 SUM(CASE WHEN stream THEN real_ttft_count ELSE 0 END) AS real_ttft_samples,
 SUM(CASE WHEN stream THEN real_ttft_sum_ms ELSE 0 END) AS real_ttft_ms`

type ChannelOverviewScope struct {
	Aliases    map[string]string
	Created    map[string]int64
	CacheReady bool
}

const nonStreamDurationColumns = `SUM(CASE WHEN NOT stream AND outcome = 'success' THEN latency_sum_ms ELSE 0 END) AS duration_ms,
 SUM(CASE WHEN NOT stream AND outcome = 'success' THEN latency_count ELSE 0 END) AS duration_count`

func channelPerformanceAggregate(db *gorm.DB, filter ChannelMetricBucketFilter, requested, bucket bool, identities ...ChannelPerformanceIdentity) (*gorm.DB, error) {
	query, err := applyChannelMetricBucketFilter(db.Model(&ChannelMetricBucket{}), filter)
	if err != nil {
		return nil, err
	}
	modelPrefix := "upstream_model"
	if requested {
		modelPrefix = "requested_model"
	}
	if len(identities) > 0 {
		selected := db.Where("1 = 0")
		for _, identity := range identities {
			selected = selected.Or("(group_hash = ? AND "+modelPrefix+"_hash = ?)", identity.GroupHash, identity.ModelHash)
		}
		query = query.Where(selected)
	}
	group := "group_hash"
	query = query.Where("channel_id > 0 AND " + modelPrefix + "_hash <> ''")
	if scope := filter.Overview; scope != nil && len(scope.Created)+len(scope.Aliases) > 0 {
		// 各窗口均隔离创建前的历史身份。只有展示窗口传入别名映射。
		expr := "CASE "
		var args []any
		for hash, from := range scope.Created {
			expr += "WHEN group_hash = ? AND bucket_ts < ? THEN ? "
			args = append(args, hash, from, "prior:"+hash)
		}
		for hash, current := range scope.Aliases {
			expr += "WHEN group_hash = ? THEN ? "
			args = append(args, hash, current)
		}
		group = "identity_hash"
		query = db.Table("(?) AS scoped", query.Select("*, "+expr+"ELSE group_hash END AS identity_hash", args...))
	}
	columns := group + " AS group_hash, " + modelPrefix + "_hash AS model_hash, MIN(" + modelPrefix + ") AS model_name, MIN(" + channelMetricQuotedGroupColumn(db) + ") AS group_code, channel_id, stream, " +
		"MAX(channel_type) AS channel_type, MAX(channel_name_snapshot) AS channel_name, SUM(event_count) AS attempts, SUM(success_count) AS successes, " +
		"SUM(quality_eligible_count) AS quality_eligible, SUM(quality_success_count) AS quality_success, SUM(usage_sample_count) AS usage_samples, SUM(output_tokens) AS output_tokens, " +
		"SUM(observability_v2_count) AS v2_attempts, " + streamTimingColumns
	query = query.Group(group + ", " + modelPrefix + "_hash, channel_id, stream")
	if filter.Overview != nil {
		columns += ", " + nonStreamDurationColumns
		if filter.Overview.CacheReady {
			for _, column := range channelMetricCacheColumns {
				columns += ", SUM(" + column + ") AS " + column
			}
		}
	}
	if bucket {
		query = query.Group("bucket_ts")
		columns += ", bucket_ts"
	}
	return query.Select(columns), nil
}

func channelPerformanceFiltered(db *gorm.DB, options ChannelPerformanceQuery, bucket bool) (*gorm.DB, error) {
	display, err := channelPerformanceAggregate(db, options.Display, options.Requested, bucket, options.Models...)
	if err != nil {
		return nil, err
	}
	display = applyChannelPerformanceScopes(display, options)
	base := db.Table("(?) AS display", display)
	if options.Search != "" {
		pattern := channelObservabilitySearchPattern(options.Search)
		search := db.Where("LOWER(display.model_name) LIKE ? ESCAPE '!' OR LOWER(display.channel_name) LIKE ? ESCAPE '!'", pattern, pattern)
		if len(options.SearchChannelIDs) > 0 {
			search = search.Or("display.channel_id IN ?", options.SearchChannelIDs)
		}
		if id, err := strconv.Atoi(options.Search); err == nil && id > 0 {
			search = search.Or("display.channel_id = ?", id)
		}
		base = base.Where(search)
	}
	if bucket || options.Current.EndTs <= options.Current.StartTs {
		base = base.Select("display.*, 0 AS health_level")
		if !bucket && options.HealthLevel > 0 {
			base = base.Where("1 = 0")
		}
		return base, nil
	}
	current, err := channelPerformanceAggregate(db, options.Current, options.Requested, false, options.Models...)
	if err != nil {
		return nil, err
	}
	current = applyChannelPerformanceScopes(current, options)
	baseline, err := channelPerformanceAggregate(db, options.Baseline, options.Requested, false, options.Models...)
	if err != nil {
		return nil, err
	}
	baseline = applyChannelPerformanceScopes(baseline, options)
	match := ".group_hash = display.group_hash AND %s.model_hash = display.model_hash AND %s.channel_id = display.channel_id AND %s.stream = display.stream"
	base = base.Joins("LEFT JOIN (?) AS recent ON recent"+strings.ReplaceAll(match, "%s", "recent"), current).
		Joins("LEFT JOIN (?) AS history ON history"+strings.ReplaceAll(match, "%s", "history"), baseline)
	selects := `display.*,
COALESCE(recent.attempts, 0) AS health_attempts, COALESCE(recent.quality_eligible, 0) AS health_quality_eligible,
1.0 * recent.quality_success / NULLIF(recent.quality_eligible, 0) AS health_quality_rate,
1000.0 * recent.generation_tokens / NULLIF(recent.generation_ms, 0) AS health_speed,
COALESCE(recent.generation_samples, 0) AS health_generation_samples,
CASE WHEN recent.v2_attempts = recent.attempts THEN 1.0 * recent.generation_samples / NULLIF(recent.candidates, 0) END AS health_generation_coverage,
1.0 * recent.real_ttft_ms / NULLIF(recent.real_ttft_samples, 0) AS health_ttft,
COALESCE(recent.real_ttft_samples, 0) AS health_ttft_samples,
CASE WHEN recent.v2_attempts = recent.attempts THEN 1.0 * recent.real_ttft_samples / NULLIF(recent.successes, 0) END AS health_ttft_coverage,
1000.0 * history.generation_tokens / NULLIF(history.generation_ms, 0) AS baseline_speed,
COALESCE(history.generation_samples, 0) AS baseline_generation_samples,
CASE WHEN history.v2_attempts = history.attempts THEN 1.0 * history.generation_samples / NULLIF(history.candidates, 0) END AS baseline_generation_coverage,
1.0 * history.real_ttft_ms / NULLIF(history.real_ttft_samples, 0) AS baseline_ttft,
COALESCE(history.real_ttft_samples, 0) AS baseline_ttft_samples,
CASE WHEN history.v2_attempts = history.attempts THEN 1.0 * history.real_ttft_samples / NULLIF(history.successes, 0) END AS baseline_ttft_coverage,
CASE WHEN recent.v2_attempts = recent.attempts THEN 1 ELSE 0 END AS current_v2`
	all := db.Table("(?) AS evidence", base.Select(selects))
	rules := options.Rules
	quality := `CASE WHEN ? AND current_v2 = 1 AND health_quality_eligible >= ? AND 1.0 * health_quality_eligible / NULLIF(health_attempts, 0) >= ? THEN
CASE WHEN health_quality_rate < ? THEN 3 WHEN health_quality_rate < ? THEN 2 ELSE 1 END ELSE 0 END`
	speed := `CASE WHEN ? AND stream AND health_generation_samples >= ? AND baseline_generation_samples >= ? AND health_generation_coverage >= ? AND baseline_generation_coverage >= ? AND baseline_speed > 0 THEN
CASE WHEN health_speed <= baseline_speed * (1 - ?) THEN 3 WHEN health_speed <= baseline_speed * (1 - ?) THEN 2 ELSE 1 END ELSE 0 END`
	ttft := `CASE WHEN ? AND stream AND health_ttft_samples >= ? AND baseline_ttft_samples >= ? AND health_ttft_coverage >= ? AND baseline_ttft_coverage >= ? AND baseline_ttft > 0 THEN
CASE WHEN health_ttft >= ? AND health_ttft >= baseline_ttft * ? THEN 3 WHEN health_ttft >= ? AND health_ttft >= baseline_ttft * ? THEN 2 ELSE 1 END ELSE 0 END`
	comparisonReliable := options.CurrentReliable && options.BaselineReliable
	all = all.Select("evidence.*, "+quality+" AS quality_level, "+speed+" AS speed_level, "+ttft+" AS ttft_level",
		options.CurrentReliable, rules.HealthMinimumSamples, rules.HealthMinimumCoverage, rules.HealthSuccessAbnormal, rules.HealthSuccessAttention,
		comparisonReliable, rules.HealthMinimumSamples, rules.HealthBaselineMinimumSamples, rules.HealthMinimumCoverage, rules.HealthMinimumCoverage, rules.HealthSpeedDropAbnormal, rules.HealthSpeedDropAttention,
		comparisonReliable, rules.HealthMinimumSamples, rules.HealthBaselineMinimumSamples, rules.HealthMinimumCoverage, rules.HealthMinimumCoverage,
		rules.HealthTtftMsAbnormal, rules.HealthTtftRatioAbnormal, rules.HealthTtftMsAttention, rules.HealthTtftRatioAttention)
	health := `CASE WHEN quality_level = 3 OR speed_level = 3 OR ttft_level = 3 THEN 3
WHEN quality_level = 2 OR speed_level = 2 OR ttft_level = 2 THEN 2
WHEN quality_level = 1 AND (NOT stream OR (speed_level = 1 AND ttft_level = 1)) THEN 1 ELSE 0 END`
	qualified := db.Table("(?) AS scored", all).Select("scored.*, " + health + " AS health_level")
	if options.HealthLevel >= 0 {
		qualified = db.Table("(?) AS qualified", qualified).Where("health_level = ?", options.HealthLevel)
	}
	return qualified, nil
}

// 展示量和健康证据在同一快照读取。健康窗口沿用 /health 的原始身份和基准配对。
func QueryChannelOverview(db *gorm.DB, options ChannelPerformanceQuery, scope ChannelOverviewScope) (metrics, evidence []ChannelPerformanceRow, err error) {
	ready, err := channelMetricCacheColumnsReady(db)
	if err != nil {
		return nil, nil, err
	}
	scope.CacheReady = ready
	options.Display.Overview = &scope
	display, err := channelPerformanceAggregate(db, options.Display, options.Requested, false)
	if err != nil {
		return nil, nil, err
	}
	err = display.Limit(ImpactLimit + 1).Scan(&metrics).Error
	if err != nil || len(metrics) > ImpactLimit {
		return metrics, nil, err
	}
	raw := &ChannelOverviewScope{Created: scope.Created}
	options.Current.Overview, options.Baseline.Overview = raw, raw
	evidence, err = QueryChannelOverviewHealth(db, options)
	return metrics, evidence, err
}

// 保留原始分组身份判级，同时支持来源渠道筛选和展示组合自身的健康证据。
func QueryChannelOverviewHealth(db *gorm.DB, options ChannelPerformanceQuery) ([]ChannelPerformanceRow, error) {
	options.Display = options.Current
	options.HealthLevel = -1
	qualified, err := channelPerformanceFiltered(db, options, false)
	if err != nil {
		return nil, err
	}
	// 同一指标、同一严重度有多份证据时，按原始分组哈希稳定选取第一份。
	var evidence []ChannelPerformanceRow
	err = qualified.Order("group_hash ASC").Limit(ImpactLimit + 1).Scan(&evidence).Error
	return evidence, err
}

func QueryChannelPerformanceModels(db *gorm.DB, options ChannelPerformanceQuery) ([]ChannelPerformanceIdentity, int64, error) {
	if options.HealthLevel < 0 {
		options.Current = ChannelMetricBucketFilter{}
	}
	qualified, err := channelPerformanceFiltered(db, options, false)
	if err != nil {
		return nil, 0, err
	}
	grouped := db.Table("(?) AS filtered", qualified).Select("group_hash, model_hash, MIN(group_code) AS group_code, MIN(model_name) AS model_name, SUM(attempts) AS attempts").Group("group_hash, model_hash")
	query := db.Table("(?) AS groups_and_models", grouped)
	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	rows := make([]ChannelPerformanceIdentity, 0)
	err = query.Order("attempts DESC, group_hash ASC, model_hash ASC").Limit(options.Limit).Offset(options.Offset).Scan(&rows).Error
	return rows, total, err
}

func QueryChannelPerformanceRows(db *gorm.DB, options ChannelPerformanceQuery, bucket bool) ([]ChannelPerformanceRow, int64, error) {
	qualified, err := channelPerformanceFiltered(db, options, bucket)
	if err != nil {
		return nil, 0, err
	}
	query := db.Table("(?) AS selected", qualified)
	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	rows := make([]ChannelPerformanceRow, 0)
	err = orderChannelPerformanceRows(query, options, bucket).Limit(options.Limit).Offset(options.Offset).Scan(&rows).Error
	return rows, total, err
}

func orderChannelPerformanceRows(query *gorm.DB, options ChannelPerformanceQuery, bucket bool) *gorm.DB {
	order := "attempts"
	direction := " DESC"
	if options.SortOrder == "asc" {
		direction = " ASC"
	}
	if bucket {
		query = query.Order("bucket_ts ASC, group_hash ASC, model_hash ASC")
	} else {
		switch options.SortBy {
		case "stream_tps":
			if options.DisplayReliable {
				query = query.Order(channelPerformanceSpeedRankOrder(options.Rules))
			}
			order = "CASE WHEN stream THEN 1000.0 * generation_tokens / NULLIF(generation_ms, 0) END"
		case "output_tokens":
			order = "output_tokens"
		case "attempt_success_rate":
			order = "1.0 * successes / NULLIF(attempts, 0)"
		case "avg_ttft_ms":
			order = "1.0 * real_ttft_ms / NULLIF(real_ttft_samples, 0)"
		case "channel_name":
			order = "channel_name"
		case "health_level":
			query = query.Order("CASE WHEN health_level = 0 THEN 1 ELSE 0 END ASC")
			order = "health_level"
		}
		query = query.Order("CASE WHEN (" + order + ") IS NULL THEN 1 ELSE 0 END ASC").Order(order + direction)
	}
	return query.Order("channel_id ASC, stream ASC, group_hash ASC, model_hash ASC")
}

func QueryChannelPerformanceModelPages(db *gorm.DB, options ChannelPerformanceQuery, identities []ChannelPerformanceIdentity) ([]ChannelPerformancePage, error) {
	pages := make([]ChannelPerformancePage, len(identities))
	if len(identities) == 0 {
		return pages, nil
	}
	type modelKey struct {
		groupHash, modelHash string
	}
	positions := make(map[modelKey]int, len(identities))
	for index, identity := range identities {
		positions[modelKey{identity.GroupHash, identity.ModelHash}] = index
		pages[index].Rows = make([]ChannelPerformanceRow, 0)
	}
	options.Models = identities
	qualified, err := channelPerformanceFiltered(db, options, false)
	if err != nil {
		return nil, err
	}
	query := db.Table("(?) AS selected", qualified).Order("group_hash ASC, model_hash ASC")
	cursor, err := orderChannelPerformanceRows(query, options, false).Rows()
	if err != nil {
		return nil, err
	}
	defer cursor.Close()
	for cursor.Next() {
		var row ChannelPerformanceRow
		if err := db.ScanRows(cursor, &row); err != nil {
			return nil, err
		}
		index, found := positions[modelKey{row.GroupHash, row.ModelHash}]
		if !found {
			continue
		}
		page := &pages[index]
		page.Total++
		if page.Total > int64(options.Offset) && page.Total-int64(options.Offset) <= int64(options.Limit) {
			page.Rows = append(page.Rows, row)
		}
	}
	return pages, cursor.Err()
}

func QueryChannelHealthEvidence(db *gorm.DB, options ChannelPerformanceQuery, channels []ChannelHealthOverviewRow, limit int) (map[int][]ChannelPerformanceRow, error) {
	evidence := make(map[int][]ChannelPerformanceRow, len(channels))
	if len(channels) == 0 || limit <= 0 {
		return evidence, nil
	}
	channelIDs := make([]int, 0, len(channels))
	selected := db.Where("1 = 0")
	for _, channel := range channels {
		channelIDs = append(channelIDs, channel.ChannelID)
		selected = selected.Or("(channel_id = ? AND health_level = ?)", channel.ChannelID, channel.HealthLevel)
	}
	options.Display.ChannelIds, options.Current.ChannelIds, options.Baseline.ChannelIds = channelIDs, channelIDs, channelIDs
	options.HealthLevel, options.SortBy, options.SortOrder = -1, "health_level", "desc"
	qualified, err := channelPerformanceFiltered(db, options, false)
	if err != nil {
		return nil, err
	}
	query := db.Table("(?) AS selected", qualified).Where(selected).Order("channel_id ASC")
	cursor, err := orderChannelPerformanceRows(query, options, false).Rows()
	if err != nil {
		return nil, err
	}
	defer cursor.Close()
	for cursor.Next() {
		var row ChannelPerformanceRow
		if err := db.ScanRows(cursor, &row); err != nil {
			return nil, err
		}
		if len(evidence[row.ChannelID]) < limit {
			evidence[row.ChannelID] = append(evidence[row.ChannelID], row)
		}
	}
	return evidence, cursor.Err()
}

func channelPerformanceSpeedRankOrder(rules channel_metrics_setting.ChannelMetricsSetting) string {
	return "CASE WHEN stream AND v2_attempts = attempts AND generation_samples >= " + strconv.Itoa(rules.HealthMinimumSamples) +
		" AND 1.0 * generation_samples / NULLIF(candidates, 0) >= " + strconv.FormatFloat(rules.HealthMinimumCoverage, 'f', -1, 64) + " THEN 0 ELSE 1 END ASC"
}

func QueryChannelHealthOverview(db *gorm.DB, options ChannelPerformanceQuery) ([]ChannelHealthOverviewRow, map[int]int64, error) {
	healthLevel := options.HealthLevel
	options.HealthLevel = -1
	qualified, err := channelPerformanceFiltered(db, options, false)
	if err != nil {
		return nil, nil, err
	}
	counts := db.Table("(?) AS models", qualified).
		Select("channel_id, MAX(channel_type) AS channel_type, MAX(channel_name) AS channel_name, SUM(attempts) AS attempts, MAX(health_level) AS worst_level, MIN(health_level) AS best_level, COUNT(DISTINCT CASE WHEN health_level >= 2 THEN model_hash END) AS affected_models").Group("channel_id")
	rollup := db.Table("(?) AS totals", counts).Select("totals.*, CASE WHEN worst_level < 2 THEN best_level ELSE worst_level END AS health_level")
	query := db.Table("(?) AS health", rollup)
	type levelCount struct {
		HealthLevel int
		Count       int64
	}
	var byLevel []levelCount
	if err := query.Session(&gorm.Session{}).Select("health_level, COUNT(*) AS count").Group("health_level").Scan(&byLevel).Error; err != nil {
		return nil, nil, err
	}
	levelCounts := make(map[int]int64, len(byLevel))
	for _, level := range byLevel {
		levelCounts[level.HealthLevel] = level.Count
	}
	if healthLevel >= 0 {
		query = query.Where("health_level = ?", healthLevel)
	}
	rows := make([]ChannelHealthOverviewRow, 0)
	err = query.Order("health_level DESC, attempts DESC, channel_id ASC").Limit(options.Limit).Offset(options.Offset).Scan(&rows).Error
	return rows, levelCounts, err
}

func SpeedBucketRows(ctx context.Context, options ChannelPerformanceQuery) ([]ChannelPerformanceRow, error) {
	if len(options.Scopes) == 0 {
		return nil, nil
	}
	query, err := channelPerformanceFiltered(LOG_DB.WithContext(ctx), options, true)
	if err != nil {
		return nil, err
	}
	var rows []ChannelPerformanceRow
	err = query.Scan(&rows).Error
	return rows, err
}
