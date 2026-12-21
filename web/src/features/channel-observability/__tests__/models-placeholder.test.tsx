/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { defaultFilters } from '../insight-window'
import { ModelsView } from '../models-view'
import type { AnalyticsFilters } from '../types'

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

function pending(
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

function channel(channelId: number, name: string) {
  return {
    channel_id: channelId,
    channel_name: name,
    stream: true,
    stream_tps: 10,
    nonstream_tps: 5,
    health_level: 'normal',
    health_reasons: [],
    attempt_success_rate: 0.9,
    avg_ttft_ms: 300,
    output_tokens: 1000,
    speed_rank_eligible: true,
    generation_sample_count: 4,
    generation_candidate_count: 5,
    generation_coverage: 0.8,
  }
}

function modelItem(group: string, channels: unknown[], channelTotal = 3) {
  return {
    model_hash: 'm1',
    model: 'model-m',
    model_name: '模型 M',
    group,
    group_name: `${group} 组`,
    channel_total: channelTotal,
    channels,
  }
}

function modelsPayload(items: unknown[]) {
  return {
    items,
    total: items.length,
    page: 1,
    page_size: 12,
    meta: {},
  }
}

const isModels = (request: PendingRequest) =>
  request.url.endsWith('/model-performance')

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

afterEach(() => vi.restoreAllMocks())

describe('模型视图旧 placeholder 与异步隔离', () => {
  it('旧 placeholder 下分页/更多/详情不可操作，A→B→A 迟到追加不污染', async () => {
    const requests = installApi()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const tree = (filters: AnalyticsFilters) => (
      <QueryClientProvider client={queryClient}>
        <ModelsView
          filters={filters}
          refreshKey={0}
          groupName='全部分组'
          healthFilter=''
          onHealthFilterChange={() => {}}
          onReset={() => {}}
          onDrillChannel={() => {}}
        />
      </QueryClientProvider>
    )
    const view = render(tree(filtersFor(1000, 2000)))

    const mainA = await waitForRequest(requests, isModels)
    expect(mainA.params.get('start_timestamp')).toBe('1000')
    const initial = modelsPayload([
      modelItem('g1', [channel(1, 'g1渠道1')]),
      modelItem('g2', [channel(2, 'g2渠道2')]),
    ])
    respond(mainA, initial)
    const cardsA = await screen.findAllByLabelText('模型 M channel performance')
    const [cardA1, cardA2] = cardsA

    fireEvent.click(within(cardA2).getByText('Load more channels'))
    const extraA2 = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('channel_page') === '2' &&
        request.params.get('groups') === 'g2'
    )
    fireEvent.click(within(cardA1).getByText('Load more channels'))
    const extraA1 = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('channel_page') === '2' &&
        request.params.get('groups') === 'g1'
    )

    view.rerender(tree(filtersFor(3000, 4000)))
    const mainB = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('start_timestamp') === '3000' &&
        request.params.get('channel_page') === '1'
    )

    const blockedMark = requests.length
    const moreButton = within(cardA2)
      .getByText('Load more channels')
      .closest('button') as HTMLButtonElement
    expect(moreButton.disabled).toBe(true)
    fireEvent.click(moreButton)
    const detailButton = within(cardA2)
      .getAllByText('Details')[0]
      .closest('button') as HTMLButtonElement
    expect(detailButton.disabled).toBe(true)
    fireEvent.click(detailButton)
    const pageNext = screen.getByText('Next').closest('button') as HTMLButtonElement
    expect(pageNext.disabled).toBe(true)
    fireEvent.click(pageNext)
    await waitFor(() => {
      expect(
        requests
          .slice(blockedMark)
          .some(
            (request) =>
              isModels(request) && request.params.get('start_timestamp') === '3000'
          )
      ).toBe(false)
    })
    expect(
      requests.some((request) => request.url.endsWith('/performance-trend'))
    ).toBe(false)

    respond(
      extraA2,
      modelsPayload([
        modelItem('g1', [channel(99, 'g1迟到渠道')]),
        modelItem('g2', [channel(98, 'A迟到渠道')]),
      ])
    )
    fail(extraA1)
    await waitFor(() => {
      expect(screen.queryByText('A迟到渠道')).toBeNull()
    })
    expect(screen.queryByText('g1迟到渠道')).toBeNull()
    expect(screen.queryByText('network failed')).toBeNull()

    respond(mainB, modelsPayload([modelItem('g1', [channel(3, 'B渠道3')])]))
    expect(await screen.findByText('B渠道3')).toBeTruthy()
    expect(screen.queryByText('A迟到渠道')).toBeNull()

    const cardB = (await screen.findAllByLabelText('模型 M channel performance'))[0]
    await waitFor(() => {
      const button = within(cardB)
        .getByText('Load more channels')
        .closest('button') as HTMLButtonElement
      expect(button.disabled).toBe(false)
    })
    fireEvent.click(within(cardB).getByText('Load more channels'))
    const extraB = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('channel_page') === '2' &&
        request.params.get('groups') === 'g1'
    )
    expect(extraB.params.get('start_timestamp')).toBe('3000')
    expect(extraB.params.get('end_timestamp')).toBe('4000')
    expect(extraB.params.get('sort_by')).toBe('health_level')
    expect(extraB.params.get('requested_model_hashes')).toBe('m1')
    respond(extraB, modelsPayload([modelItem('g1', [channel(4, 'B渠道4')])]))
    expect(await within(cardB).findByText('B渠道4')).toBeTruthy()

    view.rerender(tree(filtersFor(1000, 2000)))
    const mainAAgain = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('start_timestamp') === '1000' &&
        request.params.get('channel_page') === '1'
    )
    respond(mainAAgain, initial)
    await screen.findAllByLabelText('模型 M channel performance')
    expect(screen.queryByText('A迟到渠道')).toBeNull()
    expect(screen.queryByText('B渠道4')).toBeNull()

    const cardAAgain = screen.getAllByLabelText('模型 M channel performance')[1]
    await waitFor(() => {
      const button = within(cardAAgain)
        .getByText('Load more channels')
        .closest('button') as HTMLButtonElement
      expect(button.disabled).toBe(false)
    })
    fireEvent.click(within(cardAAgain).getByText('Load more channels'))
    const extraAAgain = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('channel_page') === '2' &&
        request.params.get('groups') === 'g2' &&
        request.params.get('start_timestamp') === '1000'
    )
    respond(extraAAgain, modelsPayload([modelItem('g2', [channel(6, 'g2渠道6')])]))
    expect(await within(cardAAgain).findByText('g2渠道6')).toBeTruthy()
  })

  it('只改 refreshKey 时旧追加与旧详情不写回新代次，新代次交互正常', async () => {
    const requests = installApi()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const filters = filtersFor(1000, 2000)
    const tree = (refreshKey: number) => (
      <QueryClientProvider client={queryClient}>
        <ModelsView
          filters={filters}
          refreshKey={refreshKey}
          groupName='全部分组'
          healthFilter=''
          onHealthFilterChange={() => {}}
          onReset={() => {}}
          onDrillChannel={() => {}}
        />
      </QueryClientProvider>
    )
    const view = render(tree(0))

    const main = await waitForRequest(requests, isModels)
    respond(
      main,
      modelsPayload([
        modelItem('g1', [channel(1, '渠道1')]),
        modelItem('g2', [channel(2, '渠道2')]),
      ])
    )
    const cards = await screen.findAllByLabelText('模型 M channel performance')

    fireEvent.click(within(cards[0]).getAllByText('Details')[0])
    const firstTrend = await waitForRequest(
      requests,
      (request) => request.url.endsWith('/performance-trend')
    )
    expect(firstTrend.params.get('channel_ids')).toBe('1')
    respond(firstTrend, { points: [], total: 0 })
    expect(await screen.findByText('Collapse details')).toBeTruthy()

    fireEvent.click(within(cards[0]).getByText('Load more channels'))
    const extra1 = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('groups') === 'g1' &&
        request.params.get('channel_page') === '2'
    )
    fireEvent.click(within(cards[1]).getByText('Load more channels'))
    const extra2 = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('groups') === 'g2' &&
        request.params.get('channel_page') === '2'
    )

    const refreshMark = requests.length
    view.rerender(tree(1))
    expect(screen.queryByText('Collapse details')).toBeNull()

    const refreshedMain = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        requests.indexOf(request) >= refreshMark &&
        request.params.get('channel_page') === '1' &&
        request.params.get('start_timestamp') === '1000'
    )

    respond(
      extra1,
      modelsPayload([modelItem('g1', [channel(99, '旧追加99')])])
    )
    fail(extra2)
    await flush()
    expect(screen.queryByText('旧追加99')).toBeNull()
    expect(screen.queryByText('network failed')).toBeNull()

    respond(refreshedMain, modelsPayload([modelItem('g1', [channel(7, '新渠道7')])]))
    expect(await screen.findByText('新渠道7')).toBeTruthy()
    expect(screen.queryByText('Collapse details')).toBeNull()
    expect(screen.queryByText('旧追加99')).toBeNull()
    expect(screen.queryByText('network failed')).toBeNull()
    expect(
      requests
        .slice(refreshMark)
        .some((request) => request.url.endsWith('/performance-trend'))
    ).toBe(false)

    const newCard = (await screen.findAllByLabelText('模型 M channel performance'))[0]
    await waitFor(() => {
      const button = within(newCard)
        .getByText('Load more channels')
        .closest('button') as HTMLButtonElement
      expect(button.disabled).toBe(false)
    })
    fireEvent.click(within(newCard).getByText('Load more channels'))
    const newExtra = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('channel_page') === '2' &&
        requests.indexOf(request) >= refreshMark
    )
    respond(newExtra, modelsPayload([modelItem('g1', [channel(8, '新渠道8')])]))
    expect(await within(newCard).findByText('新渠道8')).toBeTruthy()

    fireEvent.click(within(newCard).getAllByText('Details')[0])
    const newTrend = await waitForRequest(
      requests,
      (request) =>
        request.url.endsWith('/performance-trend') &&
        requests.indexOf(request) >= refreshMark
    )
    expect(newTrend.params.get('channel_ids')).toBe('7')
    respond(newTrend, { points: [], total: 0 })
    expect(await screen.findByText('Collapse details')).toBeTruthy()
  })
})
