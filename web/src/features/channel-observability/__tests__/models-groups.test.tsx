/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { defaultFilters } from '../insight-window'
import { ModelsView } from '../models-view'

type PendingRequest = {
  url: string
  params: URLSearchParams
  settle: (data: unknown) => void
  settled: boolean
}

function envelope(data: unknown) {
  return { data: { success: true, data } }
}

function installApi() {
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

afterEach(() => vi.restoreAllMocks())

describe('模型视图的同屏跨组身份', () => {
  it('同 hash 不同分组：加载更多、累计与详情只作用于被点击分组', async () => {
    const requests = installApi()
    const drill = vi.fn()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <ModelsView
          filters={defaultFilters()}
          refreshKey={0}
          groupName='全部分组'
          healthFilter=''
          onHealthFilterChange={() => {}}
          onReset={() => {}}
          onDrillChannel={drill}
        />
      </QueryClientProvider>
    )

    const main = await waitForRequest(
      requests,
      (request) =>
        isModels(request) && request.params.get('channel_page') === '1'
    )
    expect(main.params.get('groups')).toBeNull()
    respond(main, {
      ...modelsPayload([
        modelItem('g1', [channel(1, 'g1渠道1')]),
        modelItem('g2', [channel(2, 'g2渠道2')]),
      ]),
      start_timestamp: 1800000000,
      end_timestamp: 1800003600,
    })

    const cards = await screen.findAllByLabelText('模型 M channel performance')
    expect(cards).toHaveLength(2)
    const [cardG1, cardG2] = cards

    fireEvent.click(within(cardG1).getByText('Load more channels'))
    const g1Page2 = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('channel_page') === '2' &&
        request.params.get('groups') === 'g1'
    )
    expect(g1Page2.params.get('requested_model_hashes')).toBe('m1')
    expect(g1Page2.params.get('model_dimension')).toBe('requested')

    fireEvent.click(within(cardG2).getByText('Load more channels'))
    const g2Page2 = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('channel_page') === '2' &&
        request.params.get('groups') === 'g2'
    )
    expect(g2Page2.params.get('requested_model_hashes')).toBe('m1')
    expect(g2Page2.params.get('health_level')).toBeNull()

    // 同 hash 在天量响应里可能先返回 g1；只能匹配被点击的 g2 实体。
    respond(
      g2Page2,
      modelsPayload([
        modelItem('g1', [channel(99, 'g1迟到渠道')]),
        modelItem('g2', [channel(4, 'g2渠道4')]),
      ])
    )
    expect(await within(cardG2).findByText('g2渠道4')).toBeTruthy()
    expect(within(cardG2).queryByText('g1迟到渠道')).toBeNull()
    expect(within(cardG1).queryByText('g2渠道4')).toBeNull()
    expect(within(cardG1).queryByText('g1迟到渠道')).toBeNull()

    respond(
      g1Page2,
      modelsPayload([
        modelItem('g2', [channel(98, 'g2迟到渠道')]),
        modelItem('g1', [channel(5, 'g1渠道5')]),
      ])
    )
    expect(await within(cardG1).findByText('g1渠道5')).toBeTruthy()
    expect(within(cardG1).queryByText('g2迟到渠道')).toBeNull()
    expect(within(cardG2).queryByText('g1渠道5')).toBeNull()

    fireEvent.click(within(cardG2).getByText('Load more channels'))
    const g2Page3 = await waitForRequest(
      requests,
      (request) =>
        isModels(request) &&
        request.params.get('channel_page') === '3' &&
        request.params.get('groups') === 'g2'
    )
    respond(g2Page3, modelsPayload([modelItem('g2', [channel(6, 'g2渠道6')])]))
    expect(await within(cardG2).findByText('g2渠道6')).toBeTruthy()
    expect(within(cardG2).getByText('g2渠道4')).toBeTruthy()
    expect(within(cardG2).getByText('g2渠道2')).toBeTruthy()
    expect(within(cardG1).queryByText('g2渠道6')).toBeNull()

    fireEvent.click(within(cardG2).getAllByText('Details')[0])
    const trend = await waitForRequest(requests, (request) =>
      request.url.endsWith('/performance-trend')
    )
    expect(trend.params.get('groups')).toBe('g2')
    expect(trend.params.get('channel_ids')).toBe('2')
    respond(trend, { points: [], total: 0 })
    expect(await screen.findByText('Collapse details')).toBeTruthy()
    fireEvent.click(screen.getByText('View failure records'))
    expect(drill).toHaveBeenCalledWith(2, {
      group: 'g2',
      modelHash: 'm1',
      dimension: 'requested',
      stream: true,
      start: 1800000000,
      end: 1800003600,
    })
  })
})
