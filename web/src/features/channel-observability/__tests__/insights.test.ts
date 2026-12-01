/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import {
  coverageNotes,
  coverageReasonText,
  formatRatio,
  healthReasonText,
  statusSemantics,
  trendKey,
  worstHealth,
} from '../insights'
import type { HealthReason } from '../types'

const t = ((key: string, params?: Record<string, unknown>) =>
  String(key).replaceAll(/{{(\w+)}}/g, (_, name) =>
    String(params?.[name] ?? '')
  )) as unknown as TFunction

describe('insight ratios and status semantics', () => {
  it('keeps null unknown and renders a real zero as zero', () => {
    expect(formatRatio(null)).toBe('—')
    expect(formatRatio(undefined)).toBe('—')
    expect(formatRatio(0)).toBe('0.00%')
    expect(formatRatio(0.975)).toBe('97.50%')
  })

  it('separates unknown status, no HTTP response, rate limit and server failure', () => {
    expect(statusSemantics(false, 0, t).label).toBe('Status unknown')
    expect(statusSemantics(true, 0, t).label).toBe('No HTTP response')
    expect(statusSemantics(true, 0, t).label).not.toContain('HTTP 0')
    expect(statusSemantics(true, 429, t).explanation).toContain(
      'rate limiting or insufficient quota'
    )
    expect(statusSemantics(true, 503, t).tone).toBe('bad')
    expect(statusSemantics(true, 200, t).tone).toBe('good')
  })

  it('explains the fingerprint cardinality limit as a type limit, not lost occurrences', () => {
    const text = coverageReasonText('fingerprint_cardinality_limit', t)
    expect(text).toContain('not classified yet')
    expect(text).toContain('distinct error fingerprints per node per hour')
    expect(text).not.toContain('deleted')
    const notes = coverageNotes(
      {
        source: 'failure_events',
        complete: false,
        recorded_failure_count: 10,
        terminal_failure_count: 20,
        classified_failure_count: 8,
        unclassified_failure_count: 2,
        coverage_rate: 0.5,
        reasons: ['fingerprint_cardinality_limit'],
      },
      t
    )
    expect(notes.join(' ')).toContain('2 recorded failures are unclassified')
    expect(notes.join(' ')).toContain('not classified yet')
  })

  it('uses backend metric thresholds instead of a fixed 30-sample rule', () => {
    const reason: HealthReason = {
      code: 'stream_speed_decline',
      level: 'abnormal',
      metric: 'stream_tps',
      stream: true,
      model: 'gpt-example',
      current_value: 20,
      baseline_value: 40,
      current_samples: 12,
      baseline_samples: 90,
      threshold: 0.5,
      minimum_current_samples: 12,
      minimum_baseline_samples: 90,
      minimum_coverage: 0.8,
    }
    const text = healthReasonText(reason, t)
    expect(text).toContain('current samples ≥ 12')
    expect(text).toContain('baseline samples ≥ 90')
    expect(text).toContain('coverage ≥ 80.00%')
    expect(text).toContain('40')
    expect(text).toContain('20')
  })

  it('keeps trend points distinct across stream and channel', () => {
    const base = {
      bucket_ts: 100,
      group: 'g',
      model_hash: 'm',
      channel_id: 7,
      stream: true,
    }
    expect(trendKey(base)).not.toBe(trendKey({ ...base, stream: false }))
    expect(trendKey(base)).not.toBe(trendKey({ ...base, channel_id: 8 }))
    expect(trendKey(base)).toBe(trendKey({ ...base }))
  })

  it('surfaces the most severe health level', () => {
    expect(worstHealth(['normal', 'attention', 'abnormal'])).toBe('abnormal')
    expect(worstHealth(['normal', 'insufficient_data'])).toBe(
      'insufficient_data'
    )
    expect(worstHealth([])).toBe('insufficient_data')
  })
})
