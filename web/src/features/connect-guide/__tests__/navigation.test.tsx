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
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'

import { NavGroup } from '@/components/layout/components/nav-group'
import { SidebarProvider } from '@/components/ui/sidebar'
import { useSidebarData } from '@/hooks/use-sidebar-data'

function ChatNavigation() {
  const { navGroups } = useSidebarData()
  const chat = navGroups.find((group) => group.id === 'chat')
  if (!chat) return null
  return (
    <SidebarProvider>
      <NavGroup
        {...chat}
        items={chat.items.filter((item) => item.type !== 'chat-presets')}
      />
    </SidebarProvider>
  )
}

test('从带工具参数的客户端地址进入时自动展开并高亮，长名称允许换行', async () => {
  const user = userEvent.setup()
  const client = new QueryClient()
  client.setQueryData(['status'], {})
  const root = createRootRoute()
  const guide = createRoute({
    getParentRoute: () => root,
    path: '/connect/$guide',
    component: ChatNavigation,
  })
  const router = createRouter({
    routeTree: root.addChildren([guide]),
    history: createMemoryHistory({
      initialEntries: ['/connect/claude-code?tool=magpie'],
    }),
  })
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const toggle = await screen.findByRole('button', { name: 'Connection guide' })
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const selected = screen.getByRole('link', { name: 'Claude Code/Desktop' })
  expect(selected).toHaveAttribute('data-active')
  expect(selected).toHaveClass('h-auto')
  expect(screen.getByText('Claude Code/Desktop')).toHaveClass(
    'whitespace-normal!'
  )
  expect(
    screen.getByRole('link', { name: 'DeepSeek Harness' })
  ).toHaveAttribute('href', '/connect/deepseek-harness')
  await user.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await user.click(toggle)
  expect(
    screen.getByRole('link', { name: 'Claude Code/Desktop' })
  ).toBeVisible()
  view.unmount()
  client.clear()
})
