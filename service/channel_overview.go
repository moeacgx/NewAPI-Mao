package service

import (
	"cmp"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/channel_metrics_setting"
	"gorm.io/gorm"
)

// 仅总表返回组合计数和健康证据，原有影响分析各视图保持各自的维度。
type overviewMetrics struct {
	GroupCount    int                       `json:"group_count"`
	Attention     int                       `json:"attention"`
	Abnormal      int                       `json:"abnormal"`
	Streaming     bool                      `json:"streaming"`
	Stream        *bool                     `json:"stream,omitempty"`
	HealthLevel   string                    `json:"health_level,omitempty"`
	HealthReasons []dto.ChannelHealthReason `json:"health_reasons,omitempty"`
	groups        map[string]bool
}

type overviewIdentity struct {
	group, model string
	channel      int
	stream       bool
}

type overviewHealth struct {
	source  *model.ChannelPerformanceRow
	reasons []dto.ChannelHealthReason
	seen    bool
}

// 优先异常、关注，其次数据不足、正常，与 /health 的渠道判级顺序一致。
func (h *overviewHealth) merge(m *model.ChannelPerformanceRow, name string, rules channel_metrics_setting.ChannelMetricsSetting, details bool) {
	priority := [...]int{1, 0, 2, 3}
	if h.source == nil || priority[m.HealthLevel] > priority[h.source.HealthLevel] {
		if h.source != nil && h.source.HealthLevel == 0 {
			h.reasons = nil
		}
		h.source = m
	}
	if !details || m.HealthLevel == 1 || m.HealthLevel == 0 && h.source.HealthLevel > 0 {
		return
	}
	identity := dto.ChannelObservabilityIdentity{GroupName: name, ModelName: m.ModelName, ModelHash: m.ModelHash}
	for _, reason := range channelHealthReasons(*m, identity, rules) {
		i := slices.IndexFunc(h.reasons, func(old dto.ChannelHealthReason) bool {
			return old.Code == reason.Code && old.Metric == reason.Metric
		})
		if i < 0 {
			h.reasons = append(h.reasons, reason)
		} else if reason.Level == "abnormal" && h.reasons[i].Level != "abnormal" {
			h.reasons[i] = reason
		}
	}
}

func (r *impactRow) addCombination(m model.ChannelPerformanceRow, group string) {
	if r.overviewMetrics == nil {
		r.overviewMetrics = &overviewMetrics{groups: make(map[string]bool)}
	}
	r.add(m, false)
	r.groups[group] = true
	r.GroupCount = len(r.groups)
	r.Streaming = r.Streaming || m.Stream
	if m.HealthLevel >= 2 {
		r.Attention++
	}
	if m.HealthLevel == 3 {
		r.Abnormal++
	}
}

