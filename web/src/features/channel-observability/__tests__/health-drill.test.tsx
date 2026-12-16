import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ChannelObservability } from '../index'

it.each(['normal', 'abnormal'])(
  '健康等级 %s 卡片使用完整来源筛选，直接切页恢复原有渠道',
  async (level) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const health = {
      current_start_timestamp: 1799998200,
      current_end_timestamp: 1800000000,
      baseline_start_timestamp: 1799911800,
      baseline_end_timestamp: 1799998200,
    }
    let overview: URLSearchParams | undefined
    let summary = new URLSearchParams()
    vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
      const params = new URL(url, 'http://localhost').searchParams
      let data: unknown = {
        items: [],
        points: [],
        groups: [],
        channels: [],
        meta: {},
      }
      if (url.endsWith('/filters')) {
        data = {
          groups: [],
          channels: [{ channel_id: 7, channel_name: '渠道甲' }],
          meta: {},
        }
      }
      if (url.endsWith('/health')) {
        data = {
          health_window: health,
          level_counts: { normal: 0, abnormal: 1 },
          items: [
            { channel_id: 7, channel_name: '渠道甲', health_level: 'abnormal' },
          ],
        }
      }
      if (url.endsWith('/summary')) {
        summary = new URLSearchParams(config?.params)
      }
      if (params.get('view') === 'overview') {
        overview = params
        const row = {
          key: 'a'.repeat(64),
          model_name: 'alpha',
          model_hash: 'a'.repeat(64),
          calls: 100,
          attention: 1,
        }
        data = {
          view: 'overview',
          axis: params.get('axis'),
          model_dimension: 'requested',
          health_window: health,
          start_timestamp: 1799913600,
          end_timestamp: 1800000000,
          page: 1,
          page_size: 30,
          total: level === 'normal' ? 0 : 1,
          summary: { attention: level === 'normal' ? 0 : 1 },
          items: level === 'normal' ? [] : [row],
        }
      }
      return { data: { success: true, data } }
    })
    try {
      render(
        <QueryClientProvider client={client}>
          <ChannelObservability />
        </QueryClientProvider>
      )
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Advanced filters' }))
      await user.click(screen.getByRole('combobox', { name: 'Channel' }))
      await user.click(
        await screen.findByRole('option', { name: '渠道甲 (#7)' })
      )
      await waitFor(() => expect(summary.get('channel_ids')).toBe('7'))
      fireEvent.click(
        await screen.findByRole('button', {
          name: level === 'normal' ? /Health: normal/ : /Abnormal/,
        })
      )
      await waitFor(() => expect(overview?.get('health_level')).toBe(level))
      expect(
        new URLSearchParams(overview?.get('health_scope') || '').get(
          'channel_ids'
        )
      ).toBe('7')
      if (level === 'normal') {
        expect(
          await screen.findByText('No matching records')
        ).toBeInTheDocument()
      } else {
        expect(
          await screen.findByRole('button', { name: 'alpha' })
        ).toBeInTheDocument()
      }
      await user.click(screen.getByRole('tab', { name: 'Health overview' }))
      await user.click(screen.getByRole('button', { name: 'Advanced filters' }))
      expect(
        screen.getByRole('combobox', { name: 'Channel' })
      ).toHaveTextContent('渠道甲 (#7)')
    } finally {
      client.clear()
    }
  }
)
