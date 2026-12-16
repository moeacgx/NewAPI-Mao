/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/

export type AnalyticsRange =
  | '1h'
  | '6h'
  | '24h'
  | 'today'
  | 'yesterday'
  | '7d'
  | 'custom'
export type ModelDimension = 'requested' | 'upstream'
export type StatusScope = 'upstream' | 'client'

export type ChannelDrill = (
  channelId: number,
  context: {
    group?: string
    modelHash?: string
    dimension: ModelDimension
    stream: boolean
    start?: number
    end?: number
  }
) => void

export type AnalyticsFilters = {
  range: AnalyticsRange
  customStart: number
  customEnd: number
  granularity: string
  channelId: string
  channelType: string
  group: string
  requestedModel: string
  requestedModelHash: string
  upstreamModel: string
  upstreamModelHash: string
  outcome: string
  statusCode: string
  stream: string
  trafficSource: string
  dataOrigin: string
}

export type AnalyticsMeta = {
  generated_at: number
  reliable_from_ts: number
  data_start_ts: number
  data_end_ts: number
  last_flushed_at: number
  runtime_pending_batch_count: number
  runtime_flush_failure_count: number
  runtime_last_flush_error_at: number
  bucket_level: string
  bucket_seconds: number
  retention_days: number
  partial: boolean
  detail_available: boolean
  uncovered_channel_types: number[]
  invalid_sample_count: number
  dimension_overflow_count: number
  dropped_metric_event_count: number
  dropped_failure_event_count: number
  dimension_hash_collision_count: number
  backfill?: {
    status: string
    total_rows: number
    scanned_rows: number
    converted_rows: number
    skipped_rows: number
    last_error?: string
  }
}

export type AnalyticsSummary = {
  final_request_count: number
  channel_attempt_count: number
  upstream_call_count: number
  failed_attempt_count: number
  retry_count: number
  client_success_rate: number | null
  channel_quality_success_rate: number | null
  attempt_success_rate: number | null
  retry_rate: number | null
  usage_sample_count: number
  input_tokens_total: number
  uncached_input_tokens: number
  output_tokens: number
  total_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  cache_paired_input_tokens: number | null
  cache_paired_read_tokens: number | null
  cache_read_ratio: number | null
  cache_reported_write_tokens: number | null
  cache_request_hit_rate: number | null
  cache_token_hit_rate: number | null
  charged_quota: number
  charged_micro_usd: number
  avg_latency_ms: number | null
  p95_latency_ms: number | null
  avg_ttft_ms: number | null
  p95_ttft_ms: number | null
}

export type SummaryResponse = {
  summary: AnalyticsSummary
  meta: AnalyticsMeta
}

export type TrendPoint = {
  bucket_ts: number
  final_request_count: number
  channel_attempt_count: number
  upstream_call_count: number
  failed_attempt_count: number
  total_tokens: number
}

export type TrendResponse = {
  points: TrendPoint[]
  meta: AnalyticsMeta
}

export type StatusCodeItem = {
  status_present: boolean
  status_code: number
  label: string
  count: number
}

export type ErrorStageItem = {
  error_stage: string
  count: number
}

export type StatusResponse = {
  items: StatusCodeItem[]
  error_stages: ErrorStageItem[]
  meta: AnalyticsMeta
}

export type ChannelAnalyticsItem = {
  channel_id: number
  channel_name: string
  channel_type: number
  channel_type_name: string
  group?: string
  channel_attempt_count: number
  failure_count: number
  retry_count: number
  channel_quality_success_rate: number | null
  attempt_success_rate: number | null
  usage_sample_count: number
  input_tokens_total: number
  uncached_input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  cache_request_hit_rate: number | null
  cache_token_hit_rate: number | null
  avg_latency_ms: number | null
  p95_latency_ms: number | null
  avg_ttft_ms: number | null
  p95_ttft_ms: number | null
  charged_quota: number
  charged_micro_usd: number
  last_failure_at: number
  top_status_codes: StatusCodeItem[]
}

export type ModelAnalyticsItem = ChannelAnalyticsItem & {
  requested_model?: string
  upstream_model?: string
  model_hash?: string
}

