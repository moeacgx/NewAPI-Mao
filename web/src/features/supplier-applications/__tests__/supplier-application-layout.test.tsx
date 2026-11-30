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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createElement, forwardRef, type ComponentProps, type MouseEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DirectionProvider } from '@/context/direction-provider'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { SupplierApplications } from '../index'

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }))

vi.mock('@tanstack/react-router', () => {
  type MockLinkProps = ComponentProps<'a'> & { to: string; disabled?: boolean }

  const Link = forwardRef<HTMLAnchorElement, MockLinkProps>(function MockLink(
    { to, disabled, onClick, ...props },
    ref
  ) {
    return createElement('a', {
      ...props,
      ref,
      href: to,
      'aria-disabled': disabled || undefined,
      onClick: (event: MouseEvent<HTMLAnchorElement>) => {
        event.preventDefault()
        if (!disabled) onClick?.(event)
      },
    })
  })

  const location = {
    pathname: '/supplier-applications',
    href: '/supplier-applications',
  }
  const useLocation = (options?: { select?: (value: typeof location) => unknown }) =>
    options?.select ? options.select(location) : location

  return {
    Link,
    useNavigate: () => navigate,
    useRouterState: (options?: { select?: (value: { location: typeof location }) => unknown }) =>
      options?.select ? options.select({ location }) : { location },
    useLocation,
    Outlet: () => null,
  }
})

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  getStatus: vi.fn().mockResolvedValue({ system_name: 'NewAPI-Mao' }),
  getNotice: vi.fn().mockResolvedValue({ success: true, data: '' }),
}))
// Keep the app shell real; isolate the command palette and notification feed.
vi.mock('@/components/command-menu', () => ({ CommandMenu: () => null }))
vi.mock('@/components/dialog', () => ({ Dialog: () => null }))
vi.mock('@/hooks/use-notifications', () => ({
  useNotifications: () => ({
    popoverOpen: false,
    setPopoverOpen: () => undefined,
    unreadCount: 0,
    activeTab: 'inApp',
    setActiveTab: () => undefined,
    notice: '',
    announcements: [],
    loading: false,
  }),
}))
vi.mock('@/hooks/use-top-nav-links', () => ({
  useTopNavLinks: () => [
    { title: 'Home', href: '/' },
    { title: 'Console', href: '/dashboard' },
    { title: 'Supplier Application', href: '/supplier-applications' },
    { title: 'Private Reports', href: '/private-reports', requiresAuth: true },
  ],
}))

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <DirectionProvider>
      <QueryClientProvider client={client}>
        <SupplierApplications />
      </QueryClientProvider>
    </DirectionProvider>
  )
}

afterEach(() => {
  useAuthStore.getState().auth.reset()
  vi.clearAllMocks()
})

describe('Default 供货商申请页面外框', () => {
  it('匿名访问复用控制台侧栏与公共导航，隐藏私有菜单且不读取账号数据', async () => {
    renderPage()

    const sidebar = document.querySelector('[data-sidebar="sidebar"]')
    expect(sidebar).toBeInstanceOf(HTMLElement)
    expect(screen.getByRole('banner')).toBeInTheDocument()
    const sidebarQueries = within(sidebar as HTMLElement)
    expect(
      sidebarQueries.getByRole('link', { name: 'Supplier Application' })
    ).toHaveAttribute('href', '/supplier-applications')
    expect(sidebarQueries.getByRole('link', { name: 'Home' })).toBeVisible()
    // Private entries stay out of the guest sidebar and the guest top navigation.
    expect(sidebarQueries.queryByRole('link', { name: 'Console' })).toBeNull()
    expect(
      sidebarQueries.queryByRole('link', { name: 'Private Reports' })
    ).toBeNull()
    expect(screen.queryByRole('link', { name: 'Private Reports' })).toBeNull()

    expect(
      screen.getByRole('heading', { level: 2, name: 'Supplier Application' })
    ).toBeInTheDocument()
    expect(screen.getByText('Site information')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'My submissions' })).toBeNull()
    expect(navigate).not.toHaveBeenCalled()
    expect(api.get).not.toHaveBeenCalledWith(
      '/api/supplier-applications',
      expect.anything()
    )
    expect(api.get).not.toHaveBeenCalledWith('/api/user/self', expect.anything())
    expect(api.get).not.toHaveBeenCalledWith('/api/extensions', expect.anything())
    expect(api.post).not.toHaveBeenCalled()
  })

  it('匿名访问时侧栏开关可用，能收起与展开侧栏', async () => {
    const user = userEvent.setup()
    renderPage()

    const shell = document.querySelector('[data-slot="sidebar"]')
    expect(shell).toHaveAttribute('data-state', 'expanded')
    // The header trigger is the entry visitors use on narrow screens; the rail
    // duplicates the same action on desktop, so target the header button.
    const toggle = document.querySelector<HTMLElement>(
      '[data-slot="sidebar-trigger"]'
    )
    if (!toggle) throw new Error('Sidebar trigger was not rendered')
    await user.click(toggle)
    expect(shell).toHaveAttribute('data-state', 'collapsed')
    await user.click(toggle)
    expect(shell).toHaveAttribute('data-state', 'expanded')
  })

  it('登录后换用正常控制台外框，保留侧栏与我的提交标签', async () => {
    useAuthStore.setState((state) => ({
      auth: {
        ...state.auth,
        user: { id: 37, username: 'test-user', role: 1 },
        accessToken: 'test-token',
      },
    }))

    renderPage()

    await waitFor(() =>
      expect(document.querySelector('[data-sidebar="sidebar"]')).not.toBeNull()
    )
    expect(screen.getByRole('link', { name: 'Skip to Main' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'My submissions' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Submit application' })).toBeInTheDocument()
    expect(screen.getByText('Site information')).toBeInTheDocument()
    // The authenticated frame keeps the compact page title instead of the public heading.
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    expect(api.post).not.toHaveBeenCalled()
  })
})
