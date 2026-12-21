import { render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'

import { Button } from '@/components/ui/button'

import { ImpactExplorer } from '../../../../shared/channel-impact'

const usage = {
  key: 'id:7',
  group_key: 'id:7',
  group_name: '企业组',
  calls: 16000,
  cache_input: 1280189518,
  cache_output: 5286529,
  cache_read: 1142590910,
  cache_write: 1091403,
  cache_paired_input: 1280189518,
  cache_pair_count: 8056,
  cache_usage_count: 15393,
  cache_ratio: 0.8925,
}

function loadUsage(row: typeof usage) {
  return async () => ({
    success: true,
    data: {
      view: 'groups',
      start_timestamp: 1799913600,
      end_timestamp: 1800000000,
      page: 1,
      page_size: 30,
      total: 1,
      model_dimension: 'requested',
      minimum: 30,
      reliable: true,
      coverage: { complete: true },
      config: {},
      summary: row,
      items: [row],
    },
  })
}

it('概览和表格使用 K/M/B 缩写，缓存徽标和完整数量仍可查看', async () => {
  render(
    <ImpactExplorer
      tab='overview'
      params={new URLSearchParams()}
      range='24h'
      Button={Button}
      load={loadUsage(usage)}
    />
  )
  const row = await screen.findByRole('row', { name: /企业组/ })
  const cell = within(row).getAllByRole('cell')[1]
  expect(cell).toHaveTextContent('1.28B / 5.29M')
  expect(cell).toHaveTextContent('Cache read ↓ 1.14B')
  expect(cell).toHaveTextContent('Cache write ↑ 1.09M')
  expect(cell).toHaveTextContent('Paired input 1.28B')
  expect(cell).toHaveTextContent(
    `Coverage ${usage.cache_pair_count.toLocaleString()} / ${usage.cache_usage_count.toLocaleString()}`
  )
  expect(cell).not.toHaveTextContent('Token')
  expect(cell).not.toHaveTextContent('Input / Output')
  expect(
    within(cell).getByLabelText('Cache read ratio 89.25%')
  ).toHaveTextContent('89.25%')
  for (const value of [
    usage.cache_input,
    usage.cache_output,
    usage.cache_read,
    usage.cache_write,
  ]) {
    expect(
      screen.getAllByTitle(`${value.toLocaleString()} Token`).length
    ).toBeGreaterThanOrEqual(2)
  }
  expect(
    screen.getAllByLabelText(`${usage.cache_read.toLocaleString()} Token`)
  ).toHaveLength(2)
})

it.each([
  [0, '0'],
  [999, '999'],
  [1000, '1K'],
  [118384, '118.38K'],
  [999999, '1M'],
  [1000000, '1M'],
  [20105758, '20.11M'],
  [1000000000, '1B'],
])('Token 数量 %s 显示为 %s，保留精确原值', async (value, display) => {
  render(
    <ImpactExplorer
      tab='overview'
      params={new URLSearchParams()}
      range='24h'
      Button={Button}
      load={loadUsage({ ...usage, cache_input: value })}
    />
  )
  const row = await screen.findByRole('row', { name: /企业组/ })
  const cell = within(row).getAllByRole('cell')[1]
  expect(
    within(cell).getByTitle(`${value.toLocaleString()} Token`)
  ).toHaveTextContent(display)
})