export type PagedResponse<T> = {
  items: T[]
  total: number
  page: number
  page_size: number
  meta: AnalyticsMeta
}

export type StabilityWindow = {
  window_seconds: number
  channel_attempt_count: number
  failure_count: number
  quality_eligible_count: number
  quality_success_rate: number | null
  attempt_success_rate: number | null
  retry_count: number
  retry_rate: number | null
  partial_response_count: number
  upstream_call_count: number
  upstream_status_coverage_rate: number | null
  upstream_429_count: number
  upstream_4xx_count: number
  upstream_5xx_count: number
  live_event_count: number
  legacy_event_count: number
  live_event_rate: number | null
  minimum_sample_count: number
  sample_sufficient: boolean
  total_tokens: number
  cache_token_hit_rate: number | null
  p95_latency_ms: number | null
  p95_ttft_ms: number | null
  last_failure_bucket_ts: number
}

export type StabilityItem = {
  key: string
  group?: string
  group_name?: string
  channel_id?: number
  channel_name?: string
  channel_type?: number
  channel_type_name?: string
  requested_model?: string
  upstream_model?: string
  model_hash?: string
  windows: StabilityWindow[]
}

export type StabilityResponse = PagedResponse<StabilityItem> & {
  dimension: string
}

export type FailureItem = {
  event_id: string
  created_at: number
  request_id: string
  attempt_seq: number
  retry_planned: boolean
  channel_id: number
  channel_name: string
  channel_type: number
  requested_model: string
  upstream_model: string
  group: string
  traffic_source: string
  data_origin: string
  outcome: string
  failure_owner: string
  partial_response: boolean
  error_stage: string
  upstream_status_present: boolean
  upstream_status_code: number
  normalized_status_present: boolean
  normalized_status_code: number
  client_status_present: boolean
  client_status_code: number
  latency_ms: number
  ttft_present: boolean
  ttft_ms: number
  retry_reason: string
  error_summary: string
}

export type FilterChannel = {
  channel_id: number
  channel_name: string
  channel_type: number
}

export type FilterType = { value: number; label: string }
export type FilterGroup = { code: string; name: string }
export type FilterModel = {
  value: string
  label: string
  model: string
  model_hash: string
}

export type FilterResponse = {
  channels: FilterChannel[]
  channel_types: FilterType[]
  groups: FilterGroup[]
  requested_models: string[]
  upstream_models: string[]
  requested_model_options: FilterModel[]
  upstream_model_options: FilterModel[]
  outcomes: string[]
  traffic_sources: string[]
  data_origins: string[]
  meta: AnalyticsMeta
}

export type ProbeChannel = {
  group_details?: Array<{ code: string; name: string }>
  id: number
  name: string
  type: number
  status: number
  models: string | string[]
  response_time?: number
  test_time?: number
}

export type ProbeResult = {
  success: boolean
  duration?: number
  message?: string
  model: string
  testedAt: number
}

export type HealthLevel =
  | 'normal'
  | 'attention'
  | 'abnormal'
  | 'insufficient_data'

export type HealthReason = {
  code: string
  level: HealthLevel
  metric?: string
  group?: string
  group_name?: string
  model?: string
  model_hash?: string
  stream?: boolean
  current_value?: number | null
  baseline_value?: number | null
  current_samples?: number | null
  baseline_samples?: number | null
  current_coverage?: number | null
  baseline_coverage?: number | null
  threshold?: number | null
  minimum_current_samples?: number | null
  minimum_baseline_samples?: number | null
  minimum_coverage?: number | null
  minimum_current_value?: number | null
}

export type HealthWindow = {
  current_start_timestamp: number
  current_end_timestamp: number
  baseline_start_timestamp: number
  baseline_end_timestamp: number
}

