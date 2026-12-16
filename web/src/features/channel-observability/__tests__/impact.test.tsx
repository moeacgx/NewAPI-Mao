/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it } from 'vitest'

import { Button } from '@/components/ui/button'

import { ImpactExplorer } from '../../../../shared/channel-impact'

const end = 1800000000
const bands = [15, 60, 360, 1440, 10080].map((minutes) => end - minutes * 60)

it('低覆盖时概览和分组内模型仍分别显示读数、有效样本和覆盖率', async () => {
  const row = {
    key: 'id:7',
    group_key: 'id:7',
    group_name: '企业组',
    channels: 1,
    models: 1,
    calls: 1100,
    failures: 100,
    first: 8,
    stream_successes: 1000,
    generated: 6,
    generation_candidates: 500,
    ttft: 1.5,
    speed: 40,
    ttft_sample_sufficient: false,
    speed_sample_sufficient: false,
  }
  const modelHash = 'a'.repeat(64)
  const load = async (url: string) => {
    const view = new URL(url, 'http://localhost').searchParams.get('view')
    const model = {
      ...row,
      key: `id:7/${modelHash}`,
      model_hash: modelHash,
      model_name: 'model-a',
    }
    return {
      success: true,
      data: {
        view,
        start_timestamp: end - 86400,
        end_timestamp: end,
        page: 1,
        page_size: 30,
        total: 1,
        model_dimension: 'requested',
        minimum: 30,
        reliable: true,
        coverage: { complete: true },
        config: {
          alert_minimum_samples: 5,
          ttft_deep_green_seconds: 1,
          ttft_green_yellow_seconds: 2,
          ttft_yellow_red_seconds: 5,
          output_speed_red_yellow: 10,
          output_speed_yellow_green: 25,
          output_speed_green_deep: 50,
        },
        summary: row,
        items: [view === 'groups' ? row : model],
      },
    }
  }
  render(
    <ImpactExplorer
      tab='overview'
      params={new URLSearchParams()}
      range='24h'
      Button={Button}
      load={load}
    />
  )
  const group = await screen.findByRole('button', { name: /企业组/ })
  expect(screen.getAllByText('1.50')).toHaveLength(2)
  expect(screen.getAllByText('40.0')).toHaveLength(2)
  expect(screen.queryByText(/Streaming ≥ 5/)).not.toBeInTheDocument()
  fireEvent.click(group)
  const detail = within(await screen.findByRole('dialog'))
  const model = await detail.findByRole('row', { name: /model-a/ })
  const first = within(model).getByRole('cell', { name: /1\.50/ })
  expect(first).toHaveTextContent(
    `8 / ${row.stream_successes.toLocaleString()}`
  )
  expect(first).toHaveTextContent('0.80%')
  expect(within(model).getByRole('cell', { name: /40\.0/ })).toHaveTextContent(
    /6 \/ 500.*1\.20%/
  )
  expect(detail.getAllByText('Reference only')).toHaveLength(4)
})

it('操作矩阵翻页和展开锁定五列，点格仅下钻该列', async () => {
  const requests: URLSearchParams[] = []
  const load = async (url: string) => {
    const params = new URL(url, 'http://localhost').searchParams
    requests.push(params)
    const page = Number(params.get('page'))
    const expanded = params.has('by_channel')
    const row = {
      key: expanded ? 'id:2/7' : `id:${page}`,
      group_name: `企业组${page}`,
      group_key: `id:${page}`,
      channel_id: expanded ? 7 : undefined,
      calls: 30,
      cells: Object.fromEntries(
        bands.map((start) => [start, { start, end, rate: 0, calls: 30 }])
      ),
    }
    return {
      success: true,
      data: {
        view: params.get('view'),
        start_timestamp: bands[4],
        end_timestamp: end,
        page,
        page_size: 30,
        total: 31,
        model_dimension: 'requested',
        config: {},
        summary: {},
        bands,
        items: [row],
      },
    }
  }
  render(
    <ImpactExplorer
      tab='operations'
      params={new URLSearchParams()}
      range='24h'
      Button={Button}
      load={load}
    />
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }))
  const expand = await screen.findByRole('button', { name: 'Channels 企业组2' })
  fireEvent.click(expand)
  expect(expand).toHaveAttribute('aria-expanded', 'true')
  await waitFor(() => expect(requests).toHaveLength(3))
  for (const params of requests.slice(1)) {
    expect(params.get('lock_end')).toBe('1')
    expect(params.get('end_timestamp')).toBe(String(end))
  }
  expect(requests[2].get('group_key')).toBe('id:2')
  fireEvent.click(screen.getByRole('button', { name: /企业组2, 15 Minutes/ }))
  await waitFor(() => expect(requests).toHaveLength(4))
  expect(requests[3].get('start_timestamp')).toBe(String(bands[0]))
  expect(requests[3].get('locked')).toBe('1')
  expect(requests[3].has('lock_end')).toBe(false)
})
