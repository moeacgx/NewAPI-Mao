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
  reasons: ['fingerprint_cardinality_limit'],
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
  settled: boolean
}

function envelope(data: unknown) {
  return { data: { success: true, data } }
}

function installApiMock() {
  const requests: PendingRequest[] = []
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    const params = new URLSearchParams(config?.params)
    const response = await new Promise<unknown>((resolve) => {
      requests.push({
        url: String(url),
        params,
        settled: false,
        settle: (data) => resolve(envelope(data)),
      })
    })
    return response as never
  })
  return requests
}

function matching(
  requests: PendingRequest[],
  predicate: (request: PendingRequest) => boolean
) {
  return requests.find((request) => !request.settled && predicate(request))
}

async function waitForRequest(
  requests: PendingRequest[],
  predicate: (request: PendingRequest) => boolean
) {
  await waitFor(() => {
    expect(matching(requests, predicate)).toBeTruthy()
  })
  return matching(requests, predicate) as PendingRequest
}

function settle(
  requests: PendingRequest[],
  predicate: (request: PendingRequest) => boolean,
  data: unknown
) {
  const request = matching(requests, predicate)
  if (!request) throw new Error('No matching pending request')
  request.settled = true
  request.settle(data)
}

function filtersFor(start: number, end: number): AnalyticsFilters {
  return {
    ...defaultFilters(),
    range: 'custom',
    customStart: start,
    customEnd: end,
  }
}

function errorsPayload(label: string, start: number, end: number) {
  return {
    items: [
      {
        ...errorItem,
        fingerprint: label,
        error_summary: label,
        error_code: `${label}-code`,
      },
    ],
    total: 1,
    page: 1,
    page_size: 12,
    meta: {},
    coverage,
    start_timestamp: start,
    end_timestamp: end,
  }
}

function matrixPayload(label: string, start: number, end: number) {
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
    matrix_axis: { kind: 'fingerprint_channel', offset: 0, total: 1 },
    coverage,
    start_timestamp: start,
    end_timestamp: end,
  }
}

function issuesChannelsPayload(
  label: string,
  start: number,
  end: number,
  page = 1
) {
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
    total: 60,
    page,
    page_size: 30,
    meta: {},
    coverage,
    start_timestamp: start,
    end_timestamp: end,
  }
}

function issuesTypesPayload(label: string, start: number, end: number) {
  return {
    items: [{ issue_type: 'timeout', count: 2, channel_name: label }],
    total: 1,
    page: 1,
    page_size: 100,
    meta: {},
    start_timestamp: start,
    end_timestamp: end,
  }
}

function renderErrorsView(filters: AnalyticsFilters, refreshKey = 0) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const element = (nextFilters: AnalyticsFilters, nextRefresh: number) => (
    <QueryClientProvider client={client}>
      <ErrorsView
        filters={nextFilters}
        refreshKey={nextRefresh}
        groupName='当前企业分组'
        onReset={() => {}}
        onDrillChannel={() => {}}
      />
    </QueryClientProvider>
  )
  const view = render(element(filters, refreshKey))
  return { ...view, client, element }
}

function renderIssuesView(filters: AnalyticsFilters, refreshKey = 0) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const element = (nextFilters: AnalyticsFilters, nextRefresh: number) => (
    <QueryClientProvider client={client}>
      <IssuesView
        filters={nextFilters}
        refreshKey={nextRefresh}
        groupName='当前企业分组'
        onReset={() => {}}
        onDrillChannel={() => {}}
      />
    </QueryClientProvider>
  )
  const view = render(element(filters, refreshKey))
  return { ...view, client, element }
}

afterEach(() => vi.restoreAllMocks())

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

const isTypes = (request: PendingRequest) =>
  request.url.endsWith('/issues') && request.params.get('view') === 'types'

