/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ErrorsView } from '../errors-view'
import { defaultFilters } from '../insight-window'

const coverage = {
  source: 'failure_events',
  complete: false,
  recorded_failure_count: 10,
  terminal_failure_count: 20,
  classified_failure_count: 8,
  unclassified_failure_count: 2,
  coverage_rate: 0.5,
  reasons: ['fingerprint_cardinality_limit'],
}

const errorItem = {
  fingerprint: 'fp1',
  issue_type: 'rate_limit',
  error_code: 'rate_limit_exceeded',
  error_stage: 'upstream_response',
  failure_owner: 'channel',
  outcome: 'http_error',
  upstream_status_present: true,
  upstream_status_code: 429,
  error_summary: 'Rate limit exceeded',
  count: 2,
  first_seen_at: 1000,
  last_seen_at: 2000,
  failure_denominator: 20,
  error_denominator: 4,
  attempt_denominator: 120,
  failure_share: null,
  error_share: 0.5,
  channel_incidence_rate: null,
  low_sample: false,
}

const matrixCells = [
  {
    fingerprint: 'fp1',
    channel_id: 7,
    channel_name: '渠道 A',
    count: 2,
    error_denominator: 4,
    error_code: 'rate_limit_exceeded',
    error_summary: 'Rate limit exceeded',
    issue_type: 'rate_limit',
  },
  {
    fingerprint: 'fp2',
    channel_id: 8,
    channel_name: '渠道 B',
    count: 1,
    error_denominator: 2,
    error_code: 'upstream_timeout',
    error_summary: 'Upstream timeout',
    issue_type: 'timeout',
  },
]

function envelope(data: unknown) {
  return { data: { success: true, data } }
}

afterEach(() => vi.restoreAllMocks())

describe('错误统计窗口、覆盖与稀疏矩阵', () => {
  it('默认 24 小时不填 now，解析后矩阵与明细复用同一实际边界', async () => {
    const requests: Array<{ url: string; params: URLSearchParams }> = []
    vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
      const params = new URLSearchParams(config?.params)
      requests.push({ url: String(url), params })
      if (String(url).endsWith('/errors')) {
        if (params.get('view') === 'matrix') {
          return envelope({
            items: matrixCells,
            total: 2,
            page: 1,
            page_size: 24,
            meta: {},
            matrix_axis: { kind: 'fingerprint_channel', offset: 0, total: 4 },
            coverage,
            start_timestamp: 1000,
            end_timestamp: 2000,
          })
        }
        if (params.get('channel_ids')) {
          return envelope({
            items: [errorItem],
            total: 1,
            page: 1,
            page_size: 8,
            meta: {},
            coverage,
            start_timestamp: 1000,
            end_timestamp: 2000,
          })
        }
        return envelope({
          items: [errorItem],
          total: 1,
          page: 1,
          page_size: 12,
          meta: {},
          coverage,
          start_timestamp: 1000,
          end_timestamp: 2000,
        })
      }
      if (String(url).endsWith('/failures')) {
        return envelope({ items: [], total: 0, page: 1, page_size: 8, meta: {} })
      }
      if (String(url).endsWith('/error-trend')) {
        return envelope({
          points: [],
          start_timestamp: 1000,
          end_timestamp: 2000,
          meta: {},
          coverage,
        })
      }
      return envelope({})
    })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <ErrorsView
          filters={defaultFilters()}
          refreshKey={0}
          groupName="当前企业分组"
          onReset={() => {}}
          onDrillChannel={() => {}}
        />
      </QueryClientProvider>
    )

    expect(await screen.findByText('Rate limit exceeded')).toBeInTheDocument()
    expect(
      (await screen.findAllByText('Recorded subset')).length
    ).toBeGreaterThan(0)
    expect(screen.getByText('当前企业分组')).toBeInTheDocument()
    expect(screen.getByText('Loaded 2 of 4 matrix cells')).toBeInTheDocument()
    expect(screen.getAllByText('Not loaded').length).toBeGreaterThan(0)
    expect(
      screen.getAllByText(/Share of all failures/)[0].textContent
    ).toContain('—')

    const firstErrorsRequest = requests.find(
      (request) =>
        request.url.endsWith('/errors') &&
        request.params.get('view') === 'errors' &&
        !request.params.get('channel_ids')
    )
    expect(firstErrorsRequest?.params.get('start_timestamp')).toBeNull()
    expect(firstErrorsRequest?.params.get('end_timestamp')).toBeNull()

    await waitFor(() => {
      const reused = requests.filter(
        (request) =>
          request.params.get('start_timestamp') === '1000' &&
          request.params.get('end_timestamp') === '2000'
      )
      expect(reused.length).toBeGreaterThan(0)
      expect(
        reused.some((request) => request.params.get('view') === 'matrix')
      ).toBe(true)
    })
  })
})
