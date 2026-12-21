/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ErrorsView } from '../errors-view'
import { defaultFilters } from '../insight-window'
import { IssuesView } from '../issues-view'
import type { AnalyticsFilters } from '../types'

const coverage = {
  source: 'failure_events',
  complete: false,
  recorded_failure_count: 10,
  terminal_failure_count: 20,
  classified_failure_count: 8,
  unclassified_failure_count: 2,
  coverage_rate: 0.5,
  reasons: [],
}

const errorItem = {
  fingerprint: 'fp-a',
  issue_type: 'rate_limit',
  error_code: 'rate_limit_exceeded',
  error_stage: 'upstream_response',
  failure_owner: 'channel',
  outcome: 'http_error',
  upstream_status_present: true,
  upstream_status_code: 429,
  error_summary: 'Error A',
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

type PendingRequest = {
  url: string
  params: URLSearchParams
  settle: (data: unknown) => void
  reject: (error: Error) => void
  settled: boolean
}

function envelope(data: unknown) {
  return { data: { success: true, data } }
}

function installApi() {
  const requests: PendingRequest[] = []
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    const params = new URLSearchParams(config?.params)
    const response = await new Promise<unknown>((resolve, reject) => {
      requests.push({
        url: String(url),
        params,
        settled: false,
        settle: (data) => resolve(envelope(data)),
        reject: (error) => reject(error),
      })
    })
    return response as never
  })
  return requests
}

function pending(requests: PendingRequest[], predicate: (r: PendingRequest) => boolean) {
  return requests.find((request) => !request.settled && predicate(request))
}

async function waitForRequest(
  requests: PendingRequest[],
  predicate: (r: PendingRequest) => boolean
) {
  await waitFor(() => {
    expect(pending(requests, predicate)).toBeTruthy()
  })
  return pending(requests, predicate) as PendingRequest
}

function respond(request: PendingRequest, data: unknown) {
  request.settled = true
  request.settle(data)
}

function fail(request: PendingRequest) {
  request.settled = true
  request.reject(new Error('network failed'))
}

function filtersFor(start: number, end: number): AnalyticsFilters {
  return {
    ...defaultFilters(),
    range: 'custom',
    customStart: start,
    customEnd: end,
  }
}

const isPrimaryErrors = (request: PendingRequest) =>
  request.url.endsWith('/errors') &&
  request.params.get('view') === 'errors' &&
  !request.params.get('channel_ids') &&
  !request.params.get('fingerprint')

const isMatrix = (request: PendingRequest) =>
  request.url.endsWith('/errors') && request.params.get('view') === 'matrix'

const isPrimaryChannels = (request: PendingRequest) =>
  request.url.endsWith('/issues') &&
  request.params.get('view') === 'channels' &&
  !request.params.get('channel_ids')

function errorsPayload(label: string, start: number, end: number, total = 1) {
  return {
    items: [{ ...errorItem, fingerprint: label, error_summary: label }],
    total,
    page: 1,
    page_size: 12,
    meta: {},
    coverage,
    start_timestamp: start,
    end_timestamp: end,
  }
}

function matrixPayload(label: string, start: number, end: number, total = 1) {
  return {
    items: [
      {
        fingerprint: label,
        channel_id: 7,
        channel_name: label,
        count: 2,
        error_denominator: 4,
        error_code: `${label}-code`,
        error_summary: label,
        issue_type: 'rate_limit',
      },
    ],
    total: 1,
    page: 1,
    page_size: 24,
    meta: {},
    matrix_axis: { kind: 'fingerprint_channel', offset: 0, total },
    coverage,
    start_timestamp: start,
    end_timestamp: end,
  }
}

function issuesPayload(label: string, start: number, end: number, total = 60) {
  return {
    items: [
      {
        channel_id: 7,
        channel_name: label,
        count: 2,
        attempt_denominator: 100,
        channel_incidence_rate: 0.02,
        low_sample: false,
        issue_type: 'timeout',
        last_seen_at: end,
      },
    ],
    total,
    page: 1,
    page_size: 30,
    meta: {},
    coverage,
    start_timestamp: start,
    end_timestamp: end,
  }
}

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function renderErrors(filters: AnalyticsFilters, refreshKey = 0) {
  const queryClient = client()
  const tree = (nextFilters: AnalyticsFilters, nextRefresh: number) => (
    <QueryClientProvider client={queryClient}>
      <ErrorsView
        filters={nextFilters}
        refreshKey={nextRefresh}
        groupName='当前企业分组'
        onReset={() => {}}
        onDrillChannel={() => {}}
      />
    </QueryClientProvider>
  )
  const view = render(tree(filters, refreshKey))
  return {
    client: queryClient,
    rerender: (nextFilters: AnalyticsFilters, nextRefresh = 0) =>
      view.rerender(tree(nextFilters, nextRefresh)),
  }
}

