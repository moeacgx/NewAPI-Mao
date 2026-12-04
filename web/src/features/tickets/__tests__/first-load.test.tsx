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
import { isRedirect } from '@tanstack/react-router'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { Tickets } from '..'
import type { Ticket } from '../types'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  getSelf: vi.fn(),
}))
// 仅隔离第三方图标的浏览器 JSON 资源，不替换被测页面或业务逻辑。
vi.mock('@lobehub/icons', () => ({}))
vi.mock('@hugeicons/core-free-icons', () => ({
  Cancel01Icon: [],
  UnfoldMoreIcon: [],
  Tick02Icon: [],
}))

const ticket: Ticket = {
  id: 17,
  user_id: 7,
  title: 'First load request',
  category: 'general',
  priority: 'normal',
  status: 'open',
  version: 1,
  created_at: 1792634400,
  updated_at: 1792634400,
}

const adminReadable = {
  id: 7,
  username: 'admin',
  role: 10,
  permissions: { admin_permissions: { tickets: { read: true, write: true } } },
}
// 登录时缓存的快照没有新的工单权限，服务端策略已授权。
const staleDenied = {
  id: 7,
  username: 'admin',
  role: 10,
  permissions: { admin_permissions: { tickets: { read: false, write: false } } },
}
const freshDenied = { ...staleDenied }

function response<T>(data: T) {
  return { data: { success: true, message: '', data } }
}

function pageOf(items: Ticket[] = [ticket]) {
  return { page: 1, page_size: 20, total: items.length, items }
}

function mockServer(options: {
  self?: () => Promise<unknown>
  selfUser?: unknown
  list?: () => Promise<unknown>
}) {
  vi.mocked(api.get).mockImplementation(async (url) => {
    const target = String(url)
    if (target === '/api/user/self') {
      if (options.self) return (await options.self()) as never
      return response(options.selfUser) as never
    }
    if (target === '/api/ticket-admin') {
      if (options.list) return (await options.list()) as never
      return response(pageOf()) as never
    }
    if (target.endsWith('auto-reply')) {
      return response({ enabled: false, content: 'Received' }) as never
    }
    if (target.endsWith('auto-archive')) {
      return response({
        enabled: false,
        inactive_days: 30,
        statuses: ['resolved', 'closed'],
      }) as never
    }
    return response({}) as never
  })
}

function Wrapper(props: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      })
  )
  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
}

beforeEach(() => {
  useAuthStore.getState().auth.setUser(staleDenied)
})
afterEach(() => {
  useAuthStore.getState().auth.reset()
  vi.resetAllMocks()
})

describe('后台工单首次加载：权限快照落后时的自愈', () => {
  it('缓存快照未授权但服务端已授权时自动复核并加载列表，无需手动刷新', async () => {
    mockServer({ selfUser: adminReadable })
    render(<Tickets admin />, { wrapper: Wrapper })

    expect(
      await screen.findByRole('button', { name: /#17 First load request/ })
    ).toBeVisible()
    expect(
      screen.queryByText('You do not have permission to view tickets.')
    ).not.toBeInTheDocument()
    // 复核结果写回登录态，后续侧栏、守卫与页面使用同一份快照。
    expect(
      useAuthStore.getState().auth.user?.permissions?.admin_permissions
        ?.tickets?.read
    ).toBe(true)
  })

  it('复核前不把“尚未确认”当成无权限，服务端确认拒绝后才展示无权限且不请求列表', async () => {
    mockServer({ selfUser: freshDenied })
    render(<Tickets admin />, { wrapper: Wrapper })

    expect(
      await screen.findByText('You do not have permission to view tickets.')
    ).toBeVisible()
    expect(api.get).toHaveBeenCalledWith(
      '/api/user/self',
      expect.objectContaining({ disableDuplicate: true })
    )
    expect(api.get).not.toHaveBeenCalledWith(
      '/api/ticket-admin',
      expect.anything()
    )
  })

  it('复核遇到临时异常时展示可重试错误，重试成功后加载列表', async () => {
    const user = userEvent.setup()
    let attempts = 0
    mockServer({
      selfUser: adminReadable,
      self: async () => {
        attempts += 1
        if (attempts === 1) throw new Error('network down')
        return response(adminReadable)
      },
    })
    render(<Tickets admin />, { wrapper: Wrapper })

    expect(
      await screen.findByText('Could not verify ticket permissions.')
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByRole('button', { name: /#17 First load request/ })
    ).toBeVisible()
  })

  it('登录态尚未就绪时展示加载状态，就绪后自动加载列表', async () => {
    useAuthStore.getState().auth.setUser(null)
    mockServer({ selfUser: adminReadable })
    render(<Tickets admin />, { wrapper: Wrapper })

    expect(screen.getByRole('status')).toHaveTextContent(
      'Waiting for your session…'
    )
    act(() => useAuthStore.getState().auth.setUser(adminReadable))
    expect(
      await screen.findByRole('button', { name: /#17 First load request/ })
    ).toBeVisible()
  })

  it('迟到权限复核不能覆盖新登录账号', async () => {
    let resolveSelf: (value: unknown) => void = () => undefined
    const pendingSelf = new Promise((resolve) => {
      resolveSelf = resolve
    })
    mockServer({ self: () => pendingSelf })
    render(<Tickets admin />, { wrapper: Wrapper })
    await waitFor(() => expect(api.get).toHaveBeenCalled())

    act(() =>
      useAuthStore
        .getState()
        .auth.setUser({ ...adminReadable, id: 9, username: 'next-admin' })
    )
    await act(async () => {
      resolveSelf(response(adminReadable))
      await pendingSelf
    })

    expect(useAuthStore.getState().auth.user?.id).toBe(9)
  })
})

describe('后台工单路由守卫：权限快照落后时不直接拒绝', () => {
  async function runGuard() {
    const mod = await import(
      '@/routes/_authenticated/ticket-management/index'
    )
    const beforeLoad = (
      mod.Route.options as {
        beforeLoad?: (options: {
          context: { queryClient: QueryClient }
        }) => Promise<unknown> | unknown
      }
    ).beforeLoad
    expect(beforeLoad).toBeTypeOf('function')
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    return beforeLoad?.({ context: { queryClient } })
  }

  it('缓存快照未授权但服务端已授权时允许进入', async () => {
    mockServer({ selfUser: adminReadable })
    await expect(runGuard()).resolves.toBeUndefined()
  })

  it('服务端确认拒绝时跳转到 403', async () => {
    mockServer({ selfUser: freshDenied })
    await expect(runGuard()).rejects.toSatisfy((error: unknown) => {
      if (!isRedirect(error)) return false
      return (error as { options?: { to?: string } }).options?.to === '/403'
    })
  })
})
