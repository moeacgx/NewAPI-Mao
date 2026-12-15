/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import type { TFunction } from 'i18next'

import type {
  Coverage,
  ErrorTrendPoint,
  HealthLevel,
  HealthReason,
  HealthWindow,
  RatioFields,
} from './types'
import { formatDateTime } from './utils'

export const HEALTH_LEVELS: HealthLevel[] = [
  'abnormal',
  'attention',
  'normal',
  'insufficient_data',
]

const HEALTH_META: Record<
  HealthLevel,
  { label: string; tone: 'bad' | 'warn' | 'good' | 'muted'; rank: number }
> = {
  abnormal: { label: 'Abnormal', tone: 'bad', rank: 0 },
  attention: { label: 'Needs attention', tone: 'warn', rank: 1 },
  insufficient_data: { label: 'Insufficient data', tone: 'muted', rank: 2 },
  normal: { label: 'Health: normal', tone: 'good', rank: 3 },
}

export function healthMeta(level: HealthLevel | string | undefined) {
  const key = (level as HealthLevel) ?? 'insufficient_data'
  return HEALTH_META[key] ?? HEALTH_META.insufficient_data
}

export function healthRank(level: HealthLevel | string | undefined) {
  return healthMeta(level).rank
}

export function worstHealth(levels: Array<HealthLevel | string | undefined>) {
  let worst: HealthLevel = 'insufficient_data'
  let rank = Number.POSITIVE_INFINITY
  for (const level of levels) {
    const candidateRank = healthRank(level)
    if (candidateRank < rank) {
      rank = candidateRank
      worst = level as HealthLevel
    }
  }
  return worst
}

export function formatRatio(value: number | null | undefined, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—'
  }
  return `${(value * 100).toFixed(digits)}%`
}

export function formatRatioValue(value: number | null | undefined, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—'
  }
  return `${(value * 100).toFixed(digits)}%`
}

export function formatTps(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—'
  }
  return value >= 100 ? value.toFixed(0) : value.toFixed(1)
}

export function shortenFingerprint(value: string | undefined) {
  if (!value) return '—'
  return value.length > 16 ? `${value.slice(0, 12)}…` : value
}

export function statusSemantics(
  present: boolean | undefined,
  code: number | undefined,
  t: TFunction
): {
  label: string
  explanation: string
  tone: 'good' | 'warn' | 'bad' | 'muted'
} {
  if (present === false) {
    return {
      label: t('Status unknown'),
      explanation: t('No upstream HTTP status was captured for this attempt.'),
      tone: 'muted',
    }
  }
  if (!code) {
    return {
      label: t('No HTTP response'),
      explanation: t(
        'The upstream did not return an HTTP status, for example because the request timed out or the connection failed.'
      ),
      tone: 'bad',
    }
  }
  if (code >= 200 && code < 300) {
    return {
      label: `HTTP ${code}`,
      explanation: t('The upstream accepted and answered the request.'),
      tone: 'good',
    }
  }
  if (code === 401 || code === 403) {
    return {
      label: `HTTP ${code}`,
      explanation: t('The upstream rejected the channel credentials.'),
      tone: 'bad',
    }
  }
  if (code === 404) {
    return {
      label: 'HTTP 404',
      explanation: t('The upstream could not find the model or endpoint.'),
      tone: 'warn',
    }
  }
  if (code === 408) {
    return {
      label: 'HTTP 408',
      explanation: t('The upstream reported a request timeout.'),
      tone: 'warn',
    }
  }
  if (code === 413) {
    return {
      label: 'HTTP 413',
      explanation: t('The request body exceeded the upstream limit.'),
      tone: 'warn',
    }
  }
  if (code === 429) {
    return {
      label: 'HTTP 429',
      explanation: t(
        'The upstream rejected the request for rate limiting or insufficient quota; the two causes are counted separately.'
      ),
      tone: 'warn',
    }
  }
  if (code >= 500 && code < 600) {
    return {
      label: `HTTP ${code}`,
      explanation: t('The upstream service failed while handling the request.'),
      tone: 'bad',
    }
  }
  if (code >= 400 && code < 500) {
    return {
      label: `HTTP ${code}`,
      explanation: t('The upstream rejected the request.'),
      tone: 'warn',
    }
  }
  return {
    label: `HTTP ${code}`,
    explanation: t('The upstream returned an unexpected status.'),
    tone: 'warn',
  }
}

