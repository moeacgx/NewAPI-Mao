import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { defaultFilters } from '../insight-window'
import { OverviewView } from '../overview-view'

it.each([
  [undefined, undefined, undefined, '—', '—', '—'],
  [null, null, null, '—', '—', '—'],
  [0, 0, 0, '0', '0.00%', '0'],
  [60000, 0.6, 1200, '60K', '60.00%', '1.2K'],
  [60, 0.6, 0, '60', '60.00%', '0'],
])(
  '健康概览读取 %s 使用配对数据，保留蓝徽标与写入未知状态',
  async (read, ratio, write, display, percent, expectedWrite) => {
    const pairedInput = read === 60 ? 100 : 100000

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url.endsWith('/summary')
          ? {
              summary: {
                channel_attempt_count: 2,
                total_tokens: read === 60 ? 1000 : 1000000,
                input_tokens_total: read === 60 ? 1000 : 100000,
                cache_paired_input_tokens: ratio == null ? null : pairedInput,
                cache_read_tokens: 999999,
                cache_write_tokens: 999999,
                cache_token_hit_rate: 0.99,
                cache_paired_read_tokens: read,
                cache_read_ratio: ratio,
                cache_reported_write_tokens: write,
              },
            }
          : { points: [], items: [] },
      },
    }))
    try {
      render(
        <QueryClientProvider client={client}>
          <OverviewView
            filters={defaultFilters()}
            refreshKey={0}
            onReset={() => {}}
          />
        </QueryClientProvider>
      )
      const badge = await screen.findByLabelText(`Cache read ratio ${percent}`)
      expect(badge).toHaveClass('ci-cache-badge')
      expect(badge.parentElement).toHaveTextContent(display)
      expect(badge.parentElement).not.toHaveTextContent('1M')
      if (read != null) {
        expect(badge.parentElement?.querySelector('[title]')).toHaveAttribute(
          'title',
          `${read.toLocaleString()} Token`
        )
      }
      const composition = within(
        screen.getByRole('region', { name: 'Token composition' })
      )
      const cacheRead = within(
        composition.getByRole('group', { name: 'Cache reads' })
      )
      const cacheWrite = within(
        composition.getByRole('group', { name: 'Cache writes' })
      )
      expect(
        cacheRead.getByLabelText(
          read == null ? '— Token' : `${read.toLocaleString()} Token`
        )
      ).toHaveTextContent(display)
      expect(
        cacheWrite.getByLabelText(
          write == null ? '— Token' : `${write.toLocaleString()} Token`
        )
      ).toHaveTextContent(expectedWrite)
      if (read == null) {
        expect(cacheRead.queryByRole('progressbar')).not.toBeInTheDocument()
      } else {
        expect(cacheRead.getByRole('progressbar')).toHaveAttribute(
          'aria-valuenow',
          read === 0 ? '0' : '6'
        )
      }
      if (write == null) {
        expect(cacheWrite.queryByRole('progressbar')).not.toBeInTheDocument()
      } else {
        expect(cacheWrite.getByRole('progressbar')).toHaveAttribute(
          'aria-valuenow',
          String((write / (read === 60 ? 1000 : 1000000)) * 100)
        )
      }
      expect(
        composition.getByText('Bars show a share of all recorded tokens.')
      ).toBeInTheDocument()
      expect(
        screen
          .getAllByText('Cache writes', { exact: false, selector: 'span' })
          .some((node) => node.textContent === `Cache writes ${expectedWrite}`)
      ).toBe(true)
    } finally {
      client.clear()
    }
  }
)
