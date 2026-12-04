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
import { hasPermission } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore, type AuthUser } from '@/stores/auth-store'

export type TicketAdminAccess = 'allowed' | 'denied' | 'unavailable' | 'stale'

/**
 * 发起复核时的登录态快照。复核结果只在快照仍然是当前状态时有效：
 * 会话结束、SID 变化或更新的权限快照写入后，旧结果必须被丢弃，
 * 不能更新身份、角色、权限，也不能据此放行、跳 403 或恢复旧列表。
 */
export interface TicketAccessSnapshot {
  userId: number
  sid: string | null
  snapshotVersion: number
}

export interface TicketAccessDecision {
  access: TicketAdminAccess
  /** 结论对应的登录态快照；unavailable 且无登录态时为 null。 */
  snapshot: TicketAccessSnapshot | null
}

/** 整次复核（含 401 认证刷新与重放）共用的截止时间。 */
export const TICKET_ACCESS_DEADLINE_MS = 8_000
/** 同一次导航中路由守卫与页面复用结论的时间窗。 */
export const TICKET_ACCESS_REUSE_MS = 30_000

export function ticketAccessQueryKey(
  admin: boolean,
  userId: number | null | undefined,
  sid: string | null | undefined
) {
  return ['tickets', admin, 'access', userId ?? null, sid ?? null] as const
}

function captureSnapshot(): TicketAccessSnapshot | null {
  const auth = useAuthStore.getState().auth
  if (!auth.user) return null
  return {
    userId: auth.user.id,
    sid: auth.session?.sid ?? null,
    snapshotVersion: auth.snapshotVersion,
  }
}

export function isTicketAccessSnapshotCurrent(
  snapshot: TicketAccessSnapshot | null
): boolean {
  if (!snapshot) return false
  const auth = useAuthStore.getState().auth
  if (!auth.user) return false
  return (
    auth.user.id === snapshot.userId &&
    (auth.session?.sid ?? null) === snapshot.sid &&
    auth.snapshotVersion === snapshot.snapshotVersion
  )
}

function isStoredUser(value: unknown): value is AuthUser {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    Number.isInteger(record.id) &&
    Number(record.id) > 0 &&
    typeof record.role === 'number'
  )
}

/**
 * 管理工单读取权限的最终判定。
 *
 * 登录、令牌轮换和刷新时缓存的权限快照可能落后于服务端策略（部署新资源、
 * 调整管理员权限或多节点策略同步），此时直接按快照拒绝会让首次进入工单页
 * 失败，只有整页刷新重新获取登录包才恢复。缓存拒绝时向 /api/user/self 复核
 * 一次并写回登录态；网络、截止或会话异常返回 unavailable，由调用方展示可重试
 * 状态，不把“尚未确认”当成“无权访问”。
 *
 * 复核带整体截止时间：即使 401 认证刷新或重放阶段一直不返回，也会在截止后
 * 结束等待。截止、调用方取消或会话被替换后到达的结果一律丢弃（stale），
 * 不写回新的登录态。
 */
export async function verifyTicketAdminAccess(
  options: { signal?: AbortSignal; deadlineMs?: number } = {}
): Promise<TicketAccessDecision> {
  const snapshot = captureSnapshot()
  if (!snapshot) return { access: 'unavailable', snapshot: null }

  const current = useAuthStore.getState().auth.user
  if (!current) return { access: 'unavailable', snapshot: null }
  if (current.role < ROLE.ADMIN) return { access: 'denied', snapshot }
  if (hasPermission(current, 'tickets', 'read')) {
    return { access: 'allowed', snapshot }
  }

  const controller = new AbortController()
  const abortFromCaller = () => controller.abort()
  options.signal?.addEventListener('abort', abortFromCaller, { once: true })
  if (options.signal?.aborted) controller.abort()

  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<'deadline'>((resolve) => {
    timer = setTimeout(() => {
      // 终止底层请求；即使认证刷新仍在进行，race 也会在此刻结束整次复核。
      controller.abort()
      resolve('deadline')
    }, options.deadlineMs ?? TICKET_ACCESS_DEADLINE_MS)
  })
  // 复核请求独立于其他组件共享的 /api/user/self 请求，避免被取消或复用旧响应。
  const request = api
    .get<{ success: boolean; data?: unknown }>('/api/user/self', {
      disableDuplicate: true,
      skipErrorHandler: true,
      signal: controller.signal,
    })
    .then(
      (response) => ({ kind: 'response' as const, response }),
      () => ({ kind: 'error' as const })
    )

  let outcome: { kind: 'response'; response: unknown } | { kind: 'error' } | { kind: 'deadline' }
  try {
    outcome = await Promise.race([
      request,
      deadline.then((kind) => ({ kind })),
    ])
  } finally {
    if (timer) clearTimeout(timer)
    options.signal?.removeEventListener('abort', abortFromCaller)
  }

  // 会话或快照已被替换：丢弃迟到结果，不更新登录态，也不据此判定。
  if (!isTicketAccessSnapshotCurrent(snapshot)) {
    return { access: 'stale', snapshot }
  }
  if (outcome.kind !== 'response') return { access: 'unavailable', snapshot }

  const body = (
    outcome.response as { data?: { success?: boolean; data?: unknown } }
  )?.data
  if (body?.success !== true) return { access: 'unavailable', snapshot }
  const fresh = body.data
  if (!isStoredUser(fresh) || fresh.id !== snapshot.userId) {
    return { access: 'unavailable', snapshot }
  }
  // 解析与写入之间再次核对，避免这段时间内切换到新会话。
  if (!isTicketAccessSnapshotCurrent(snapshot)) {
    return { access: 'stale', snapshot }
  }
  useAuthStore.getState().auth.setUser(fresh)
  return {
    access: hasPermission(fresh, 'tickets', 'read') ? 'allowed' : 'denied',
    snapshot: captureSnapshot(),
  }
}
