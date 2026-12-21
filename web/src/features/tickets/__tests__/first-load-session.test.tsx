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
import { act, render, screen, waitFor } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import {
  useAuthStore,
  type AuthBundle,
  type AuthUser,
} from '@/stores/auth-store'

import { Tickets } from '..'
import type { Ticket } from '../types'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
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

const adminReadable: AuthUser = {
  id: 7,
  username: 'admin',
  role: 10,
  permissions: { admin_permissions: { tickets: { read: true, write: true } } },
}
// 登录时缓存的快照没有新的工单权限，服务端策略已授权。
const staleDenied: AuthUser = {
  id: 7,
  username: 'admin',
  role: 10,
  permissions: { admin_permissions: { tickets: { read: false, write: false } } },
}

function bundle(user: AuthUser, sid: string): AuthBundle {
  return {
    access_token: `token-${sid}`,
    token_type: 'Bearer',
    access_expires_at: Math.floor(Date.now() / 1000) + 3600,
    user,
    session: {
      sid,
      current: true,
      login_method: 'password',
      ip: '127.0.0.1',
      user_agent: 'vitest',
      created_at: 0,
      last_active_at: 0,
      expires_at: 0,
    },
  }
}

function response<T>(data: T) {
  return { data: { success: true, message: '', data } }
}

function pageOf(items: Ticket[] = [ticket]) {
  return { page: 1, page_size: 20, total: items.length, items }
}

function ticketRead(user: AuthUser | null): boolean | undefined {
  return user?.permissions?.admin_permissions?.tickets?.read
}

function fallbackResponse(url: string) {
  if (url.endsWith('auto-reply')) {
    return response({ enabled: false, content: 'Received' })
  }
  if (url.endsWith('auto-archive')) {
    return response({
      enabled: false,
      inactive_days: 30,
      statuses: ['resolved', 'closed'],
    })
  }
  return response(pageOf())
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
  useAuthStore.getState().auth.setBundle(bundle(staleDenied, 'sid-a'))
})
afterEach(() => {
  useAuthStore.getState().auth.reset()
  vi.resetAllMocks()
})

describe('后台工单复核：结果绑定发起时的会话与权限快照', () => {
  it('同账号新会话的旧回包不覆盖新会话的身份与权限，也不恢复列表', async () => {
    const pending: Array<(value: unknown) => void> = []
    vi.mocked(api.get).mockImplementation((url) => {
      if (String(url) === '/api/user/self') {
        return new Promise((resolve) => {
          pending.push(resolve)
        }) as never
      }
      return Promise.resolve(fallbackResponse(String(url))) as never
    })

    render(<Tickets admin />, { wrapper: Wrapper })
    await waitFor(() => expect(pending).toHaveLength(1))

    // 同一账号重新登录后的新会话：SID 变化，快照仍是拒绝。
    const nextSnapshot: AuthUser = {
      ...staleDenied,
      permissions: {
        admin_permissions: { tickets: { read: false, write: false } },
      },
    }
    act(() =>
      useAuthStore.getState().auth.setBundle(bundle(nextSnapshot, 'sid-b'))
    )
    await waitFor(() => expect(pending).toHaveLength(2))

    // 旧会话的复核回包此时才到达，内容对工单读取是允许的。
    await act(async () => {
      pending[0](response(adminReadable))
    })

    expect(useAuthStore.getState().auth.session?.sid).toBe('sid-b')
    expect(useAuthStore.getState().auth.user).toBe(nextSnapshot)
    expect(ticketRead(useAuthStore.getState().auth.user)).toBe(false)
    expect(api.get).not.toHaveBeenCalledWith(
      '/api/ticket-admin',
      expect.anything()
    )

    await act(async () => {
      pending[1](response(staleDenied))
    })
    expect(
      await screen.findByText('You do not have permission to view tickets.')
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /#17 First load request/ })
    ).not.toBeInTheDocument()
  })

  it('同一会话内更新的拒绝快照不会被旧的允许结论恢复列表', async () => {
    let selfResponse: unknown = response(adminReadable)
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (String(url) === '/api/user/self') return selfResponse as never
      return fallbackResponse(String(url)) as never
    })

    render(<Tickets admin />, { wrapper: Wrapper })
    expect(
      await screen.findByRole('button', { name: /#17 First load request/ })
    ).toBeVisible()

    // 同一会话内被写入更新的快照：服务端已撤回工单读取权限。
    const updatedDenied: AuthUser = {
      ...staleDenied,
      permissions: {
        admin_permissions: { tickets: { read: false, write: true } },
      },
    }
    selfResponse = response(updatedDenied)
    act(() => useAuthStore.getState().auth.setBundle(bundle(updatedDenied, 'sid-a')))

    expect(
      await screen.findByText('You do not have permission to view tickets.')
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /#17 First load request/ })
    ).not.toBeInTheDocument()
    // 顶部 Refresh 只在可读取时出现，确认拒绝后不能残留“刷新即可恢复”的入口。
    expect(
      screen.queryByRole('button', { name: 'Refresh' })
    ).not.toBeInTheDocument()
    expect(useAuthStore.getState().auth.user).toBe(updatedDenied)
  })

  it('退出登录后到达的旧复核结果不写回登录态', async () => {
    let resolveSelf: (value: unknown) => void = () => undefined
    const pendingSelf = new Promise((resolve) => {
      resolveSelf = resolve
    })
    vi.mocked(api.get).mockImplementation((url) => {
      if (String(url) === '/api/user/self') return pendingSelf as never
      return Promise.resolve(response(pageOf())) as never
    })

    render(<Tickets admin />, { wrapper: Wrapper })
    await waitFor(() => expect(api.get).toHaveBeenCalled())

    act(() => useAuthStore.getState().auth.reset())
    await act(async () => {
      resolveSelf(response(adminReadable))
      await pendingSelf
    })

    expect(useAuthStore.getState().auth.user).toBeNull()
    expect(useAuthStore.getState().auth.session).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Waiting for your session…'
    )
    expect(api.get).not.toHaveBeenCalledWith(
      '/api/ticket-admin',
      expect.anything()
    )
  })

  it('切换到另一账号后，前一个账号的复核结果不覆盖新账号', async () => {
    let resolveSelf: (value: unknown) => void = () => undefined
    const pendingSelf = new Promise((resolve) => {
      resolveSelf = resolve
    })
    vi.mocked(api.get).mockImplementation((url) => {
      if (String(url) === '/api/user/self') return pendingSelf as never
      return Promise.resolve(response(pageOf())) as never
    })

    render(<Tickets admin />, { wrapper: Wrapper })
    await waitFor(() => expect(api.get).toHaveBeenCalled())

    const nextAdmin: AuthUser = {
      id: 9,
      username: 'next-admin',
      role: 10,
      permissions: {
        admin_permissions: { tickets: { read: true, write: true } },
      },
    }
    act(() =>
      useAuthStore.getState().auth.setBundle(bundle(nextAdmin, 'sid-other'))
    )
    await act(async () => {
      resolveSelf(response(adminReadable))
      await pendingSelf
    })

    expect(useAuthStore.getState().auth.user).toBe(nextAdmin)
    expect(useAuthStore.getState().auth.session?.sid).toBe('sid-other')
  })
})
