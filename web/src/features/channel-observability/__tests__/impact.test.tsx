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
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, it, vi } from 'vitest'

import { Button } from '@/components/ui/button'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'

import { ImpactExplorer } from '../../../../shared/channel-impact'
import { ChannelObservability } from '../index'

const end = 1800000000
const bands = [15, 60, 360, 1440, 10080].map((minutes) => end - minutes * 60)

it.each(['return', 'tab'])(
  '从昨天的统计页下钻，使用 %s 返回保留原筛选及两个窗口',
  async (exit) => {
    const health = {
      current_start_timestamp: end - 1800,
      current_end_timestamp: end,
      baseline_start_timestamp: end - 88200,
      baseline_end_timestamp: end - 1800,
    }
    const requests: URLSearchParams[] = []
    let yesterday = new URLSearchParams()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const get = vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
      const params = new URL(url, 'http://localhost').searchParams
      const envelope = (data: unknown) => ({ data: { success: true, data } })
      if (url.endsWith('/health')) {
        return envelope({
          health_window: health,
          items: [
            { channel_id: 7, channel_name: '渠道甲', health_level: 'abnormal' },
          ],
        })
      }
      if (url.endsWith('/summary')) {
        yesterday = new URLSearchParams(config?.params)
      }
      if (params.get('view') === 'overview') {
        requests.push(params)
        const page = Number(params.get('page'))
        const row = {
          key: 'a'.repeat(64),
          model_hash: 'a'.repeat(64),
          model_name: `alpha-${page}`,
          calls: 200,
          attention: 1,
          streaming: false,
        }
        return envelope({
          view: 'overview',
          axis: 'models',
          model_dimension: 'requested',
          health_window: health,
          start_timestamp: Number(params.get('start_timestamp')),
          end_timestamp: Number(params.get('end_timestamp')),
          page,
          page_size: 30,
          total: 31,
          items: [row],
          summary: row,
        })
      }
      return envelope({ items: [], groups: [], channels: [], meta: {} })
    })
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      render(
        <QueryClientProvider client={client}>
          <ChannelObservability />
        </QueryClientProvider>
      )
      fireEvent.click(await screen.findByText('Yesterday'))
      const source = await screen.findByRole('button', { name: 'View models' })
      source.focus()
      fireEvent.click(source)
      await waitFor(() =>
        expect(requests[0]?.get('health_end_timestamp')).toBe(String(end))
      )
      await screen.findByRole('button', { name: 'alpha-1 · Needs attention 1' })
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      await screen.findByRole('button', { name: 'alpha-2 · Needs attention 1' })
      expect(requests).toHaveLength(2)
      for (const params of requests) {
        expect(params.get('health_start_timestamp')).toBe(String(end - 1800))
        expect(params.get('baseline_start_timestamp')).toBe(String(end - 88200))
        expect(params.get('channel_ids')).toBe('7')
        expect(params.get('health_level')).toBe('abnormal')
        const source = new URLSearchParams(params.get('health_scope') || '')
        expect(source.get('data_origin')).toBe('live')
        expect(source.has('channel_ids')).toBe(false)
        expect(source.has('start_timestamp')).toBe(false)
        expect(params.get('start_timestamp')).toBe(
          yesterday.get('start_timestamp')
        )
        expect(params.get('end_timestamp')).toBe(yesterday.get('end_timestamp'))
      }
      if (exit === 'return') {
        fireEvent.click(
          screen.getByRole('button', { name: 'Back to source view' })
        )
        await waitFor(() => expect(source).toHaveFocus())
      } else {
        fireEvent.click(screen.getByRole('tab', { name: 'Health overview' }))
        expect(
          screen.queryByRole('button', { name: 'Back to source view' })
        ).not.toBeInTheDocument()
      }
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
      await waitFor(() => expect(yesterday.has('channel_ids')).toBe(false))
    } finally {
      get.mockRestore()
      scroll.mockRestore()
      client.clear()
    }
  }
)

