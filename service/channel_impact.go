package service

import (
	"cmp"
	"encoding/hex"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"gorm.io/gorm"
)

type impactOptions struct {
	SourceHealth                            bool
	HealthScope                             *dto.ChannelAnalyticsQuery
	Axis                                    string
	Revision                                string
	GroupKey                                string
	Monitor, Breakdown, Selected, ByChannel bool
	Starts                                  []int64
	ColumnPage, ColumnPageSize              int
	ClientStatus                            bool
}

func parseImpact(v url.Values, now int64) (ChannelObservabilityQuery, error) {
	var q ChannelObservabilityQuery
	settings := channelMetricsEffectiveSetting()
	bucket := int64(settings.BucketSeconds)
	end := floorTimestamp(now-int64(settings.FlushIntervalSeconds)*2, bucket)
	// 分页、整张矩阵与单格详情分别校验。
	cutoff := ceilTimestamp(now-int64(settings.RetentionDays)*86400, bucket)
	for key, values := range v {
		switch key {
		case "health_level", "health_start_timestamp", "health_end_timestamp", "baseline_start_timestamp", "health_scope":
			if v.Get("view") != "overview" {
				return q, invalidChannelAnalyticsQuery("unsupported filter")
			}
		case "view", "page", "page_size", "channel_page", "channel_page_size", "sort_by", "axis", "minutes", "start_timestamp", "end_timestamp", "monitor", "revision", "by_channel", "breakdown", "locked", "lock_end", "detail", "group_key", "groups", "model_dimension", "requested_model_hashes", "requested_models", "upstream_model_hashes", "upstream_models", "channel_ids", "channel_types", "granularity", "traffic_source", "data_origin", "stream", "issue_type", "fingerprint", "error_stage", "outcome", "classification", "q", "failure_owner", "client_status_codes", "upstream_status_codes", "metric_scope", "outcomes", "error_stages", "failure_owners", "status_scope":
		default:
			return q, invalidChannelAnalyticsQuery("unsupported filter")
		}
		if len(values) != 1 || strings.TrimSpace(values[0]) == "" {
			return q, invalidChannelAnalyticsQuery("invalid %s", key)
		}
		if key != "q" {
			for _, part := range strings.Split(values[0], ",") {
				if strings.TrimSpace(part) == "" {
					return q, invalidChannelAnalyticsQuery("invalid %s", key)
				}
			}
		}
	}
	q.View = v.Get("view")
	switch q.View {
	case "groups", "models", "channels", "errors", "series", "windows", "samples", "error_series", "overview":
	default:
		return q, invalidChannelAnalyticsQuery("invalid view")
	}
	switch v.Get("sort_by") {
	case "output", "attention":
		if q.View != "overview" {
			return q, invalidChannelAnalyticsQuery("invalid sort")
		}
	case "", "count", "rate", "calls", "ttft", "speed", "recent":
	default:
		return q, invalidChannelAnalyticsQuery("invalid sort")
	}
	for _, k := range []string{"monitor", "breakdown", "by_channel", "locked", "lock_end", "detail"} {
		if v.Has(k) && v.Get(k) != "1" {
			return q, invalidChannelAnalyticsQuery("invalid %s", k)
		}
	}
	o := impactOptions{GroupKey: v.Get("group_key"), Monitor: v.Has("monitor"), Breakdown: v.Has("breakdown"), ByChannel: v.Has("by_channel")}
	o.ColumnPage, o.ColumnPageSize = 1, 6
	for key, target := range map[string]*int{"channel_page": &o.ColumnPage, "channel_page_size": &o.ColumnPageSize} {
		if raw := v.Get(key); raw != "" {
			n, err := strconv.Atoi(raw)
			max := 1000000
			if key == "channel_page_size" {
				max = 100
			}
			if err != nil || n < 1 || n > max {
				return q, invalidChannelAnalyticsQuery("invalid %s", key)
			}
			*target = n
		}
	}
	o.Revision = v.Get("revision")
	if v.Get("status_scope") != "" && v.Get("status_scope") != "client" && v.Get("status_scope") != "upstream" {
		return q, invalidChannelAnalyticsQuery("invalid status_scope")
	}
	o.ClientStatus = v.Get("status_scope") == "client"
	o.Axis = v.Get("axis")
	if v.Has("detail") && (o.GroupKey == "" || !v.Has("model_dimension") || !v.Has("locked")) {
		return q, invalidChannelAnalyticsQuery("missing detail identity")
	}
	if v.Has("lock_end") && (!v.Has("end_timestamp") || v.Has("locked")) {
		return q, invalidChannelAnalyticsQuery("invalid locked matrix")
	}
	if v.Has("lock_end") && q.View != "windows" {
		return q, invalidChannelAnalyticsQuery("lock_end only supports windows")
	}
	if q.View == "overview" {
		switch o.Axis {
		case "":
			o.Axis = "models"
		case "models", "groups", "channels", "records", "attention":
		default:
			return q, invalidChannelAnalyticsQuery("invalid axis")
		}
	} else if o.Axis != "" && (q.View != "errors" || o.Axis != "channels" && o.Axis != "models") {
		return q, invalidChannelAnalyticsQuery("invalid axis")
	}
	if o.ByChannel && q.View != "windows" || o.Breakdown && (q.View == "series" || q.View == "windows" || q.View == "errors" || q.View == "error_series") {
		return q, invalidChannelAnalyticsQuery("invalid view")
	}
	if o.Monitor && v.Has("locked") && o.Revision == "" {
		return q, invalidChannelAnalyticsQuery("missing revision")
	}
	if v.Has("start_timestamp") && !v.Has("end_timestamp") {
		return q, invalidChannelAnalyticsQuery("missing window end")
	}
	if v.Has("minutes") && (v.Has("start_timestamp") || v.Has("end_timestamp")) {
		return q, invalidChannelAnalyticsQuery("conflicting window")
	}
	if o.Monitor && (q.View == "error_series" || q.View == "errors" || q.View == "samples" || o.Breakdown || q.View == "windows") {
		return q, invalidChannelAnalyticsQuery("invalid monitor view")
	}
	if v.Has("locked") && (!v.Has("start_timestamp") || !v.Has("end_timestamp")) {
		return q, invalidChannelAnalyticsQuery("missing window")
	}
	if v.Has("end_timestamp") {
		e, err := strconv.ParseInt(v.Get("end_timestamp"), 10, 64)
		if err != nil || e <= 0 || (v.Has("locked") || v.Has("lock_end")) && (e > end || e%bucket != 0) {
			return q, invalidChannelAnalyticsQuery("invalid window")
		}
		end = min(end, floorTimestamp(e, bucket))
	}
	if q.View == "windows" {
		if end <= cutoff {
			return q, invalidChannelAnalyticsQuery("expired matrix window")
		}
		if v.Has("minutes") || v.Has("start_timestamp") || v.Has("locked") || o.ByChannel && !v.Has("lock_end") {
			return q, invalidChannelAnalyticsQuery("invalid matrix window")
		}
		for _, minutes := range []int64{15, 60, 360, 1440, 10080} {
			o.Starts = append(o.Starts, end-minutes*60)
		}
		// 固定五列共用闭合终点，保留边界前移时仅缩短实际可查范围。
		v.Set("start_timestamp", strconv.FormatInt(max(cutoff, o.Starts[len(o.Starts)-1]), 10))
	} else if v.Has("minutes") {
		m, err := strconv.Atoi(v.Get("minutes"))
		if err != nil || m <= 0 || m > settings.RetentionDays*1440 || int64(m)*60%bucket != 0 {
			return q, invalidChannelAnalyticsQuery("invalid minutes")
		}
		v.Set("start_timestamp", strconv.FormatInt(max(cutoff, end-int64(m)*60), 10))
	}
	v.Set("end_timestamp", strconv.FormatInt(end, 10))
	for _, key := range []string{"outcome", "error_stage", "failure_owner"} {
		if v.Has(key + "s") {
			if v.Has(key) {
				return q, invalidChannelAnalyticsQuery("duplicate filter")
			}
			v.Set(key, v.Get(key+"s"))
		}
	}
	base, err := parseChannelAnalyticsQueryAt(v, settings.RetentionDays, now)
	if err != nil {
		return q, err
	}
	if base.MetricScope != "" && base.MetricScope != "channel_attempt" || base.EndTimestamp-base.StartTimestamp > 31*86400 || (base.EndTimestamp-base.StartTimestamp)/bucket > 20000 || base.StartTimestamp < cutoff || v.Has("locked") && v.Get("start_timestamp") != strconv.FormatInt(base.StartTimestamp, 10) {
		return q, invalidChannelAnalyticsQuery("invalid or expired window")
	}
	if err = parseChannelObservabilityErrorFilters(&base, v); err != nil {
		return q, err
	}
	for _, values := range [][]string{base.Groups, base.RequestedModels, base.UpstreamModels, base.RequestedModelHash, base.UpstreamModelHash, {o.GroupKey}} {
		if slices.Contains(values, "__other__") || slices.Contains(values, channelmetrics.SHA256String("__other__")) || slices.Contains(values, channelmetrics.SHA256String("")) {
			return q, invalidChannelAnalyticsQuery("group or model identity unavailable")
		}
	}
	if q.View == "error_series" && (o.GroupKey == "" || !v.Has("locked")) {
		return q, invalidChannelAnalyticsQuery("missing error identity")
	}
	if slices.Contains(base.TrafficSources, "probe") {
		return q, invalidChannelAnalyticsQuery("Active probes")
	}
	eventFilter := base.IssueType != "" || base.Fingerprint != "" || base.Classification != "" || len(base.ErrorStages)+len(base.Outcomes)+len(base.FailureOwners)+len(base.ClientStatusCodes)+len(base.UpstreamStatusCodes) > 0
	o.Selected = eventFilter || base.Search != "" && q.View != "overview"
	if q.View == "overview" {
		if o.Monitor || o.Breakdown || eventFilter || base.SortBy == "recent" {
			return q, invalidChannelAnalyticsQuery("unsupported overview filter")
		}
		q.HealthLevel = -1
		if v.Has("health_level") {
			q.HealthLevel = slices.Index(channelHealthLevels[:], v.Get("health_level"))
			if q.HealthLevel < 0 {
				return q, invalidChannelAnalyticsQuery("invalid health level")
			}
		}
		start := floorTimestamp(base.EndTimestamp-int64(settings.HealthWindowMinutes)*60, bucket)
		q.HealthWindow = dto.ChannelHealthWindow{CurrentStart: start, CurrentEnd: base.EndTimestamp,
			BaselineStart: floorTimestamp(start-int64(settings.HealthBaselineHours)*3600, bucket), BaselineEnd: start}
		if v.Has("health_start_timestamp") || v.Has("health_end_timestamp") || v.Has("baseline_start_timestamp") {
			// 来源健康窗口可晚于统计窗口，按健康概览实际返回的整桶边界复用。
			currentStart, startErr := strconv.ParseInt(v.Get("health_start_timestamp"), 10, 64)
			currentEnd, endErr := strconv.ParseInt(v.Get("health_end_timestamp"), 10, 64)
			baselineStart, baselineErr := strconv.ParseInt(v.Get("baseline_start_timestamp"), 10, 64)
			if q.HealthLevel < 0 || startErr != nil || endErr != nil || baselineErr != nil ||
				currentStart < cutoff || currentStart >= currentEnd || currentEnd > floorTimestamp(now, bucket) ||
				currentStart%bucket != 0 || currentEnd%bucket != 0 || currentEnd-currentStart > 86400+bucket ||
				baselineStart <= 0 || baselineStart >= currentStart || baselineStart%bucket != 0 || currentStart-baselineStart > 72*3600+bucket {
				return q, invalidChannelAnalyticsQuery("invalid health window")
			}
			o.SourceHealth = true
			q.HealthWindow = dto.ChannelHealthWindow{CurrentStart: currentStart, CurrentEnd: currentEnd, BaselineStart: baselineStart, BaselineEnd: currentStart}
		}
		if v.Has("health_scope") {
			if !o.SourceHealth {
				return q, invalidChannelAnalyticsQuery("invalid health scope")
			}
			source, err := url.ParseQuery(v.Get("health_scope"))
			if err != nil {
				return q, invalidChannelAnalyticsQuery("invalid health scope")
			}
			for key, values := range source {
				switch key {
				case "groups", "requested_model_hashes", "requested_models", "upstream_model_hashes", "upstream_models", "channel_ids", "channel_types", "granularity", "traffic_source", "data_origin", "stream":
				default:
					return q, invalidChannelAnalyticsQuery("unsupported health scope filter")
				}
				if len(values) != 1 || strings.TrimSpace(values[0]) == "" {
					return q, invalidChannelAnalyticsQuery("invalid health scope filter")
				}
			}
			source.Set("start_timestamp", strconv.FormatInt(q.HealthWindow.CurrentStart, 10))
			source.Set("end_timestamp", strconv.FormatInt(q.HealthWindow.CurrentEnd, 10))
			source.Set("model_dimension", "requested")
			parsed, err := parseChannelObservabilityQueryAt(source, ChannelObservabilityHealth, now)
			if err != nil {
				return q, err
			}
			o.HealthScope = &parsed.ChannelAnalyticsQuery
		}
	}
	if (q.View == "series" || q.View == "windows" || o.Monitor) && o.Selected {
		return q, invalidChannelAnalyticsQuery("invalid time comparison filter")
	}
	if o.ByChannel && o.GroupKey == "" || q.View == "series" && (!v.Has("locked") || o.GroupKey == "" || len(base.ChannelIds) != 1 || base.ModelDimension == "requested" && len(base.RequestedModelHash) != 1 || base.ModelDimension == "upstream" && len(base.UpstreamModelHash) != 1) {
		return q, invalidChannelAnalyticsQuery("missing identity")
	}
	if q.View == "series" {
		step := ((end-base.StartTimestamp)/bucket + 11) / 12 * bucket
		for t := end; t > base.StartTimestamp; {
			t = max(base.StartTimestamp, t-step)
			o.Starts = append(o.Starts, t)
		}
	}
	if len(o.Starts) == 0 {
		o.Starts = []int64{base.StartTimestamp}
	}
	q.ChannelAnalyticsQuery = base
	q.Impact = o
	return q, nil
}

