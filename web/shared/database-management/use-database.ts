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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DatabaseRequestError,
  databaseApi,
  failureMessage,
  type BackupConfig,
  type CleanupPreview,
  type Job,
} from './api'
import { useDatabaseHost, type Tab } from './host'

// 切换页签或刷新时，旧请求不能覆盖新配置或已完成任务的结果。
function useResource<T>(read: (signal: AbortSignal) => Promise<T>, active = true) {
  const [data, setData] = useState<T>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const { t } = useTranslation()
  const load = useCallback(async () => {
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    setLoading(true)
    setError('')
    try {
      const result = await read(request.signal)
      if (!request.signal.aborted) {
        setData(result)
        return result
      }
    } catch (err) {
      if (!request.signal.aborted) setError(failureMessage(err, t('Request failed')))
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }, [read, t])

  useEffect(() => {
    if (active) void load()
    else {
      setLoading(false)
      setData(undefined)
      setError('')
    }
    return () => controller.current?.abort()
  }, [load, active])

  return { data, setData, loading, error, load }
}

type ActiveTask = { job: Job; id: string }

export function useDatabase(tab: Tab) {
  const { t } = useTranslation()
  const { request, success, error: showError } = useDatabaseHost()
  const api = useMemo(() => databaseApi(request), [request])
  const config = useResource(api.config)
  const status = useResource(api.status)
  const stats = useResource(api.stats, tab === 'overview')
  const history = useResource(api.history, tab === 'history' && !!config.data?.has_credentials)
  const [savedPreview, setPreview] = useState<CleanupPreview>()
  const preview = savedPreview?.revision === config.data?.revision ? savedPreview : undefined
  const [task, setTask] = useState<ActiveTask>()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const busy = submitting || !!task || config.loading
  const running = !!status.data?.running
  const pollFrequently = running || !!status.data?.cleanup_status || !!status.data?.compact_status || !!status.data?.restore_status
  const lastSuccess = status.data?.last_success
  const { load: getStatus } = status
  const { load: getConfig } = config
  const { load: getHistory } = history
  const { load: getStats } = stats

  useEffect(() => {
    if (!preview) return
    const timer = window.setTimeout(() => setPreview(undefined), 30 * 60 * 1000)
    return () => window.clearTimeout(timer)
  }, [preview])

  // 定时任务由服务端发起，独立刷新状态，避免在轮询期间重复拉取所有表。
  useEffect(() => {
    if (task || status.loading) return
    const timer = window.setTimeout(getStatus, pollFrequently ? 5000 : 30000)
    return () => window.clearTimeout(timer)
  }, [getStatus, pollFrequently, task, status.loading])

  const previousSuccess = useRef(lastSuccess)
  const previousRestore = useRef(status.data?.restore_status)
  useEffect(() => {
    if (
      previousSuccess.current !== undefined && previousSuccess.current !== lastSuccess &&
      tab === 'history' && config.data?.has_credentials && !task
    ) {
      void getHistory()
    }
    previousSuccess.current = lastSuccess
  }, [lastSuccess, tab, task, getHistory, config.data?.has_credentials])

  useEffect(() => {
    const restoreWasRunning = !!previousRestore.current
    const restoreNowIdle = !status.data?.restore_status
    if (restoreWasRunning && restoreNowIdle && !task) {
      void getHistory()
      void getConfig()
      void getStats()
    }
    previousRestore.current = status.data?.restore_status
  }, [status.data?.restore_status, task, getHistory, getConfig, getStats])

  useEffect(() => {
    if (!task) return
    const controller = new AbortController()
    const signal = controller.signal
    let timer: number
    async function poll(active: ActiveTask) {
      try {
        const result = await api.task(active.id, signal)
        if (signal.aborted) return
        if (result?.status === 'pending' || result?.status === 'running') {
          setError('')
          timer = window.setTimeout(() => void poll(active), 2000)
          return
        }
        if (result?.status === 'succeeded') {
          setError('')
          success(t('Task completed'))
        } else {
          const message = result?.error || t('Task failed')
          setError(message)
          showError(message)
        }
      } catch (err) {
        if (signal.aborted) return
        const code = (err as { response?: { status?: number } }).response?.status
        const message = failureMessage(err, t('Request failed'))
        if (!(err instanceof DatabaseRequestError) && (!code || code >= 500 || code === 429)) {
          setError(t('Retrying task status. {{message}}', { message }))
          timer = window.setTimeout(() => void poll(active), 5000)
          return
        }
        setError(message)
        showError(message)
      }
      setTask(undefined)
      void getStatus()
      if (active.job === 'verify' || active.job === 'backup') void getConfig()
      if (active.job === 'restore') {
        void getConfig()
        void getHistory()
        void getStats()
      }
      if ((active.job === 'cleanup' || active.job === 'compact') && tab === 'overview') void getStats()
    }
    void poll(task)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [api, task, tab, getStatus, getConfig, getHistory, getStats, success, showError, t])

  async function submit(action: () => Promise<void>) {
    if (busy || lock.current) return
    lock.current = true
    setSubmitting(true)
    setError('')
    try {
      await action()
    } catch (err) {
      const message = failureMessage(err, t('Request failed'))
      setError(message)
      showError(message)
    } finally {
      lock.current = false
      setSubmitting(false)
    }
  }

  async function persist(values: BackupConfig, onSaved?: () => void) {
    const result = await api.save(values)
    onSaved?.()
    setPreview(undefined)
    success(t('Settings saved'))
    void getStatus()
    // 后续预览必须使用服务端刚返回的配置版本。
    if (
      result?.revision != null &&
      typeof result.verified === 'boolean' &&
      typeof result.cleanup_enabled === 'boolean' &&
      typeof result.endpoint === 'string'
    ) {
      config.setData(result)
      return result
    }
    config.setData(undefined)
    return getConfig()
  }

  function save(values: BackupConfig, onSaved?: () => void) {
    return submit(async () => {
      if (values.preview_at) setPreview(undefined)
      await persist(values, onSaved)
    })
  }

  function probe(values: BackupConfig) {
    return submit(async () => {
      await api.probe(values)
      success(t('R2 connection succeeded'))
    })
  }

  function previewCleanup(changes?: BackupConfig, onSaved?: () => void) {
    return submit(async () => {
      const saved = changes ? await persist(changes, onSaved) : config.data
      if (!saved) return
      setPreview(undefined)
      const result = await api.preview()
      if (!result?.items || !result.preview_at) throw new Error(t('Request failed'))
      if (result.revision !== saved.revision) {
        await getConfig()
        throw new Error(t('Settings changed. Preview the saved rules again.'))
      }
      setPreview(result)
    })
  }

  function start(job: Job, version?: string) {
    return submit(async () => {
      if (job === 'cleanup') {
        if (!preview || preview.total <= 0) return
        setPreview(undefined)
        // 提交前刷新，服务端还会在取任务时核对本次预览使用的版本。
        const latest = await api.config()
        if (latest.revision !== config.data?.revision) {
          config.setData(latest)
          throw new Error(t('Settings changed. Preview the saved rules again.'))
        }
      }
      const result = await api.start(job, version, job === 'cleanup' ? preview : undefined)
      if (!result?.task_id) throw new Error(t('Request failed'))
      setTask({ job, id: result.task_id })
    })
  }

  function refresh() {
    setError('')
    setPreview(undefined)
    void getConfig()
    void getStatus()
    if (tab === 'overview') void getStats()
    if (tab === 'history' && config.data?.has_credentials) void getHistory()
  }

  return {
    config, status, stats, history, task, busy, running, error, preview,
    clearPreview: () => setPreview(undefined),
    refresh, previewCleanup, save, probe, start,
  }
}

export type DatabaseState = ReturnType<typeof useDatabase>
