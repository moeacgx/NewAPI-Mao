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
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { Route as TicketManagementRoute } from '@/routes/_authenticated/ticket-management/index'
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
// 保留真实复核实现，只把整次复核的截止时间缩短到 80ms，让“传输一直待定”的
// 截止路径能在测试里快速触发；截止、取消与迟到结果保护本身仍是生产代码。
vi.mock('../access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../access')>()
  return {
    ...actual,
    verifyTicketAdminAccess: (
      options: Parameters<typeof actual.verifyTicketAdminAccess>[0] = {}
    ) => actual.verifyTicketAdminAccess({ ...options, deadlineMs: 80 }),
  }
})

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
  return response({})
}

let selfHandler: () => Promise<unknown>

function mountTicketRoute(initialSelf: () => Promise<unknown>) {
  selfHandler = initialSelf
  vi.mocked(api.get).mockImplementation((url) => {
    if (String(url) === '/api/user/self') return selfHandler() as never
    if (String(url) === '/api/ticket-admin') {
      return Promise.resolve(response(pageOf())) as never
    }
    return Promise.resolve(fallbackResponse(String(url))) as never
  })

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  const rootRoute = createRootRouteWithContext<{
    queryClient: QueryClient
  }>()({
    component: () => <Outlet />,
  })
  const guardRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/ticket-management',
    beforeLoad: (options) =>
      TicketManagementRoute.options.beforeLoad?.(options as never),
    component: () => <Tickets admin />,
  })
  const forbiddenRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/403',
    component: () => <p>Forbidden page</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([guardRoute, forbiddenRoute]),
    history: createMemoryHistory({ initialEntries: ['/ticket-management'] }),
    context: { queryClient },
  })

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

beforeEach(() => {
  useAuthStore.getState().auth.setBundle(bundle(staleDenied, 'sid-a'))
})
afterEach(() => {
  useAuthStore.getState().auth.reset()
  vi.resetAllMocks()
})

describe('后台工单管理入口：真实内存路由下的复核截止与重试', () => {
  it('复核传输一直待定时，截止后进入可重试页面而不是 403', async () => {
    mountTicketRoute(() => new Promise(() => undefined))

    expect(
      await screen.findByText('Could not verify ticket permissions.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
    expect(screen.queryByText('Forbidden page')).not.toBeInTheDocument()
    expect(api.get).not.toHaveBeenCalledWith(
      '/api/ticket-admin',
      expect.anything()
    )
  })

  it('截止后点击 Retry 重新复核，成功后加载列表', async () => {
    const user = userEvent.setup()
    mountTicketRoute(() => new Promise(() => undefined))

    expect(
      await screen.findByText('Could not verify ticket permissions.')
    ).toBeVisible()

    selfHandler = async () => response(adminReadable)
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByRole('button', { name: /#17 First load request/ })
    ).toBeVisible()
    expect(
      screen.queryByText('Could not verify ticket permissions.')
    ).not.toBeInTheDocument()
  })

  it('服务端确认拒绝时跳转 403，且不请求管理列表', async () => {
    mountTicketRoute(async () => response(staleDenied))

    expect(await screen.findByText('Forbidden page')).toBeVisible()
    expect(api.get).not.toHaveBeenCalledWith(
      '/api/ticket-admin',
      expect.anything()
    )
  })

  it('同一次导航中路由守卫与页面复用同一次复核结论', async () => {
    mountTicketRoute(async () => response(adminReadable))

    expect(
      await screen.findByRole('button', { name: /#17 First load request/ })
    ).toBeVisible()
    const selfCalls = vi
      .mocked(api.get)
      .mock.calls.filter(([url]) => String(url) === '/api/user/self')
    expect(selfCalls).toHaveLength(1)
  })
})
