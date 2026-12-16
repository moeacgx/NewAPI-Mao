import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SpeedMonitorView } from '../speed-monitor-view'

it('渠道表把有读数的低覆盖项标为参考，另一项仍独立判色', async () => {
  const config = {
    revision: 1,
    model_dimension: 'requested',
    output_speed_red_yellow: 10,
    output_speed_yellow_green: 25,
    output_speed_green_deep: 50,
  }
  const row = {
    group: 'vip',
    group_name: '企业组',
    channel_id: 7,
    channel_name: '甲渠道',
    stream: true,
    model_name: 'model-a',
    avg_ttft_ms: 1200,
    ttft_sample_count: 1,
    ttft_sample_sufficient: false,
    stream_tps: 40,
    generation_sample_count: 20,
    generation_candidate_count: 20,
    speed_sample_sufficient: true,
  }
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.endsWith('/config')) return { data: { data: config } }
    if (url.includes('/options')) {
      return { data: { data: { groups: [], channels: [], models: [] } } }
    }
    return {
      data: { data: { reliable: true, config, items: [row], total: 1 } },
    }
  })
  render(<SpeedMonitorView />)
  const channel = within(await screen.findByRole('row', { name: /甲渠道/ }))
  expect(channel.getByRole('cell', { name: /1\.20 s/ })).toHaveTextContent(
    'Reference only'
  )
  expect(
    channel.getByRole('cell', { name: /40\.0 token\/s/ })
  ).toHaveTextContent('Good')
})