describe('筛选代次与统计窗口', () => {
  it('ErrorsView 不把旧窗口 A 带入 B，placeholder 不锁定窗口，B 驱动下钻', async () => {
    const requests = installApiMock()
    const view = renderErrorsView(filtersFor(1000, 2000))

    settle(requests, isPrimaryErrors, errorsPayload('Error A', 1000, 2000))
    settle(requests, isMatrix, matrixPayload('Channel A', 1000, 2000))
    await screen.findByText('Error A')

    const switchMark = requests.length
    view.rerender(view.element(filtersFor(3000, 4000), 0))

    const bErrors = await waitForRequest(requests, isPrimaryErrors)
    expect(bErrors.params.get('start_timestamp')).toBe('3000')
    expect(bErrors.params.get('end_timestamp')).toBe('4000')

    expect(
      await screen.findByText('Updating for the new filters')
    ).toBeInTheDocument()
    expect(screen.getByText(/Statistical window:/).textContent).toContain(
      'unknown'
    )

    const afterSwitch = requests.slice(switchMark)
    expect(
      afterSwitch.some(
        (request) => request.params.get('start_timestamp') === '1000'
      )
    ).toBe(false)
    expect(
      afterSwitch.some(
        (request) =>
          isMatrix(request) && request.params.get('start_timestamp') === '1000'
      )
    ).toBe(false)

    settle(requests, isPrimaryErrors, errorsPayload('Error B', 3000, 4000))
    settle(requests, isMatrix, matrixPayload('Channel B', 3000, 4000))
    expect(await screen.findByText('Error B')).toBeInTheDocument()

    fireEvent.click(
      screen.getAllByText('Channel distribution and records')[0]
    )

    const detailRequest = await waitForRequest(
      requests,
      (request) =>
        request.url.endsWith('/errors') &&
        request.params.get('view') === 'channels'
    )
    expect(detailRequest.params.get('fingerprint')).toBe('Error B')
    expect(detailRequest.params.get('start_timestamp')).toBe('3000')
    expect(detailRequest.params.get('end_timestamp')).toBe('4000')
  })

  it('IssuesView 快速 B→C 时迟到的 B 不锁定窗口，C 驱动分页', async () => {
    const requests = installApiMock()
    const view = renderIssuesView(filtersFor(1000, 2000))

    settle(requests, isPrimaryChannels, issuesChannelsPayload('Channel A', 1000, 2000))
    settle(requests, isTypes, issuesTypesPayload('Channel A', 1000, 2000))
    expect((await screen.findAllByText('Channel A')).length).toBeGreaterThan(0)

    view.rerender(view.element(filtersFor(3000, 4000), 0))

    const bChannels = await waitForRequest(requests, isPrimaryChannels)
    expect(bChannels.params.get('start_timestamp')).toBe('3000')
    expect(bChannels.params.get('end_timestamp')).toBe('4000')

    expect(
      await screen.findByText('Updating for the new filters')
    ).toBeInTheDocument()
    expect(screen.getByText(/Statistical window:/).textContent).toContain(
      'Statistical window: - – -'
    )

    view.rerender(view.element(filtersFor(5000, 6000), 0))
    const cMark = requests.length
    const cChannels = await waitForRequest(
      requests,
      (request) =>
        isPrimaryChannels(request) &&
        request.params.get('start_timestamp') === '5000'
    )
    expect(cChannels.params.get('end_timestamp')).toBe('6000')

    const afterC = requests.slice(cMark)
    expect(
      afterC.some(
        (request) => request.params.get('start_timestamp') === '3000'
      )
    ).toBe(false)
    expect(
      afterC.some(
        (request) => request.params.get('start_timestamp') === '1000'
      )
    ).toBe(false)

    settle(
      requests,
      (request) =>
        isPrimaryChannels(request) &&
        request.params.get('start_timestamp') === '3000',
      issuesChannelsPayload('Channel B', 3000, 4000)
    )

    await waitFor(() => {
      expect(screen.queryAllByText('Channel B')).toHaveLength(0)
    })

    settle(requests, isPrimaryChannels, issuesChannelsPayload('Channel C', 5000, 6000))
    settle(requests, isTypes, issuesTypesPayload('Channel C', 5000, 6000))
    expect((await screen.findAllByText('Channel C')).length).toBeGreaterThan(0)

    fireEvent.click(screen.getByText('Next'))

    const pageTwo = await waitForRequest(
      requests,
      (request) =>
        isPrimaryChannels(request) && request.params.get('page') === '2'
    )
    expect(pageTwo.params.get('start_timestamp')).toBe('5000')
    expect(pageTwo.params.get('end_timestamp')).toBe('6000')
  })

  it('默认 24 小时先省略窗口再复用真实边界，刷新不携带旧边界', async () => {
    const requests = installApiMock()
    const filters = defaultFilters()
    const view = renderErrorsView(filters)

    const firstErrors = await waitForRequest(requests, isPrimaryErrors)
    expect(firstErrors.params.get('start_timestamp')).toBeNull()
    expect(firstErrors.params.get('end_timestamp')).toBeNull()
    expect(requests.some(isMatrix)).toBe(false)

    settle(requests, isPrimaryErrors, errorsPayload('Error A', 1000, 2000))
    const replayA = await waitForRequest(
      requests,
      (request) =>
        isPrimaryErrors(request) &&
        request.params.get('start_timestamp') === '1000'
    )
    settle(requests, (request) => request === replayA, errorsPayload('Error A', 1000, 2000))
    const firstMatrix = await waitForRequest(requests, isMatrix)
    expect(firstMatrix.params.get('start_timestamp')).toBe('1000')
    expect(firstMatrix.params.get('end_timestamp')).toBe('2000')
    settle(requests, isMatrix, matrixPayload('Channel A', 1000, 2000))
    await screen.findByText('Error A')

    const refreshMark = requests.length
    view.rerender(view.element(filters, 1))

    const refreshedErrors = await waitForRequest(
      requests,
      (request) =>
        isPrimaryErrors(request) &&
        requests.indexOf(request) >= refreshMark &&
        request.params.get('start_timestamp') === null
    )
    expect(refreshedErrors.params.get('start_timestamp')).toBeNull()
    expect(refreshedErrors.params.get('end_timestamp')).toBeNull()

    const afterRefresh = requests.slice(refreshMark)
    expect(
      afterRefresh.some(
        (request) => request.params.get('start_timestamp') === '1000'
      )
    ).toBe(false)

    settle(requests, isPrimaryErrors, errorsPayload('Error B', 3000, 4000))
    const refreshedMatrix = await waitForRequest(requests, isMatrix)
    expect(refreshedMatrix.params.get('start_timestamp')).toBe('3000')
    expect(refreshedMatrix.params.get('end_timestamp')).toBe('4000')  })
})