func channelOverview(q ChannelObservabilityQuery, result impactResult, meta dto.ChannelAnalyticsMeta, options model.ChannelPerformanceQuery, index map[string]impactGroup, resolve func(string, string) impactGroup) (impactResult, error) {
	// 名称搜索须先解析当前渠道及分组名称，不能让旧快照决定组合的去留。
	search := strings.ToLower(q.Search)
	hashes := options.Display.GroupHashes
	scope := model.ChannelOverviewScope{Aliases: map[string]string{}, Created: map[string]int64{}}
	selected := len(hashes) > 0
	for hash, group := range index {
		if group.key == "" || selected && !slices.Contains(hashes, hash) {
			continue
		}
		if group.canonical != "" && group.canonical != hash {
			scope.Aliases[hash] = group.canonical
		}
		if group.from > min(q.StartTimestamp, q.HealthWindow.BaselineStart) {
			scope.Created[hash] = floorTimestamp(group.from, q.BucketSeconds)
		}
	}
	if len(scope.Created)+len(scope.Aliases) > 400 {
		return result, invalidChannelAnalyticsQuery("too many combinations; narrow filters")
	}
	if selected {
		options.Display.GroupValidFrom = scope.Created
		scope.Created = nil
	}
	if err := applyChannelHealthWindow(q, &options); err != nil {
		return result, err
	}
	var sourceOptions *model.ChannelPerformanceQuery
	if q.Impact.SourceHealth {
		source := q
		if q.Impact.HealthScope != nil {
			source.ChannelAnalyticsQuery = *q.Impact.HealthScope
		} else {
			// 老页面没有独立来源筛选，仍按本次完整筛选锁定渠道。
			source.Groups = hashes
		}
		source.ModelDimension, source.HealthLevel, source.Search = "requested", -1, ""
		var sourceHashes []string
		if q.Impact.HealthScope != nil {
			if _, err := impactGroups(&source); err != nil {
				return result, err
			}
		}
		sourceHashes, source.Groups = source.Groups, nil
		sourceFilter := channelObservabilityAttemptFilter(source.ChannelAnalyticsQuery)
		sourceFilter.GroupHashes = sourceHashes
		created := map[string]int64{}
		for hash, g := range index {
			if g.from > q.HealthWindow.BaselineStart {
				created[hash] = floorTimestamp(g.from, q.BucketSeconds)
			}
		}
		sourceFilter.Overview = &model.ChannelOverviewScope{Created: created}
		candidate := model.ChannelPerformanceQuery{Display: sourceFilter, Requested: true, Rules: options.Rules}
		if err := applyChannelHealthWindow(source, &candidate); err != nil {
			return result, err
		}
		sourceOptions = &candidate
	}
	db := q.logDB()
	var metrics, evidence, sourceEvidence []model.ChannelPerformanceRow
	err := db.Transaction(func(tx *gorm.DB) error {
		var readErr error
		if sourceOptions != nil {
			sourceEvidence, readErr = model.QueryChannelOverviewHealth(tx, *sourceOptions)
			if readErr != nil {
				return readErr
			}
		}
		metrics, evidence, readErr = model.QueryChannelOverview(tx, options, scope)
		return readErr
	}, channelErrorReportTxOptions(db))
	if err != nil {
		return result, err
	}
	if len(metrics) > model.ImpactLimit || len(evidence) > model.ImpactLimit || len(sourceEvidence) > model.ImpactLimit {
		return result, invalidChannelAnalyticsQuery("too many combinations; narrow filters")
	}
	identity := func(m *model.ChannelPerformanceRow) overviewIdentity {
		return overviewIdentity{cmp.Or(scope.Aliases[m.GroupHash], m.GroupHash), m.ModelHash, m.ChannelID, m.Stream}
	}
	details := q.Impact.Axis == "records" || q.Impact.Axis == "attention"
	health := make(map[overviewIdentity]*overviewHealth, len(evidence))
	for i := range evidence {
		m := &evidence[i]
		key := identity(m)
		if health[key] == nil {
			health[key] = &overviewHealth{}
		}
		health[key].merge(m, resolve(m.GroupHash, m.GroupCode).name, options.Rules, details)
	}
	channelHealth := make(map[int]int, len(health))
	if q.Impact.SourceHealth {
		for i := range sourceEvidence {
			m := &sourceEvidence[i]
			if level, ok := channelHealth[m.ChannelID]; !ok || [...]int{1, 0, 2, 3}[m.HealthLevel] > [...]int{1, 0, 2, 3}[level] {
				channelHealth[m.ChannelID] = m.HealthLevel
			}
		}
	}
	// 健康下钻允许当期新出现的组合，不能把健康窗口的用量带进统计窗口。
	if q.Impact.SourceHealth {
		matched := metrics[:0]
		for i := range metrics {
			if h := health[identity(&metrics[i])]; h != nil {
				h.seen = true
				matched = append(matched, metrics[i])
			}
		}
		metrics = matched
		for _, h := range health {
			if h.seen {
				continue
			}
			m := h.source
			metrics = append(metrics, model.ChannelPerformanceRow{
				ChannelPerformanceIdentity: m.ChannelPerformanceIdentity, ChannelID: m.ChannelID, ChannelName: m.ChannelName, Stream: m.Stream,
			})
		}
	}
	ids := map[int]struct{}{}
	for _, m := range metrics {
		ids[m.ChannelID] = struct{}{}
	}
	channels, err := channelObservabilityChannels(ids)
	if err != nil {
		return result, err
	}
	result.Axis, result.HealthWindow = q.Impact.Axis, &q.HealthWindow
	result.Summary.overviewMetrics = &overviewMetrics{groups: make(map[string]bool)}
	rows := map[string]*impactRow{}
	for _, m := range metrics {
		h := health[identity(&m)]
		if h != nil {
			m.HealthLevel = h.source.HealthLevel
		}
		if q.Impact.SourceHealth {
			level, ok := channelHealth[m.ChannelID]
			if !ok || q.HealthLevel >= 0 && level != q.HealthLevel {
				continue
			}
		}
		if !q.Impact.SourceHealth && q.HealthLevel >= 0 && m.HealthLevel != q.HealthLevel {
			continue
		}
		if result.Axis == "attention" && m.HealthLevel < 2 {
			continue
		}
		g := resolve(m.GroupHash, m.GroupCode)
		name := cmp.Or(channels[m.ChannelID].Name, m.ChannelName)
		id := strconv.Itoa(m.ChannelID)
		if search != "" && !strings.Contains(strings.ToLower(m.ModelName), search) && !strings.Contains(strings.ToLower(name), search) && !strings.Contains(strings.ToLower(g.name), search) && search != id {
			continue
		}
		group := cmp.Or(g.key, "unknown:"+m.GroupHash)
		result.Summary.addCombination(m, group)
		key := group
		switch result.Axis {
		case "models":
			key = m.ModelHash
		case "channels":
			key = id
		case "records", "attention":
			key = group + "/" + m.ModelHash + "/" + id + "/" + strconv.FormatBool(m.Stream)
		}
		r := rows[key]
		if r == nil {
			r = &impactRow{Key: key}
			rows[key] = r
		}
		r.addCombination(m, group)
		switch result.Axis {
		case "models":
			r.ModelHash, r.ModelName = m.ModelHash, m.ModelName
		case "channels":
			r.ChannelID, r.ChannelName = m.ChannelID, name
		case "groups":
			r.GroupKey, r.GroupName = g.key, g.name
		default:
			r.GroupKey, r.GroupName = g.key, g.name
			r.ModelHash, r.ModelName = m.ModelHash, m.ModelName
			r.ChannelID, r.ChannelName, r.Stream = m.ChannelID, name, &m.Stream
			r.HealthLevel = channelHealthLevels[m.HealthLevel]
			if h != nil {
				r.HealthReasons = h.reasons
				sortChannelHealthReasons(r.HealthReasons)
			} else {
				identity := dto.ChannelObservabilityIdentity{GroupName: g.name, ModelName: m.ModelName, ModelHash: m.ModelHash}
				r.HealthReasons = channelHealthReasons(m, identity, options.Rules)
			}
		}
	}
	finish := func(r *impactRow) {
		r.finish(result.Summary.Failures, result.Reliable, result.Reliable, int64(result.Config.AlertMinimumSamples), 0)
	}
	finish(&result.Summary)
	items := make([]*impactRow, 0, len(rows))
	for _, r := range rows {
		finish(r)
		items = append(items, r)
	}
	slices.SortFunc(items, func(a, b *impactRow) int {
		switch q.SortBy {
		case "attention":
			return cmp.Or(cmp.Compare(b.Attention, a.Attention), impactCompare(a, b, "calls"))
		case "output":
			return cmp.Or(cmp.Compare(b.cacheUsage.CacheUsageOutput, a.cacheUsage.CacheUsageOutput), cmp.Compare(b.cacheUsage.CacheUsageOutputCount, a.cacheUsage.CacheUsageOutputCount), impactCompare(a, b, "calls"))
		}
		return impactCompare(a, b, cmp.Or(q.SortBy, "calls"))
	})
	offset := min(len(items), (q.Page-1)*q.PageSize)
	result.ChannelObservabilityPage = channelObservabilityPage(q.ChannelAnalyticsQuery, meta, items[offset:min(len(items), offset+q.PageSize)], int64(len(items)))
	return result, nil
}