type impactGroup struct {
	canonical string
	key, name string
	from      int64
}

func impactGroups(q *ChannelObservabilityQuery) (map[string]impactGroup, error) {
	groups, err := model.GetAllGroups(true)
	if err != nil {
		return nil, err
	}
	ids := []int{}
	names := map[int]model.Group{}
	index := map[string]impactGroup{}
	for _, g := range groups {
		if !model.IsVirtualAutoCode(g.Code) {
			ids = append(ids, g.Id)
			names[g.Id] = *g
		}
	}
	for len(ids) > 0 {
		n := min(len(ids), 500)
		groups := ids[:n]
		codes, err := model.GetGroupCodesByIds(groups)
		if err != nil {
			return nil, err
		}
		aliasCreated := map[string]int64{}
		if model.DB.Migrator().HasTable(&model.GroupAlias{}) {
			var aliases []model.GroupAlias
			if err := model.DB.Select("group_id", "alias", "created_at").Where("group_id IN ?", groups).Find(&aliases).Error; err != nil {
				return nil, err
			}
			for _, alias := range aliases {
				aliasCreated[strconv.Itoa(alias.GroupId)+"\x00"+alias.Alias] = alias.CreatedAt
			}
		}
		ids = ids[n:]
		for id, list := range codes {
			for _, code := range list {
				hash := channelmetrics.SHA256String(code)
				from := names[id].CreatedTime
				if code != names[id].Code {
					if aliasCreated[strconv.Itoa(id)+"\x00"+code] > 0 {
						from = max(from, aliasCreated[strconv.Itoa(id)+"\x00"+code])
					} else {
						from = 0
					}
				}
				g := impactGroup{key: "id:" + strconv.Itoa(id), name: names[id].Name, from: from, canonical: channelmetrics.SHA256String(names[id].Code)}
				if from <= 0 {
					g.key = ""
					g.name = ""
				}
				if old, ok := index[hash]; ok && old.key != g.key {
					g = impactGroup{}
				}
				index[hash] = g
			}
		}
	}
	allowed := map[string]bool{}
	for _, code := range q.Groups {
		if code == "__other__" {
			return nil, invalidChannelAnalyticsQuery("group identity unavailable")
		}
		hash := channelmetrics.SHA256String(code)
		g, ok := index[hash]
		if !ok {
			g = impactGroup{key: hash, name: code}
			index[hash] = g
		}
		if g.key == "" {
			return nil, invalidChannelAnalyticsQuery("ambiguous group")
		}
		allowed[g.key] = true
	}
	key := q.Impact.GroupKey
	if key == "__other__" || key == channelmetrics.SHA256String("__other__") {
		return nil, invalidChannelAnalyticsQuery("group identity unavailable")
	}
	if key != "" {
		if len(allowed) > 0 && !allowed[key] {
			return nil, invalidChannelAnalyticsQuery("group mismatch")
		}
		allowed = map[string]bool{key: true}
	}
	if len(allowed) > 0 {
		q.Groups = nil
		for hash, g := range index {
			if allowed[g.key] {
				q.Groups = append(q.Groups, hash)
			}
		}
		if len(q.Groups) == 0 && len(key) == 64 {
			if _, err := hex.DecodeString(key); err == nil {
				if _, known := index[key]; !known {
					q.Groups = []string{key}
				}
			}
		}
		if len(q.Groups) == 0 || len(q.Groups) > 500 {
			return nil, invalidChannelAnalyticsQuery("invalid group scope")
		}
	}
	return index, nil
}

