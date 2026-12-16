import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { FilterBar } from '../filter-bar'
import { ChannelObservability } from '../index'
import { defaultFilters } from '../insight-window'

function renderFilterBar(showResponseMode: boolean) {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <FilterBar
        filters={{ ...defaultFilters(), stream: 'false' }}
        onChange={vi.fn()}
        onReset={vi.fn()}
        showResponseMode={showResponseMode}
      />
    </QueryClientProvider>
  )
}

it('速度监控隐藏通用响应方式筛选，返回统计页时保留非流式选择', () => {
  const view = renderFilterBar(false)
  fireEvent.click(screen.getByRole('button', { name: 'Advanced filters' }))
  expect(screen.queryByText('Response mode')).not.toBeInTheDocument()

  view.unmount()
  renderFilterBar(true)
  fireEvent.click(screen.getByRole('button', { name: 'Advanced filters' }))
  expect(screen.getByText('Response mode')).toBeInTheDocument()
  expect(screen.getByText('Non-streaming')).toBeInTheDocument()
})

it('真实入口选非流式后进入速度页只查流式，切回仍保留非流式筛选', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const requests: URLSearchParams[] = []
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const params = new URL(url, 'http://localhost').searchParams
    if (url.includes('/impact?')) requests.push(params)
    return {
      data: {
        success: true,
        data: url.endsWith('/config')
          ? { revision: 1 }
          : {
              groups: [],
              channels: [],
              items: [],
              points: [],
              total: 0,
              meta: {},
              health_window: {},
              level_counts: {},
              config: {},
            },
      },
    }
  })
  try {
    render(
      <QueryClientProvider client={client}>
        <ChannelObservability />
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Advanced filters' }))
    await user.click(screen.getByRole('combobox', { name: 'Response mode' }))
    await user.click(screen.getByRole('option', { name: 'Non-streaming' }))
    await user.click(screen.getByRole('tab', { name: 'Speed monitor' }))
    expect(screen.queryByText('Response mode')).not.toBeInTheDocument()
    expect(
      await screen.findByText(/Only streaming requests are included/)
    ).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Health overview' }))
    expect(
      screen.getByRole('combobox', { name: 'Response mode' })
    ).toHaveTextContent('Non-streaming')
    expect(
      requests
        .filter((p) => p.has('monitor'))
        .every((p) => p.get('stream') === 'true')
    ).toBe(true)
  } finally {
    client.clear()
  }
})
