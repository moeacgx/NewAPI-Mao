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
import { createFileRoute, redirect } from '@tanstack/react-router'

import {
  isTicketAccessSnapshotCurrent,
  ticketAccessQueryKey,
  TICKET_ACCESS_REUSE_MS,
  verifyTicketAdminAccess,
  type TicketAccessDecision,
} from '@/features/tickets/access'
import { Tickets } from '@/features/tickets'
import { ticketManagementSearchSchema } from '@/features/tickets/schema'
import { hasPermission } from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/ticket-management/')({
  validateSearch: ticketManagementSearchSchema,
  beforeLoad: async ({ context }) => {
    const auth = useAuthStore.getState().auth
    const user = auth.user
    if (!user || user.role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }
    if (hasPermission(user, 'tickets', 'read')) return
    // 登录缓存的权限快照可能落后于服务端策略。复核后确认拒绝才跳转；
    // 复核暂时不可用（含整次复核超时）时交给页面展示可重试状态。
    // 复核结论与页面共用同一个 QueryClient 缓存键，一次导航只复核一次。
    const queryKey = ticketAccessQueryKey(true, user.id, auth.session?.sid)
    const runVerification = (staleTime: number) =>
      context.queryClient.fetchQuery<TicketAccessDecision>({
        queryKey,
        queryFn: ({ signal }) => verifyTicketAdminAccess({ signal }),
        retry: false,
        staleTime,
      })
    let decision = await runVerification(TICKET_ACCESS_REUSE_MS)
    if (!isTicketAccessSnapshotCurrent(decision.snapshot)) {
      // 进入守卫后会话或权限快照已被替换：旧结论作废，按当前快照重新核对一次。
      decision = await runVerification(0)
    }
    if (decision.access === 'denied') {
      throw redirect({ to: '/403' })
    }
  },
  component: TicketManagement,
})

function TicketManagement() {
  const { status } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <Tickets
      admin
      status={status}
      onStatusChange={(nextStatus) => {
        void navigate({ search: { status: nextStatus }, replace: true })
      }}
    />
  )
}