type impactRow struct {
	*overviewMetrics
	Duration                                                *float64 `json:"duration,omitempty"`
	CacheInput                                              *int64   `json:"cache_input"`
	CacheOutput                                             *int64   `json:"cache_output"`
	CacheWrite                                              *int64   `json:"cache_write"`
	CacheRead                                               *int64   `json:"cache_read"`
	CachePairedInput                                        *int64   `json:"cache_paired_input"`
	CacheRatio                                              *float64 `json:"cache_ratio"`
	CachePairCount                                          int64    `json:"cache_pair_count"`
	CacheUsageCount                                         int64    `json:"cache_usage_count"`
	cacheUsage                                              model.ChannelPerformanceRow
	All                                                     int64                 `json:"all_failures"`
	Key                                                     string                `json:"key"`
	GroupKey                                                string                `json:"group_key"`
	GroupName                                               string                `json:"group_name"`
	ChannelID                                               int                   `json:"channel_id,omitempty"`
	ChannelName                                             string                `json:"channel_name,omitempty"`
	ModelHash                                               string                `json:"model_hash,omitempty"`
	ModelName                                               string                `json:"model_name,omitempty"`
	Models                                                  int                   `json:"models"`
	Channels                                                int                   `json:"channels"`
	Calls                                                   int64                 `json:"calls"`
	Failures                                                int64                 `json:"failures"`
	Records                                                 int64                 `json:"records"`
	LastSeen                                                int64                 `json:"last_seen_at"`
	Rate                                                    *float64              `json:"rate"`
	Share                                                   *float64              `json:"share"`
	TTFT                                                    *float64              `json:"ttft"`
	Speed                                                   *float64              `json:"speed"`
	First                                                   int64                 `json:"first"`
	Generated                                               int64                 `json:"generated"`
	StreamSuccesses                                         int64                 `json:"stream_successes"`
	GenerationCandidates                                    int64                 `json:"generation_candidates"`
	TTFTSampleSufficient                                    bool                  `json:"ttft_sample_sufficient"`
	SpeedSampleSufficient                                   bool                  `json:"speed_sample_sufficient"`
	Start                                                   int64                 `json:"start"`
	End                                                     int64                 `json:"end"`
	Cells                                                   map[string]*impactRow `json:"cells"`
	Types                                                   map[string]int64      `json:"types,omitempty"`
	Fingerprint                                             string                `json:"fingerprint,omitempty"`
	Summary                                                 string                `json:"summary,omitempty"`
	Reason                                                  string                `json:"reason,omitempty"`
	models                                                  map[string]bool
	channels                                                map[int]bool
	timing                                                  model.ChannelPerformanceRow
	latestFirst, latestSpeed                                int64
	freshFirst, freshSpeed, freshSuccesses, freshCandidates int64
}

