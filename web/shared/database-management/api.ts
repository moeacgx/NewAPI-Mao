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
import type { SystemTask } from '../../src/features/system-settings/types'

export type DatabaseConfig = {
  endpoint: string
  bucket: string
  prefix: string
  has_credentials: boolean
  enabled: boolean
  interval_minutes: number
  usage_hours: number
  daily_hour: number
  retention_days: number
  verified: boolean
  cleanup_enabled: boolean
  log_days: number
  task_days: number
  summary_days: number
  ip_days: number
  revision: string | number
}

export type BackupConfig = DatabaseConfig & {
  access_key?: string
  secret_key?: string
  preview_at?: number
}

export type DatabaseStatus = {
  last_success: number
  last_attempt: number
  last_cleanup: number
  last_deleted: number
  last_compact?: number
  last_compacted?: number
  cleanup_status?: '' | 'waiting' | 'pending' | 'running'
  compact_status?: '' | 'pending' | 'running'
  compact_supported?: boolean
  next_cleanup_at?: number
  error: string
  running: boolean
  failures: number
  verified_version: string
  cleanup_error: string
  compact_error?: string
  restore_status?: '' | 'pending' | 'running'
  restore_task_id?: string
  restore_supported?: boolean
}

export type DatabaseStats = {
  total_bytes: number
  tables: {
    database: string
    name: string
    bytes: number
    index_bytes: number
    rows: number
  }[]
}

export type BackupVersion = {
  version: string
  created_at: number
  usage_at: number
  daily_at: number
  log_at: number
  uploaded_bytes: number
  duration_ms: number
  rows: number
}

export type CleanupPreview = {
  revision: DatabaseConfig['revision']
  preview_at: number
  total: number
  items: { name: string; days: number; rows: number; oldest_at: number }[]
}

export type Job = 'backup' | 'verify' | 'cleanup' | 'compact' | 'restore'
export class DatabaseRequestError extends Error {}

export type Request = (options: {
  method: 'GET' | 'POST' | 'PUT'
  url: string
  data?: object
  signal?: AbortSignal
  skipBusinessError: true
  skipErrorHandler: true
}) => Promise<{ data: { success: boolean; message: string; data: unknown } }>

export function failureMessage(error: unknown, fallback: string) {
  const http = error as { response?: { data?: { message?: string } } }
  const message = http?.response?.data?.message
  if (typeof message === 'string' && message) return message
  return error instanceof Error && error.message ? error.message : fallback
}

// 通过配置快照更新自动开关和清理规则时，只能携带非敏感字段。
function publicConfig(data: BackupConfig): DatabaseConfig {
  const config = { ...data }
  delete config.access_key
  delete config.secret_key
  return config
}

export function databaseApi(request: Request) {
  async function call<T>(
    path: string,
    method: 'GET' | 'POST' | 'PUT',
    data?: object,
    signal?: AbortSignal
  ): Promise<T> {
    const response = await request({
      method,
      url: '/api/' + path,
      data,
      signal,
      skipBusinessError: true,
      skipErrorHandler: true,
    })
    if (!response.data.success) {
      throw new DatabaseRequestError(response.data.message)
    }
    return response.data.data as T
  }

  return {
    config: async (signal?: AbortSignal) => {
      const data = await call<DatabaseConfig>('database/config', 'GET', undefined, signal)
      if (data?.revision == null) throw new DatabaseRequestError()
      return publicConfig(data)
    },
    status: (signal: AbortSignal) => call<DatabaseStatus>('database/status', 'GET', undefined, signal),
    stats: (signal: AbortSignal) => call<DatabaseStats>('database/stats', 'GET', undefined, signal),
    history: async (signal: AbortSignal) => {
      const result = await call<BackupVersion[] | null>('database/history', 'GET', undefined, signal)
      return result ?? []
    },
    save: async (config: BackupConfig) => {
      const data = await call<DatabaseConfig | null>('database/config', 'PUT', config)
      return data ? publicConfig(data) : null
    },
    probe: (config: BackupConfig) => call<void>('database/probe', 'POST', config),
    preview: () => call<CleanupPreview>('database/preview', 'POST', {}),
    start: (job: Job, version?: string, preview?: CleanupPreview) =>
      call<{ task_id: string }>('database/' + job, 'POST', {
        version,
        revision: preview?.revision,
        preview_at: preview?.preview_at,
      }),
    task: (id: string, signal: AbortSignal) =>
      call<Pick<SystemTask, 'status' | 'error' | 'task_id'>>(
        'system-task/' + encodeURIComponent(id), 'GET', undefined, signal
      ),
  }
}