const ISSUE_LABELS: Record<string, string> = {
  timeout: 'Upstream timeout',
  rate_limit: 'Upstream rate limit',
  insufficient_quota: 'Upstream quota exhausted',
  upstream_error: 'Upstream service error',
  transport_error: 'Connection or transport error',
  stream_interrupted: 'Stream interrupted',
  protocol_error: 'Protocol or parsing error',
  client_error: 'Client request error',
  client_cancelled: 'Client cancelled',
  gateway_error: 'Gateway error',
  unknown: 'Unknown cause',
}

const CHANNEL_ATTRIBUTABLE = new Set([
  'timeout',
  'rate_limit',
  'insufficient_quota',
  'upstream_error',
  'transport_error',
  'stream_interrupted',
  'protocol_error',
  'gateway_error',
])

export const ISSUE_TYPES = Object.keys(ISSUE_LABELS).map((value) => ({
  value,
  labelKey: ISSUE_LABELS[value],
  channelAttributable: CHANNEL_ATTRIBUTABLE.has(value),
}))

export function issueLabel(type: string | undefined, t: TFunction) {
  if (!type) return t('Unknown cause')
  return t(ISSUE_LABELS[type] ?? type)
}

export function isChannelAttributable(type: string | undefined) {
  return Boolean(type && CHANNEL_ATTRIBUTABLE.has(type))
}

const STAGE_LABELS: Record<string, string> = {
  auth: 'Authentication',
  authentication: 'Authentication',
  dispatch: 'Dispatch',
  channel_selection: 'Channel selection',
  channel_select: 'Channel selection',
  pre_upstream: 'Before upstream request',
  connect: 'Upstream connection',
  upstream_response: 'Upstream response',
  stream: 'Streaming',
  stream_transfer: 'Streaming',
  parse: 'Protocol parsing',
  parsing: 'Protocol parsing',
  settlement: 'Settlement',
  unfinalized_call: 'Unfinalized call',
  unknown: 'Unknown stage',
}

const OWNER_LABELS: Record<string, string> = {
  channel: 'Channel',
  client: 'Client',
  gateway: 'Gateway',
  unknown: 'Unknown',
}

export function stageLabel(stage: string | undefined, t: TFunction) {
  if (!stage) return t('Unknown stage')
  return t(STAGE_LABELS[stage] ?? stage)
}

export function ownerLabel(owner: string | undefined, t: TFunction) {
  if (!owner) return t('Unknown')
  return t(OWNER_LABELS[owner] ?? owner)
}