func (r *impactRow) add(m model.ChannelPerformanceRow, selected bool) {
	r.cacheUsage.UsageSamples += m.UsageSamples
	r.cacheUsage.CacheUsageInput += m.CacheUsageInput
	r.cacheUsage.CacheUsageOutput += m.CacheUsageOutput
	r.cacheUsage.CacheUsageWrite += m.CacheUsageWrite
	r.cacheUsage.CacheUsagePairedInput += m.CacheUsagePairedInput
	r.cacheUsage.CacheUsagePairedRead += m.CacheUsagePairedRead
	r.cacheUsage.CacheUsageInputCount += m.CacheUsageInputCount
	r.cacheUsage.CacheUsageOutputCount += m.CacheUsageOutputCount
	r.cacheUsage.CacheUsageWriteCount += m.CacheUsageWriteCount
	r.cacheUsage.CacheUsagePairCount += m.CacheUsagePairCount
	if r.models == nil {
		r.models = map[string]bool{}
		r.channels = map[int]bool{}
	}
	if m.ChannelID > 0 {
		r.channels[m.ChannelID] = true
	}
	if m.ModelHash != "" {
		r.models[m.ModelHash] = true
	}
	r.Models = len(r.models)
	r.Channels = len(r.channels)
	r.Calls += m.QualityEligible
	r.All += m.QualityEligible - m.QualitySuccess
	if !selected {
		r.Failures += m.QualityEligible - m.QualitySuccess
	}
	if !m.Stream {
		r.timing.DurationMs += m.DurationMs
		r.timing.DurationCount += m.DurationCount
		return
	}
	if m.BucketTs > r.latestFirst {
		r.latestFirst = m.BucketTs
		r.freshFirst = 0
		r.freshSuccesses = 0
	}
	if m.BucketTs == r.latestFirst {
		r.freshFirst += m.RealTtftSamples
		r.freshSuccesses += m.Successes
	}
	if m.BucketTs > r.latestSpeed {
		r.latestSpeed = m.BucketTs
		r.freshSpeed = 0
		r.freshCandidates = 0
	}
	if m.BucketTs == r.latestSpeed {
		r.freshSpeed += m.GenerationSamples
		r.freshCandidates += m.Candidates
	}
	r.First += m.RealTtftSamples
	r.Generated += m.GenerationSamples
	r.StreamSuccesses += m.Successes
	r.GenerationCandidates += m.Candidates
	r.timing.RealTtftMs += m.RealTtftMs
	r.timing.GenerationTokens += m.GenerationTokens
	r.timing.GenerationMs += m.GenerationMs
	r.timing.Attempts += m.Attempts
	r.timing.V2Attempts += m.V2Attempts
}