export type ModelPerformanceChannel = {
  channel_id: number
  channel_name: string
  channel_type: number
  channel_type_name?: string
  stream: boolean
  channel_attempt_count: number
  failure_count: number
  quality_eligible_count: number
  quality_success_count: number
  channel_quality_success_rate: number | null
  attempt_success_rate: number | null
  usage_sample_count: number
  output_tokens: number
  stream_tps: number | null
  nonstream_tps: number | null
  generation_sample_count: number
  generation_candidate_count: number
  generation_output_tokens: number
  generation_duration_ms: number
  generation_coverage: number | null
  generation_exclusions?: Record<string, number>
  ttft_sample_count: number
  ttft_coverage: number | null
  avg_ttft_ms: number | null
  speed_rank_eligible?: boolean
  health_level: HealthLevel
  health_reasons: HealthReason[]
}

export type ModelPerformanceItem = {
  group?: string
  group_name?: string
  model: string
  model_hash: string
  model_name: string
  channel_total: number
  channel_page: number
  channel_page_size: number
  channels: ModelPerformanceChannel[]
}

export type ModelPerformanceResponse = PagedResponse<ModelPerformanceItem> & {
  start_timestamp: number
  end_timestamp: number
  health_window?: HealthWindow
}

export type PerformanceTrendPoint = ModelPerformanceChannel & {
  bucket_ts: number
  group?: string
  group_name?: string
  model: string
  model_hash: string
  model_name: string
}

export type PerformanceTrendResponse = {
  points: PerformanceTrendPoint[]
  total?: number
  page?: number
  page_size?: number
  start_timestamp: number
  end_timestamp: number
  meta: AnalyticsMeta
}

export type HealthItem = {
  channel_id: number
  channel_name: string
  channel_type: number
  health_level: HealthLevel
  health_reasons: HealthReason[]
  channel_attempt_count: number
  affected_model_count: number
}

export type HealthResponse = PagedResponse<HealthItem> & {
  level_counts: Partial<Record<HealthLevel, number>>
  health_window: HealthWindow
  baseline_start_timestamp: number
  baseline_end_timestamp: number
}

export type Coverage = {
  source: string
  complete: boolean | null
  recorded_failure_count: number
  terminal_failure_count: number | null
  classified_failure_count: number | null
  unclassified_failure_count?: number | null
  coverage_rate: number | null
  range_start_timestamp?: number
  range_end_timestamp?: number
  detail_retention_start_timestamp?: number
  reasons?: string[]
}

export type RatioFields = {
  failure_denominator?: number | null
  error_denominator?: number | null
  attempt_denominator?: number | null
  failure_share?: number | null
  error_share?: number | null
  channel_incidence_rate?: number | null
  low_sample?: boolean
}

export type IssueItem = RatioFields & {
  issue_type: string
  count: number
  first_seen_at: number
  last_seen_at: number
  group?: string
  group_name?: string
  channel_id?: number
  channel_name?: string
  channel_type?: number
  model?: string
  model_name?: string
  model_hash?: string
  channel_attempt_count?: number
}

export type IssuesResponse = PagedResponse<IssueItem> & {
  start_timestamp: number
  end_timestamp: number
  coverage?: Coverage
}

export type ErrorItem = RatioFields & {
  fingerprint: string
  issue_type: string
  error_code: string
  error_stage: string
  failure_owner: string
  outcome: string
  stream_end_reason?: string
  upstream_status_present: boolean
  upstream_status_code: number
  error_summary: string
  count: number
  first_seen_at: number
  last_seen_at: number
  channel_id?: number
  channel_name?: string
  channel_type?: number
  model?: string
  model_name?: string
  model_hash?: string
  group?: string
  group_name?: string
}

export type MatrixCell = {
  fingerprint: string
  channel_id: number
  channel_name?: string
  count: number
  error_denominator?: number | null
  error_code?: string
  error_summary?: string
  issue_type?: string
}

export type ErrorsResponse = PagedResponse<ErrorItem> & {
  start_timestamp: number
  end_timestamp: number
  coverage?: Coverage
  matrix?: MatrixCell[]
  matrix_axis?: {
    kind: string
    offset: number
    total: number
  }
}

export type ErrorTrendPoint = {
  bucket_ts: number
  count: number
}

export type ErrorTrendResponse = {
  points: ErrorTrendPoint[]
  start_timestamp: number
  end_timestamp: number
  coverage?: Coverage
}