export function healthReasonText(reason: HealthReason, t: TFunction) {
  const stream = reason.stream ? t('streaming') : t('non-streaming')
  const minimumSamples = [
    reason.minimum_current_samples !== null &&
    reason.minimum_current_samples !== undefined
      ? t('current samples ≥ {{count}}', {
          count: reason.minimum_current_samples,
        })
      : '',
    reason.minimum_baseline_samples !== null &&
    reason.minimum_baseline_samples !== undefined
      ? t('baseline samples ≥ {{count}}', {
          count: reason.minimum_baseline_samples,
        })
      : '',
    reason.minimum_coverage !== null && reason.minimum_coverage !== undefined
      ? t('coverage ≥ {{value}}', {
          value: formatRatio(reason.minimum_coverage),
        })
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const suffix = minimumSamples ? ` (${minimumSamples})` : ''
  switch (reason.code) {
    case 'quality_success_rate_low':
      return (
        t(
          'Success rate {{value}} is below the {{threshold}} threshold for {{model}} ({{stream}}).',
          {
            value: formatRatio(reason.current_value),
            threshold: formatRatio(reason.threshold),
            model: reason.model || t('this model'),
            stream,
          }
        ) + suffix
      )
    case 'stream_speed_decline':
      return (
        t(
          'Output speed fell from {{baseline}} to {{value}} tokens/s for {{model}} ({{stream}}).',
          {
            baseline: formatTps(reason.baseline_value),
            value: formatTps(reason.current_value),
            model: reason.model || t('this model'),
            stream,
          }
        ) + suffix
      )
    case 'ttft_increase': {
      const threshold = reason.minimum_current_value ?? reason.threshold ?? null
      return (
        t(
          'First-token wait rose from {{baseline}} ms to {{value}} ms for {{model}} ({{stream}}){{threshold}}.',
          {
            baseline: Math.round(Number(reason.baseline_value ?? 0)),
            value: Math.round(Number(reason.current_value ?? 0)),
            model: reason.model || t('this model'),
            stream,
            threshold:
              threshold === null
                ? ''
                : t('; attention threshold {{value}} ms', {
                    value: Math.round(Number(threshold)),
                  }),
          }
        ) + suffix
      )
    }
    case 'insufficient_data':
      return (
        t('Not enough valid samples to judge {{model}} ({{stream}}).', {
          model: reason.model || t('this model'),
          stream,
        }) + suffix
      )
    default:
      return t('Health rule {{code}} was triggered.', { code: reason.code })
  }
}

export function describeHealth(
  level: HealthLevel | undefined,
  reasons: HealthReason[] | undefined,
  t: TFunction
) {
  const meta = healthMeta(level)
  if (!reasons?.length) return t(meta.label)
  return healthReasonText(reasons[0], t)
}

export function coverageMeta(coverage: Coverage | undefined, t: TFunction) {
  if (!coverage) {
    return {
      tone: 'muted' as const,
      label: t('Coverage unknown'),
      detail: t(
        'This response does not report how complete the error records are.'
      ),
    }
  }
  if (coverage.complete) {
    return {
      tone: 'good' as const,
      label: t('Range reconciled'),
      detail: t(
        'Recorded errors match terminal attempts inside the query range; this does not prove that the upstream lost nothing outside the persisted data.'
      ),
    }
  }
  return {
    tone: 'warn' as const,
    label: t('Recorded subset'),
    detail: t(
      'Counts come from saved failure records and may be incomplete. Totals are shown as recorded counts, not as a proven full failure count.'
    ),
  }
}

export function coverageReasonText(reason: string, t: TFunction) {
  if (reason === 'fingerprint_cardinality_limit') {
    return t(
      'Some errors are not classified yet, so the per-error distribution may be incomplete. The limit applies to distinct error fingerprints per node per hour, not to the number of error occurrences.'
    )
  }
  return t(reason)
}

export function coverageNotes(coverage: Coverage | undefined, t: TFunction) {
  const notes: string[] = []
  if (!coverage) return notes
  if (
    coverage.unclassified_failure_count !== null &&
    coverage.unclassified_failure_count !== undefined &&
    coverage.unclassified_failure_count > 0
  ) {
    notes.push(
      t(
        '{{count}} recorded failures are unclassified and are listed separately.',
        {
          count: coverage.unclassified_failure_count,
        }
      )
    )
  }
  for (const reason of coverage.reasons ?? []) {
    notes.push(coverageReasonText(reason, t))
  }
  return notes
}

export function trendKey(point: {
  bucket_ts: number
  group?: string
  model_hash?: string
  channel_id?: number
  stream?: boolean
}) {
  return [
    point.bucket_ts,
    point.group ?? '',
    point.model_hash ?? '',
    point.channel_id ?? '',
    point.stream ? 's' : 'n',
  ].join('|')
}

export function formatWindowRange(
  window: HealthWindow | undefined,
  formatter: Intl.DateTimeFormat
) {
  if (!window) return '—'
  return `${formatter.format(new Date(window.current_start_timestamp * 1000))} – ${formatter.format(
    new Date(window.current_end_timestamp * 1000)
  )}`
}

export function denominatorText(
  fields: RatioFields,
  kind: 'failure' | 'error' | 'attempt',
  t: TFunction
) {
  let value: number | null | undefined
  if (kind === 'failure') value = fields.failure_denominator
  else if (kind === 'error') value = fields.error_denominator
  else value = fields.attempt_denominator
  if (value === null || value === undefined) return t('Unknown denominator')
  return t('{{count}} in denominator', { count: value })
}

export function ratioAvailable(value: number | null | undefined) {
  return value !== null && value !== undefined && Number.isFinite(value)
}

export function fillTrend(
  points: ErrorTrendPoint[],
  start: number | undefined,
  end: number | undefined
) {
  if (!start || !end || end <= start) {
    return points.map((point) => ({
      time: formatDateTime(point.bucket_ts),
      count: point.count,
    }))
  }
  const sorted = [...points].sort(
    (left, right) => left.bucket_ts - right.bucket_ts
  )
  let bucket = Math.max(60, Math.round((end - start) / 24))
  if (sorted.length > 1) {
    const gaps = sorted
      .slice(1)
      .map((point, index) => point.bucket_ts - sorted[index].bucket_ts)
      .filter((gap) => gap > 0)
    if (gaps.length) bucket = Math.min(...gaps)
  }
  const lookup = new Map(
    sorted.map((point) => [Math.floor(point.bucket_ts / bucket), point.count])
  )
  const result: Array<{ time: string; count: number }> = []
  for (let ts = start; ts < end; ts += bucket) {
    result.push({
      time: formatDateTime(ts),
      count: lookup.get(Math.floor(ts / bucket)) ?? 0,
    })
  }
  return result
}