func (r *impactRow) finish(parent int64, reliable, complete bool, minimum int64, fresh int64) {
	u := &r.cacheUsage
	r.CacheUsageCount = u.UsageSamples
	r.CachePairCount = u.CacheUsagePairCount
	if u.CacheUsageInputCount > 0 {
		r.CacheInput = &u.CacheUsageInput
	}
	if u.CacheUsageOutputCount > 0 {
		r.CacheOutput = &u.CacheUsageOutput
	}
	if u.CacheUsageWriteCount > 0 {
		r.CacheWrite = &u.CacheUsageWrite
	}
	if u.CacheUsagePairCount > 0 && u.CacheUsagePairedInput > 0 && u.CacheUsagePairedRead >= 0 && u.CacheUsagePairedRead <= u.CacheUsagePairedInput {
		r.CachePairedInput = &u.CacheUsagePairedInput
		r.CacheRead = &u.CacheUsagePairedRead
		r.CacheRatio = ratioPointer(u.CacheUsagePairedRead, u.CacheUsagePairedInput)
	}
	rules := channelMetricsEffectiveSetting()
	if complete && r.Calls > 0 && r.Failures <= r.Calls {
		r.Share = ratioPointer(r.Failures, parent)
		if r.Calls >= int64(rules.HealthMinimumSamples) {
			r.Rate = ratioPointer(r.Failures, r.Calls)
		}
	}
	m := r.timing
	if m.Attempts == 0 && m.DurationCount > 0 {
		seconds := float64(m.DurationMs) / float64(m.DurationCount) / 1000
		r.Duration = &seconds
	}
	if !reliable || m.V2Attempts != m.Attempts {
		r.Reason = "attempts_unverified"
		return
	}
	if m.Attempts == 0 {
		r.Reason = "No streaming samples"
		return
	}
	if r.First > 0 && r.First <= r.StreamSuccesses && m.RealTtftMs >= 0 {
		seconds := float64(m.RealTtftMs) / float64(r.First) / 1000
		r.TTFT = &seconds
	}
	if r.Generated > 0 && r.Generated <= r.GenerationCandidates && m.GenerationTokens > 0 && m.GenerationMs > 0 {
		tokensPerSecond := float64(m.GenerationTokens) * 1000 / float64(m.GenerationMs)
		r.Speed = &tokensPerSecond
	}

	coverage := rules.HealthMinimumCoverage
	firstFresh := fresh == 0 || r.latestFirst >= fresh && r.freshFirst > 0 && r.freshSuccesses > 0 && float64(r.freshFirst) >= float64(r.freshSuccesses)*coverage
	speedFresh := fresh == 0 || r.latestSpeed >= fresh && r.freshSpeed > 0 && r.freshCandidates > 0 && float64(r.freshSpeed) >= float64(r.freshCandidates)*coverage
	r.TTFTSampleSufficient = r.TTFT != nil && r.First >= minimum && firstFresh && float64(r.First) >= float64(r.StreamSuccesses)*coverage
	r.SpeedSampleSufficient = r.Speed != nil && r.Generated >= minimum && speedFresh && float64(r.Generated) >= float64(r.GenerationCandidates)*coverage
	if r.latestFirst < fresh {
		r.Reason = "Stale samples"
	}
}

func impactCompare(a, b *impactRow, sort string) int {
	nullable := func(x, y *float64, ascending bool) int {
		if x == nil && y == nil {
			return 0
		}
		if x == nil {
			return 1
		}
		if y == nil {
			return -1
		}
		if ascending {
			return cmp.Compare(*x, *y)
		}
		return cmp.Compare(*y, *x)
	}
	var c int
	switch sort {
	case "rate":
		c = nullable(a.Rate, b.Rate, false)
	case "ttft":
		c = nullable(a.TTFT, b.TTFT, false)
	case "speed":
		c = nullable(a.Speed, b.Speed, true)
	case "calls":
		c = cmp.Compare(b.Calls, a.Calls)
	default:
		c = cmp.Compare(b.Failures, a.Failures)
	}
	return cmp.Or(c, nullable(a.Rate, b.Rate, false), cmp.Compare(b.Calls, a.Calls), cmp.Compare(a.Key, b.Key))
}

type impactResult struct {
	Axis         string                   `json:"axis,omitempty"`
	HealthWindow *dto.ChannelHealthWindow `json:"health_window,omitempty"`
	dto.ChannelObservabilityPage[*impactRow]
	View           string                          `json:"view"`
	Dimension      string                          `json:"model_dimension"`
	Summary        impactRow                       `json:"summary"`
	Bands          []int64                         `json:"bands"`
	Groups         []*impactRow                    `json:"groups"`
	GroupTotal     int                             `json:"group_total"`
	ColumnPage     int                             `json:"column_page"`
	ColumnPageSize int                             `json:"column_page_size"`
	Coverage       dto.ChannelErrorCoverage        `json:"coverage"`
	Reliable       bool                            `json:"reliable"`
	Config         model.ChannelSpeedMonitorConfig `json:"config"`
	Minimum        int                             `json:"minimum"`
}

