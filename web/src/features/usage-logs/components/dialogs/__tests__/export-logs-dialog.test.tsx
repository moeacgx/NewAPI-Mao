/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ExportLogsDialog } from '../export-logs-dialog'

const { useSearch, useLogsViewScope } = vi.hoisted(() => ({
  useSearch: vi.fn(),
  useLogsViewScope: vi.fn(),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  getRouteApi: () => ({ useSearch }),
}))

vi.mock('../../usage-logs-provider', () => ({ useLogsViewScope }))

vi.mock('@/lib/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth-session')>()),
  getFreshAuthHeaders: async () => ({}),
}))

vi.mock('../../../lib/export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/export')>()),
  downloadCsv: vi.fn(),
}))

const pageStart = new Date(2026, 0, 1, 10)
const pageEnd = new Date(2026, 0, 3, 10)
const selectedStart = '2026-01-10T10:00'
const oversizedEnd = '2026-01-18T10:00'
const selectedEnd = '2026-01-16T10:00'

function statusResponse(enabled: boolean) {
  return {
    data: {
      success: true,
      data: { user_log_export_enabled: enabled, log_max_range_days: 7 },
    },
  }
}

function renderExportDialog(client: QueryClient) {
  render(
    <QueryClientProvider client={client}>
      <ExportLogsDialog />
    </QueryClientProvider>
  )
}

async function chooseRange(
  user: ReturnType<typeof userEvent.setup>,
  trigger: RegExp,
  end: string
) {
  await user.click(screen.getByRole('button', { name: trigger }))
  const inputs = document.querySelectorAll('input[type="datetime-local"]')
  expect(inputs).toHaveLength(2)
  fireEvent.change(inputs[0], { target: { value: selectedStart } })
  fireEvent.change(inputs[1], { target: { value: end } })
  await user.click(screen.getByRole('button', { name: 'Confirm' }))
}

describe('日志导出对话框', () => {
  let client: QueryClient
  const fetchExport = vi.fn<typeof fetch>()

  beforeEach(() => {
    localStorage.removeItem('status')
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    useLogsViewScope.mockReturnValue({
      canManageScope: false,
      isAdminView: false,
    })
    useSearch.mockReturnValue({
      startTime: pageStart,
      endTime: pageEnd,
      model: 'export-model',
      group: 'group-code',
      skill: 'used',
      userId: '42',
    })
    fetchExport
      .mockReset()
      .mockImplementation(
        async () => new Response('{"success":true,"data":{"count":0}}\n')
      )
    vi.stubGlobal('fetch', fetchExport)
  })

  afterEach(() => {
    client.clear()
    localStorage.removeItem('status')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('状态在挂载后关闭普通用户导出，移除入口和确认按钮', async () => {
    const error = vi.spyOn(console, 'error')
    let resolveStatus!: (response: ReturnType<typeof statusResponse>) => void
    vi.spyOn(api, 'get').mockReturnValue(
      new Promise((resolve) => {
        resolveStatus = resolve
      })
    )
    const user = userEvent.setup()
    renderExportDialog(client)
    await user.click(screen.getByRole('button', { name: 'Export' }))
    const submit = within(
      await screen.findByRole('dialog', { name: 'Export logs' })
    ).getByRole('button', { name: 'Export' })
    expect(submit).toBeEnabled()
    expect(api.get).toHaveBeenCalledWith('/api/status')

    await act(async () => resolveStatus(statusResponse(false)))
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Export' })
      ).not.toBeInTheDocument()
    )
    expect(submit).not.toBeInTheDocument()
    fireEvent.click(submit)
    expect(fetchExport).not.toHaveBeenCalled()
    expect(error.mock.calls.flat().join(' ')).not.toMatch(
      /order of Hooks|Rendered (?:fewer|more) hooks/i
    )
  })

  it.each([
    { admin: false, endpoint: '/api/log/self/export' },
    { admin: true, endpoint: '/api/log/export' },
  ])(
    '在 $endpoint 拒绝八天，合法范围保留当前筛选',
    async ({ admin, endpoint }) => {
      useLogsViewScope.mockReturnValue({
        canManageScope: admin,
        isAdminView: admin,
      })
      vi.spyOn(api, 'get').mockResolvedValue(statusResponse(!admin))
      const user = userEvent.setup()
      renderExportDialog(client)
      await user.click(screen.getByRole('button', { name: 'Export' }))
      const dialog = within(
        await screen.findByRole('dialog', { name: 'Export logs' })
      )
      await dialog.findByText(/up to 7 days/)

      await chooseRange(user, /2026-01-01/, oversizedEnd)
      const submit = dialog.getByRole('button', { name: 'Export' })
      expect(dialog.getByRole('alert')).toHaveTextContent(
        'The time range cannot exceed 7 days'
      )
      expect(submit).toBeDisabled()
      await user.click(submit)
      expect(fetchExport).not.toHaveBeenCalled()

      await chooseRange(user, /2026-01-18/, selectedEnd)
      expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
      expect(submit).toBeEnabled()
      await user.click(submit)
      await waitFor(() => expect(fetchExport).toHaveBeenCalledTimes(1))
      const url = new URL(
        String(fetchExport.mock.calls[0][0]),
        'http://localhost'
      )
      expect(url.pathname).toBe(endpoint)
      expect(Object.fromEntries(url.searchParams)).toEqual({
        model_name: 'export-model',
        group: 'group-code',
        skill: 'used',
        type: '0',
        ...(admin ? { user_id: '42' } : {}),
        start_timestamp: String(Date.parse(selectedStart) / 1000),
        end_timestamp: String(Date.parse(selectedEnd) / 1000),
      })
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
    }
  )
})