function renderIssues(filters: AnalyticsFilters) {
  const queryClient = client()
  const tree = (nextFilters: AnalyticsFilters) => (
    <QueryClientProvider client={queryClient}>
      <IssuesView
        filters={nextFilters}
        refreshKey={0}
        groupName='当前企业分组'
        onReset={() => {}}
        onDrillChannel={() => {}}
      />
    </QueryClientProvider>
  )
  const view = render(tree(filters))
  return {
    rerender: (nextFilters: AnalyticsFilters) => view.rerender(tree(nextFilters)),
  }
}

afterEach(() => vi.restoreAllMocks())

describe('筛选切换后的分页与重试归属', () => {
  it('错误统计切到 B 期间禁用旧分页与矩阵翻页，B 就绪后才发 page=2', async () => {
    const requests = installApi()
    const view = renderErrors(filtersFor(1000, 2000))

    respond(
      await waitForRequest(requests, isPrimaryErrors),
      errorsPayload('Error A', 1000, 2000, 60)
    )
    respond(
      await waitForRequest(requests, isMatrix),
      matrixPayload('Error A', 1000, 2000, 48)
    )
    expect(await screen.findByText('Loaded 1 of 48 matrix cells')).toBeTruthy()

    const switchMark = requests.length
    view.rerender(filtersFor(3000, 4000))

    const nextButtons = await screen.findAllByText('Next')
    expect(nextButtons.length).toBeGreaterThanOrEqual(2)
    nextButtons.forEach((node) => {
      const button = node.closest('button')
      expect(button?.disabled).toBe(true)
      if (button) fireEvent.click(button)
    })
    await waitFor(() => {
      expect(
        requests
          .slice(switchMark)
          .some((request) => request.params.get('page') === '2')
      ).toBe(false)
    })

    respond(
      await waitForRequest(requests, isPrimaryErrors),
      errorsPayload('Error B', 3000, 4000, 60)
    )
    respond(
      await waitForRequest(requests, isMatrix),
      matrixPayload('Error B', 3000, 4000, 48)
    )
    expect((await screen.findAllByText('Error B')).length).toBeGreaterThan(0)

    const listNext = screen.getAllByText('Next').at(-1)
    if (!listNext) throw new Error('missing list next button')
    const listButton = listNext.closest('button')
    if (!listButton) throw new Error('missing list next button element')
    fireEvent.click(listButton)
    const pageTwo = await waitForRequest(
      requests,
      (request) => isPrimaryErrors(request) && request.params.get('page') === '2'
    )
    expect(pageTwo.params.get('start_timestamp')).toBe('3000')
    expect(pageTwo.params.get('end_timestamp')).toBe('4000')
  })

  it('错误统计重试只重发主查询，真实边界到达后才加载矩阵，且不发明细请求', async () => {
    const requests = installApi()
    renderErrors(defaultFilters())

    fail(await waitForRequest(requests, isPrimaryErrors))
    expect(await screen.findByText('Failed to load analytics')).toBeTruthy()
    expect(requests.some(isMatrix)).toBe(false)

    fireEvent.click(screen.getByText('Retry'))
    const retried = await waitForRequest(requests, isPrimaryErrors)
    expect(retried.params.get('start_timestamp')).toBeNull()
    expect(requests.some(isMatrix)).toBe(false)
    expect(requests.some((request) => request.url.endsWith('/failures'))).toBe(
      false
    )

    respond(retried, errorsPayload('Error R', 1000, 2000))
    const matrix = await waitForRequest(requests, isMatrix)
    expect(matrix.params.get('start_timestamp')).toBe('1000')
    expect(matrix.params.get('end_timestamp')).toBe('2000')
  })

  it('默认 24 小时取得 W1 后，翻页、搜索与后台刷新都复用 W1，刷新才取得 W2', async () => {
    const requests = installApi()
    const view = renderErrors(defaultFilters())

    const first = await waitForRequest(requests, isPrimaryErrors)
    expect(first.params.get('start_timestamp')).toBeNull()
    respond(first, errorsPayload('Error A', 1000, 2000, 60))

    const replay = await waitForRequest(
      requests,
      (request) =>
        isPrimaryErrors(request) && request.params.get('start_timestamp') === '1000'
    )
    respond(replay, errorsPayload('Error A', 1000, 2000, 60))
    respond(
      await waitForRequest(requests, isMatrix),
      matrixPayload('Error A', 1000, 2000, 48)
    )
    expect((await screen.findAllByText('Error A')).length).toBeGreaterThan(0)

    const listNext = screen.getAllByText('Next').at(-1)
    if (!listNext) throw new Error('missing list next button')
    fireEvent.click(listNext.closest('button') as HTMLButtonElement)
    const pageTwo = await waitForRequest(
      requests,
      (request) => isPrimaryErrors(request) && request.params.get('page') === '2'
    )
    expect(pageTwo.params.get('start_timestamp')).toBe('1000')
    expect(pageTwo.params.get('end_timestamp')).toBe('2000')
    respond(pageTwo, { ...errorsPayload('Error A', 1000, 2000, 60), page: 2 })

    await waitFor(() => {
      const prev = screen.getAllByText('Previous').at(-1)?.closest('button')
      expect(prev?.disabled).toBe(false)
    })
    const listPrev = screen.getAllByText('Previous').at(-1)
    if (!listPrev) throw new Error('missing list previous button')
    fireEvent.click(listPrev.closest('button') as HTMLButtonElement)
    await screen.findByText(/page 1 of 5/)
    expect(
      requests
        .filter(
          (request) =>
            isPrimaryErrors(request) &&
            request.params.get('start_timestamp') !== null
        )
        .every((request) => request.params.get('start_timestamp') === '1000')
    ).toBe(true)

    fireEvent.change(
      screen.getByPlaceholderText('Search sanitized summary or error code'),
      { target: { value: 'abc' } }
    )
    const searched = await waitForRequest(
      requests,
      (request) => isPrimaryErrors(request) && request.params.get('q') === 'abc'
    )
    expect(searched.params.get('start_timestamp')).toBe('1000')
    expect(searched.params.get('end_timestamp')).toBe('2000')
    expect(searched.params.get('page')).toBe('1')
    respond(searched, errorsPayload('Error A', 1000, 2000, 60))
    await waitFor(() => {
      expect(
        view.client.getQueryData([
          'channel-observability',
          'errors',
          searched.params.toString(),
          0,
        ])
      ).toBeTruthy()
    })

    const refetchMark = requests.length
    void view.client.invalidateQueries({
      queryKey: ['channel-observability', 'errors'],
    })
    const background = await waitForRequest(
      requests,
      (request) =>
        isPrimaryErrors(request) &&
        requests.indexOf(request) >= refetchMark &&
        request.params.get('q') === 'abc'
    )
    expect(background.params.get('start_timestamp')).toBe('1000')
    respond(background, errorsPayload('Error A', 1000, 2000, 60))

    const refreshMark = requests.length
    view.rerender(defaultFilters(), 1)
    const refreshed = await waitForRequest(
      requests,
      (request) =>
        isPrimaryErrors(request) &&
        requests.indexOf(request) >= refreshMark &&
        request.params.get('start_timestamp') === null
    )
    expect(refreshed.params.get('end_timestamp')).toBeNull()
    respond(refreshed, errorsPayload('Error B', 3000, 4000, 60))
    const refreshedMatrix = await waitForRequest(
      requests,
      (request) =>
        isMatrix(request) && request.params.get('start_timestamp') === '3000'
    )
    expect(refreshedMatrix.params.get('end_timestamp')).toBe('4000')
  })

  it('失败分析切到 B 期间禁用旧分页，B 就绪后才发 page=2', async () => {
    const requests = installApi()
    const view = renderIssues(filtersFor(1000, 2000))

    respond(
      await waitForRequest(requests, isPrimaryChannels),
      issuesPayload('Channel A', 1000, 2000)
    )
    expect((await screen.findAllByText('Channel A')).length).toBeGreaterThan(0)

    const switchMark = requests.length
    view.rerender(filtersFor(3000, 4000))

    const next = await screen.findByText('Next')
    const nextButton = next.closest('button')
    expect(nextButton).toBeTruthy()
    expect((nextButton as HTMLButtonElement | null)?.disabled).toBe(true)
    if (nextButton) fireEvent.click(nextButton)
    await waitFor(() => {
      expect(
        requests
          .slice(switchMark)
          .some((request) => request.params.get('page') === '2')
      ).toBe(false)
    })

    respond(
      await waitForRequest(requests, isPrimaryChannels),
      issuesPayload('Channel B', 3000, 4000)
    )
    expect((await screen.findAllByText('Channel B')).length).toBeGreaterThan(0)

    fireEvent.click(screen.getByText('Next'))
    const pageTwo = await waitForRequest(
      requests,
      (request) =>
        isPrimaryChannels(request) && request.params.get('page') === '2'
    )
    expect(pageTwo.params.get('start_timestamp')).toBe('3000')
    expect(pageTwo.params.get('end_timestamp')).toBe('4000')
  })
})