func GetChannelImpact(q ChannelObservabilityQuery) (any, error) {
	if err := ensureChannelAnalyticsAvailable(); err != nil {
		return nil, err
	}
	index, err := impactGroups(&q)
	if err != nil {
		return nil, err
	}
	hashes := q.Groups
	q.Groups = nil
	o := q.Impact
	config, scopes, err := model.ReadChannelSpeedMonitorConfig()
	if err != nil {
		return nil, err
	}
	options := model.ChannelPerformanceQuery{}
	if o.Monitor {
		if o.Revision != "" && (o.Revision != strconv.FormatInt(config.Revision, 10) || config.ModelDimension != q.ModelDimension) {
			return nil, invalidChannelAnalyticsQuery("Refresh")
		}
		if len(q.DataOrigins) != 1 || q.DataOrigins[0] != "live" || len(q.TrafficSources) != 1 || q.TrafficSources[0] != "relay" {
			return nil, invalidChannelAnalyticsQuery("live relay only")
		}
		options.Scopes, err = resolveChannelPerformanceMonitorScopes(scopes)
		if err != nil {
			return nil, err
		}
		q.ModelDimension = config.ModelDimension
	}
	options.Requested = q.ModelDimension == "requested"
	options.Display = channelObservabilityAttemptFilter(q.ChannelAnalyticsQuery)
	options.Display.GroupHashes = hashes
	selected := channelAnalyticsFailureFilter(q.ChannelAnalyticsQuery)
	selected.ExactGroupHashes = hashes
	selected.ImpactScope = &options
	// 只有本次窗口内发生过身份变化的分组需要额外的分区。
	metricDates, eventDates := map[string]int64{}, map[string]int64{}
	for hash, group := range index {
		if group.from <= q.StartTimestamp || len(hashes) > 0 && !slices.Contains(hashes, hash) {
			continue
		}
		eventDates[hash] = group.from
		metricDates[hash] = floorTimestamp(group.from, q.BucketSeconds)
	}
	if len(hashes) > 0 {
		options.Display.GroupValidFrom, selected.GroupValidFrom = metricDates, eventDates
		metricDates, eventDates = nil, nil
	}
	if len(eventDates) > 400 {
		return nil, invalidChannelAnalyticsQuery("too many combinations; narrow filters")
	}
	db := q.logDB()
	resolve := func(hash, code string) impactGroup {
		if code == "__other__" || hash == channelmetrics.SHA256String("__other__") {
			return impactGroup{}
		}
		if g, ok := index[hash]; ok {
			return g
		}
		if _, err := hex.DecodeString(hash); err != nil || len(hash) != 64 || hash == channelmetrics.SHA256String("") {
			return impactGroup{}
		}
		return impactGroup{key: hash, name: code}
	}
	result := impactResult{View: q.View, Dimension: q.ModelDimension, Bands: o.Starts, Config: config, Minimum: channelMetricsEffectiveSetting().HealthMinimumSamples}
	if q.View == "samples" {
		var statuses []model.ImpactStatus
		var events []model.ChannelFailureEvent
		var total int64
		err := db.Transaction(func(tx *gorm.DB) error {
			var readErr error
			statuses, readErr = model.ChannelImpactStatuses(tx, selected, o.ClientStatus)
			if readErr != nil {
				return readErr
			}
			selected.Limit = q.PageSize
			selected.Offset = (q.Page - 1) * q.PageSize
			events, total, readErr = model.QueryChannelFailureEvents(tx, selected)
			return readErr
		}, channelErrorReportTxOptions(db))
		if err != nil {
			return nil, err
		}
		items := make([]map[string]any, 0, len(events))
		for _, e := range events {
			g := resolve(e.GroupHash, e.Group)
			if g.key != "" && g.from > 0 && e.CreatedAt < g.from {
				g = impactGroup{}
			}
			name, hash := e.RequestedModel, e.RequestedModelHash
			if !options.Requested {
				name, hash = e.UpstreamModel, e.UpstreamModelHash
			}
			items = append(items, map[string]any{
				"key": e.EventId, "created_at": e.CreatedAt, "group_key": g.key, "group_name": g.name,
				"model_name": name, "model_hash": hash, "channel_id": e.ChannelId, "channel_name": e.ChannelNameSnapshot,
				"issue_type": e.IssueType, "stage": e.ErrorStage, "status": e.UpstreamStatusCode, "present": e.UpstreamStatusPresent,
				"client_status": e.ClientStatusCode, "client_present": e.ClientStatusPresent, "normalized_status": e.NormalizedStatusCode, "normalized_present": e.NormalizedStatusPresent,
				"outcome": e.Outcome,
				"summary": e.SafeErrorTemplate, "fingerprint": e.Fingerprint, "stream": e.Stream, "eligible": e.QualityEligible,
				"request_id": e.RequestId, "attempt": e.AttemptSeq,
			})
		}
		return map[string]any{"items": items, "statuses": statuses, "page": q.Page, "page_size": q.PageSize, "total": total, "view": q.View, "model_dimension": q.ModelDimension, "start_timestamp": q.StartTimestamp, "end_timestamp": q.EndTimestamp, "expired": q.StartTimestamp < time.Now().Unix()-int64(channelMetricsEffectiveSetting().FailureRetentionDays)*86400}, nil
	}
	meta, err := channelAnalyticsMeta(q.ChannelAnalyticsQuery, options.Display, true)
	if err != nil {
		return nil, err
	}
	settings := channelMetricsEffectiveSetting()
	reliable := channelObservabilityMetricReliable(meta, options.Display, settings) && meta.ReliableFromTs > 0 && q.StartTimestamp >= meta.ReliableFromTs && len(meta.UncoveredChannelTypes) == 0
	if q.View == "overview" {
		result.Reliable = reliable
		options.Rules, options.HealthLevel = settings, q.HealthLevel
		return channelOverview(q, result, meta, options, index, resolve)
	}
	windowReliable := map[int64]bool{}
	if q.View == "windows" {
		// 长窗口的采集缺口不能覆盖短窗口的独立判定。
		for _, start := range o.Starts {
			if start < q.StartTimestamp {
				windowReliable[start] = false
				continue
			}
			windowReliable[start] = reliable
			if reliable || start == q.StartTimestamp {
				continue
			}
			filter := options.Display
			filter.StartTs = start
			quality, err := model.GetChannelMetricDataQuality(db, start, q.EndTimestamp)
			if err != nil {
				return nil, err
			}
			local := meta
			local.InvalidSampleCount = quality.InvalidSampleCount
			local.DimensionOverflowCount = quality.DimensionOverflowCount
			local.DimensionHashCollisionCount = quality.DimensionHashCollisionCount
			local.DroppedMetricEventCount = quality.DroppedMetricEventCount
			local.LastFlushedAt = quality.LastFlushedAt
			windowReliable[start] = channelObservabilityMetricReliable(local, filter, settings) && meta.ReliableFromTs > 0 && start >= meta.ReliableFromTs && len(meta.UncoveredChannelTypes) == 0
		}
	}
	starts := o.Starts
	fresh := int64(0)
	if o.Monitor && q.View != "series" {
		fresh = q.EndTimestamp - q.BucketSeconds
		if fresh > q.StartTimestamp {
			starts = append([]int64{fresh}, starts...)
		}
	}
	var metrics []model.ChannelPerformanceRow
	var failures []model.ImpactFailure
	var trend []model.ChannelErrorTrendRow
	err = db.Transaction(func(tx *gorm.DB) error {
		var readErr error
		if q.View == "error_series" {
			trend, readErr = model.QueryChannelErrorTrend(tx, selected, q.BucketSeconds)
		} else {
			metrics, readErr = model.ChannelImpactMetrics(tx, options, starts, metricDates)
		}
		if readErr != nil || len(metrics) > model.ImpactLimit || !(o.Selected || o.Breakdown || q.View == "errors" || q.View == "error_series") {
			return readErr
		}
		base := selected
		base.Fingerprint, base.IssueType, base.Search, base.Classification = "", "", "", ""
		base.Outcomes, base.ErrorStages, base.FailureOwners = nil, nil, nil
		base.UpstreamStatusCodes, base.ClientStatusCodes = nil, nil
		result.Coverage, _, readErr = channelErrorReportCoverage(tx, q, model.ChannelErrorAggregateQuery{Base: base, Attempts: options.Display}, meta)
		if readErr != nil {
			return readErr
		}
		if len(hashes) > 0 {
			unattributed, checkErr := model.CountUnattributedChannelFailures(tx, base)
			if checkErr != nil {
				return checkErr
			}
			if unattributed > 0 {
				result.Coverage.Complete = false
				result.Coverage.Reasons = append(result.Coverage.Reasons, "unattributed_dimensions")
			}
		}
		if q.View == "error_series" {
			return nil
		}
		if o.Breakdown {
			selected.IssueType = ""
		}
		failures, readErr = model.ChannelImpactFailures(tx, selected, options, q.View == "errors", eventDates)
		return readErr
	}, channelErrorReportTxOptions(db))
	if err != nil {
		return nil, err
	}
	if q.View == "error_series" {
		slices.SortFunc(trend, func(a, b model.ChannelErrorTrendRow) int { return cmp.Compare(b.BucketTs, a.BucketTs) })
		start := min(len(trend), (q.Page-1)*q.PageSize)
		points := make([]dto.ChannelErrorTrendPoint, 0, q.PageSize)
		for _, point := range trend[start:min(len(trend), start+q.PageSize)] {
			points = append(points, dto.ChannelErrorTrendPoint{BucketTs: point.BucketTs, Count: point.Count})
		}
		return map[string]any{"view": q.View, "items": points, "page": q.Page, "page_size": q.PageSize, "total": len(trend), "start_timestamp": q.StartTimestamp, "end_timestamp": q.EndTimestamp, "model_dimension": q.ModelDimension, "coverage": result.Coverage}, nil
	}
	if len(metrics) > model.ImpactLimit {
		return nil, invalidChannelAnalyticsQuery("too many combinations; narrow filters")
	}
	result.Reliable = reliable
	rows := map[string]*impactRow{}
	summary := &result.Summary
	summary.Types = map[string]int64{}
	if q.View == "series" {
		end := q.EndTimestamp
		for _, start := range starts {
			k := strconv.FormatInt(start, 10)
			rows[k] = &impactRow{Key: k, Start: start, End: end}
			end = start
		}
	}
	entity := func(i model.ChannelPerformanceIdentity, id int, name string, at int64, event bool) *impactRow {
		g := resolve(i.GroupHash, i.GroupCode)
		from := g.from
		if !event {
			from = floorTimestamp(from, q.BucketSeconds)
		}
		if at < from {
			g = impactGroup{}
		}
		k := g.key
		if k == "" {
			k = "unknown:" + i.GroupHash
		}
		r := impactRow{GroupName: g.name, GroupKey: g.key}
		if q.View == "models" || o.Axis == "models" {
			k += "/" + i.ModelHash
			r.ModelHash = i.ModelHash
			r.ModelName = i.ModelName
		}
		if q.View == "channels" || o.ByChannel || o.Axis == "channels" {
			k += "/" + strconv.Itoa(id)
			r.ChannelID = id
			r.ChannelName = name
		}
		if old := rows[k]; old != nil {
			return old
		}
		r.Key = k
		rows[k] = &r
		return &r
	}
	for _, m := range metrics {
		summary.add(m, o.Selected || q.View == "errors")
		if q.View == "series" {
			rows[strconv.FormatInt(m.BucketTs, 10)].add(m, false)
			continue
		}
		r := entity(m.ChannelPerformanceIdentity, m.ChannelID, m.ChannelName, m.FirstBucket, false)
		r.add(m, o.Selected || q.View == "errors")
		if q.View == "windows" {
			if r.Cells == nil {
				r.Cells = map[string]*impactRow{}
			}
			for _, start := range starts {
				key := strconv.FormatInt(start, 10)
				if r.Cells[key] == nil {
					r.Cells[key] = &impactRow{Start: start, End: q.EndTimestamp}
				}
				if start >= q.StartTimestamp && m.BucketTs >= start {
					r.Cells[key].add(m, false)
				}
			}
		}
	}
	complete := reliable
	errorsByKey := map[string]*impactRow{}
	if o.Selected || o.Breakdown || q.View == "errors" {
		if o.Selected || q.View == "errors" {
			complete = complete && result.Coverage.Complete
		}
		if len(failures) > model.ImpactLimit {
			return nil, invalidChannelAnalyticsQuery("too many errors; narrow filters")
		}
		for _, f := range failures {
			if f.QualityEligible {
				summary.Types[f.IssueType] += f.Count
			}
			if q.IssueType != "" && f.IssueType != q.IssueType {
				continue
			}
			groupIdentity := resolve(f.GroupHash, f.GroupCode)
			if groupIdentity.key == "" || groupIdentity.from > 0 && f.FirstSeen < groupIdentity.from {
				result.Coverage.Complete = false
				complete = false
				if !slices.Contains(result.Coverage.Reasons, "unattributed_dimensions") {
					result.Coverage.Reasons = append(result.Coverage.Reasons, "unattributed_dimensions")
				}
			}
			r := entity(f.ChannelPerformanceIdentity, f.ChannelID, f.ChannelName, f.FirstSeen, true)
			summary.Records += f.Count
			r.Records += f.Count
			r.LastSeen = max(r.LastSeen, f.LastSeen)
			if f.QualityEligible && (o.Selected || q.View == "errors") {
				summary.Failures += f.Count
				r.Failures += f.Count
			}
			if q.View != "errors" {
				continue
			}
			key := f.Fingerprint
			if errorsByKey[key] == nil {
				errorsByKey[key] = &impactRow{Key: key, Fingerprint: key, Summary: f.ErrorSummary, Calls: summary.Calls, Cells: map[string]*impactRow{}}
			}
			e := errorsByKey[key]
			e.Records += f.Count
			e.LastSeen = max(e.LastSeen, f.LastSeen)
			if e.Cells[r.Key] == nil {
				e.Cells[r.Key] = &impactRow{Calls: r.Calls}
			}
			cell := e.Cells[r.Key]
			cell.Records += f.Count
			cell.LastSeen = max(cell.LastSeen, f.LastSeen)
			if f.QualityEligible {
				cell.Failures += f.Count
				e.Failures += f.Count
			}
		}
		if q.IssueType == "client_cancelled" || q.IssueType == "client_error" || q.IssueType == "unknown" || summary.Records > 0 && o.Selected && summary.Failures == 0 {
			complete = false
		}
	}
	finish := func(r *impactRow) {
		if ok, exists := windowReliable[r.Start]; exists {
			if r.Start < q.StartTimestamp {
				r.Reason = "Outside retention"
				return
			}
			r.finish(0, ok, ok, int64(config.AlertMinimumSamples), 0)
			return
		}
		r.finish(summary.Failures, reliable, complete, int64(config.AlertMinimumSamples), fresh)
	}
	finish(summary)
	items := make([]*impactRow, 0, len(rows))
	for _, r := range rows {
		finish(r)
		for _, cell := range r.Cells {
			finish(cell)
		}
		items = append(items, r)
	}
	order := func(a, b *impactRow) int {
		if q.SortBy == "recent" {
			return cmp.Or(cmp.Compare(b.LastSeen, a.LastSeen), cmp.Compare(a.Key, b.Key))
		}
		if (q.SortBy == "count" || q.SortBy == "") && (q.View == "errors" || o.Selected && !complete) {
			return cmp.Or(cmp.Compare(b.Records, a.Records), cmp.Compare(b.LastSeen, a.LastSeen), cmp.Compare(a.Key, b.Key))
		}
		if q.View == "series" {
			return cmp.Compare(b.Start, a.Start)
		}
		if q.View == "windows" {
			k := strconv.FormatInt(starts[0], 10)
			return cmp.Or(impactCompare(a.Cells[k], b.Cells[k], q.SortBy), cmp.Compare(a.Key, b.Key))
		}
		return impactCompare(a, b, q.SortBy)
	}
	slices.SortFunc(items, order)
	if q.View == "errors" {
		result.GroupTotal = len(items)
		offset := min(len(items), (o.ColumnPage-1)*o.ColumnPageSize)
		result.Groups = items[offset:min(len(items), offset+o.ColumnPageSize)]
		items = make([]*impactRow, 0, len(errorsByKey))
		for _, e := range errorsByKey {
			finish(e)
			if e.Records > 0 && e.Failures == 0 {
				e.Rate = nil
				e.Share = nil
			}
			items = append(items, e)
		}
		slices.SortFunc(items, order)
	}
	total := len(items)
	offset := min(total, (q.Page-1)*q.PageSize)
	items = items[offset:min(total, offset+q.PageSize)]
	ids := map[int]struct{}{}
	for _, g := range result.Groups {
		if g.ChannelID > 0 {
			ids[g.ChannelID] = struct{}{}
		}
	}
	for _, r := range items {
		if r.ChannelID > 0 {
			ids[r.ChannelID] = struct{}{}
		}
		if q.View == "errors" {
			cells := map[string]*impactRow{}
			for _, g := range result.Groups {
				cell := r.Cells[g.Key]
				if cell == nil {
					cell = &impactRow{Calls: g.Calls}
				}
				finish(cell)
				if r.Failures == 0 || cell.Records > 0 && cell.Failures == 0 {
					cell.Rate = nil
					cell.Share = nil
				}
				cells[g.Key] = cell
			}
			r.Cells = cells
		}
	}
	if len(ids) > 0 {
		channels, err := channelObservabilityChannels(ids)
		if err != nil {
			return nil, err
		}
		for _, r := range append(items[:len(items):len(items)], result.Groups...) {
			if name := channels[r.ChannelID].Name; name != "" {
				r.ChannelName = name
			}
		}
	}
	result.ChannelObservabilityPage = channelObservabilityPage(q.ChannelAnalyticsQuery, meta, items, int64(total))
	result.ColumnPage = o.ColumnPage
	result.ColumnPageSize = o.ColumnPageSize
	return result, nil
}