it('Default 中文宿主使用真实字典显示筛选、空状态与重试', async () => {
  const i18n = createInstance()
  await i18n.init({ lng: 'zhCN', resources: { zhCN: zh }, fallbackLng: false })
  const load = vi
    .fn()
    .mockResolvedValueOnce({ success: false })
    .mockResolvedValueOnce({
      success: true,
      data: {
        view: 'overview',
        axis: 'models',
        model_dimension: 'requested',
        page: 1,
        page_size: 30,
        start_timestamp: end - 3600,
        end_timestamp: end,
        total: 0,
        items: [],
        summary: { attention: 0 },
        health_window: {
          current_start_timestamp: end - 1800,
          current_end_timestamp: end,
        },
      },
    })
  render(
    <I18nextProvider i18n={i18n}>
      <ImpactExplorer
        tab='models'
        params={new URLSearchParams()}
        range='1h'
        Button={Button}
        load={load}
      />
    </I18nextProvider>
  )
  fireEvent.click(await screen.findByRole('button', { name: '重试' }))
  expect(
    await screen.findByText(zh.translation['No matching records'])
  ).toBeVisible()
  expect(screen.getByRole('button', { name: '表现' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByRole('option', { name: '所有渠道' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '需关注 0' })).toBeDisabled()
})

it.each([false, true])(
  '窄屏为 %s 时首字只显示一次，混合表中的非流式行只显示耗时',
  async (narrow) => {
    const media = window.matchMedia
    const mock = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...media(query),
      matches: narrow,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    try {
      const row = {
        key: 'a'.repeat(64),
        model_hash: 'a'.repeat(64),
        model_name: 'alpha',
        streaming: true,
        attention: 0,
        ttft: 1.25,
        speed: 42,
        calls: 80,
        failures: 0,
        rate: 0,
      }
      const batch = {
        ...row,
        key: 'b'.repeat(64),
        model_hash: 'b'.repeat(64),
        model_name: 'beta',
        streaming: false,
        duration: 3.75,
      }
      const load = async () => ({
        success: true,
        data: {
          view: 'overview',
          axis: 'models',
          model_dimension: 'requested',
          start_timestamp: end - 300,
          end_timestamp: end,
          health_window: {
            current_start_timestamp: end - 1800,
            current_end_timestamp: end,
          },
          summary: row,
          page: 1,
          page_size: 30,
          total: 2,
          config: {},
          items: [row, batch],
        },
      })
      render(
        <ImpactExplorer
          tab='models'
          params={new URLSearchParams()}
          range='24h'
          Button={Button}
          load={load}
        />
      )
      const stream = await screen.findByRole('row', { name: /alpha/ })
      const onlyBatch = screen.getByRole('row', { name: /beta/ })
      expect(within(stream).getAllByText('1.25')).toHaveLength(1)
      const header = screen.queryByRole('columnheader', {
        name: /First-token wait/,
      })
      expect(!!header).toBe(!narrow)
      expect(
        within(stream).getAllByRole('cell')[0].textContent?.includes('1.25')
      ).toBe(narrow)
      expect(onlyBatch).toHaveTextContent('3.75')
      expect(onlyBatch).not.toHaveTextContent(
        /1\.25|42\.0|First-token|Reference only|No streaming/
      )
    } finally {
      mock.mockRestore()
    }
  }
)

it('模型总表默认跨组，切换视角和弹窗逐项查看沿用真实窗口并恢复焦点', async () => {
  const requests: URLSearchParams[] = []
  const model = 'a'.repeat(64)
  const load = async (url: string) => {
    const p = new URL(url, 'http://localhost').searchParams
    requests.push(p)
    const row = {
      key: model,
      model_name: 'alpha',
      model_hash: model,
      calls: 100,
      failures: 1,
      group_name: '企业组',
      group_key: 'id:7',
      channel_id: 11,
      channel_name: '主渠道',
      stream: true,
      streaming: true,
      cache_input: 1234567,
      attention: 1,
      health_level: 'attention',
      health_reasons: [],
    }
    return {
      success: true,
      data: {
        view: 'overview',
        axis: p.get('axis'),
        model_dimension: 'requested',
        start_timestamp: end - 86400,
        end_timestamp: end,
        summary: row,
        health_window: {
          current_start_timestamp: end - 1800,
          current_end_timestamp: end,
        },
        page: 1,
        page_size: Number(p.get('page_size')),
        total: 1,
        config: {},
        items: [row],
      },
    }
  }
  render(
    <ImpactExplorer
      tab='models'
      params={new URLSearchParams()}
      range='24h'
      Button={Button}
      load={load}
    />
  )
  const source = await screen.findByRole('button', { name: 'alpha' })
  expect(requests).toHaveLength(1)
  expect(requests[0].has('groups')).toBe(false)
  expect(requests[0].has('channel_ids')).toBe(false)
  expect(requests[0].get('axis')).toBe('models')
  fireEvent.click(screen.getByRole('button', { name: 'Token usage' }))
  expect(screen.getAllByText('1.23M').length).toBeGreaterThan(0)
  source.focus()
  fireEvent.click(source)
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(await dialog.findByRole('button', { name: '企业组' }))
  await dialog.findByRole('button', { name: /主渠道/ })
  expect(requests.at(-1)?.get('requested_model_hashes')).toBe(model)
  expect(requests.at(-1)?.get('group_key')).toBe('id:7')
  expect(requests.at(-1)?.get('end_timestamp')).toBe(String(end))
  fireEvent.click(dialog.getByRole('button', { name: 'Back' }))
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(source).toHaveFocus()
})

it('切组后忽略过期响应，从需关注第二页查看证据与失败后返回原位置', async () => {
  const requests: URLSearchParams[] = []
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const modelHash = 'b'.repeat(64)
  const load = async (url: string) => {
    const p = new URL(url, 'http://localhost').searchParams
    requests.push(p)
    if (!p.has('groups')) await pending
    const page = Number(p.get('page'))
    const row = {
      key: modelHash,
      model_name: p.has('groups') ? `alpha-${page}` : 'stale',
      model_hash: modelHash,
      calls: 200,
      failures: 20,
      group_name: '企业组',
      group_key: 'id:3',
      channel_id: 11,
      channel_name: '主渠道',
      stream: true,
      streaming: true,
      attention: 11,
      health_level: 'abnormal',
      health_reasons: [
        {
          metric: 'quality_success_rate',
          current_value: 0.9,
          threshold: 0.95,
          current_samples: 200,
        },
      ],
    }
    const samples = p.get('view') === 'samples'
    return {
      success: true,
      data: {
        view: p.get('view'),
        axis: p.get('axis'),
        model_dimension: 'upstream',
        start_timestamp: end - 86400,
        end_timestamp: end,
        summary: row,
        health_window: {
          current_start_timestamp: end - 1800,
          current_end_timestamp: end,
        },
        page,
        page_size: Number(p.get('page_size')),
        total: samples ? 0 : 11,
        config: {},
        items: samples ? [] : [row],
      },
    }
  }
  render(
    <ImpactExplorer
      tab='models'
      params={new URLSearchParams('model_dimension=upstream')}
      range='24h'
      Button={Button}
      load={load}
      options={{ groups: [{ code: 'vip', name: '企业组' }], channels: [] }}
    />
  )
  fireEvent.change(screen.getByRole('combobox', { name: 'Group' }), {
    target: { value: 'vip' },
  })
  const trigger = await screen.findByRole('button', {
    name: 'alpha-1 · Needs attention 11',
  })
  release()
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(await dialog.findByRole('button', { name: 'Next' }))
  const item = await dialog.findByRole('button', { name: 'alpha-2' })
  const scroll = dialog.getByRole('region')
  scroll.scrollLeft = 55
  item.focus()
  fireEvent.click(item)
  expect(
    dialog.getAllByText(/95.00%/).filter((node) => !node.closest('[hidden]'))
  ).toHaveLength(1)
  fireEvent.click(dialog.getByRole('button', { name: 'Raw failures' }))
  await dialog.findByText('No matching records')
  const raw = requests.at(-1)
  expect(raw?.get('groups')).toBe('vip')
  expect(raw?.get('group_key')).toBe('id:3')
  expect(raw?.get('upstream_model_hashes')).toBe(modelHash)
  expect(raw?.get('channel_ids')).toBe('11')
  expect(raw?.get('stream')).toBe('true')
  expect(raw?.has('q')).toBe(false)
  fireEvent.click(dialog.getByRole('button', { name: 'Back' }))
  fireEvent.click(dialog.getByRole('button', { name: 'Back' }))
  expect(item).toHaveFocus()
  expect(scroll.scrollLeft).toBe(55)
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
  expect(trigger).toHaveFocus()
  expect(screen.queryByText('stale')).not.toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Group' })).toHaveValue('vip')
})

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
