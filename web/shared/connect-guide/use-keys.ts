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

import { useGuideHost, type APIKey, type Option } from './host'

function available(token: APIKey) {
  return (
    token.status === 1 &&
    (token.expired_time === -1 ||
      token.expired_time >= Math.floor(Date.now() / 1000)) &&
    (token.unlimited_quota || token.remain_quota > 0)
  )
}

export function keyLabel(token: APIKey) {
  const masked = token.key.replace(/^sk-/, '')
  const suffix = masked.includes('*') ? masked : `****${masked.slice(-4)}`
  return `${token.name} · sk-${suffix}`
}

export function useKeyList() {
  const host = useGuideHost()
  const [keys, setKeys] = useState<APIKey[]>([])
  const [id, setId] = useState<number | null>()
  const [request, setRequest] = useState<{ page: number; created?: number }>({
    page: 1,
  })
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [more, setMore] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    const { page, created } = request
    async function load() {
      try {
        const data = await host.listKeys(page, signal)
        if (signal.aborted) return
        const batch = data.items.filter(available)
        // 并发创建时，目标令牌可能已经不在第一页。始终按 ID 取回该条记录。
        if (created && !data.items.some((item) => item.id === created)) {
          const item = await host.getKey(created)
          if (signal.aborted) return
          if (available(item)) batch.unshift(item)
        }
        setKeys((previous) => {
          if (page === 1) return batch
          const seen = new Set(previous.map((item) => item.id))
          return [...previous, ...batch.filter((item) => !seen.has(item.id))]
        })
        setId((current) => (current === undefined ? batch[0]?.id : current))
        setMore(data.items.length > 0 && page * data.page_size < data.total)
      } catch {
        if (!signal.aborted) setFailed(true)
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [host, request])

  function requestPage(page: number, created?: number) {
    setLoading(true)
    setFailed(false)
    setRequest({ page, created })
  }

  function created(id?: number) {
    setKeys([])
    // 旧版接口缺少创建 ID 时让用户手选，避免误选同名或并发创建的其他令牌。
    setId(id ?? null)
    setMore(false)
    requestPage(1, id)
  }

  return {
    keys,
    selected: keys.find((item) => item.id === id),
    loading,
    failed,
    more,
    select: (id: number) => setId(id),
    created,
    loadMore: () => requestPage(request.page + 1),
    retry: () => requestPage(request.page, request.created),
  }
}

export type KeyList = ReturnType<typeof useKeyList>

export function useSecret(id?: number) {
  const { t } = useTranslation()
  const host = useGuideHost()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const sequence = useRef(0)

  const cancelPending = useCallback(() => {
    sequence.current++
    setBusy(false)
  }, [])

  function lock() {
    cancelPending()
    setValue('')
  }

  async function unlock() {
    if (value) return true
    if (!id || busy) return false
    const ticket = ++sequence.current
    setBusy(true)
    try {
      const key = (await host.readKey(id)).trim()
      if (ticket !== sequence.current) return false
      if (!key || key.includes('*')) throw new Error('Missing key')
      setValue(key.startsWith('sk-') ? key : `sk-${key}`)
      return true
    } catch {
      if (ticket === sequence.current) {
        host.notify(t('Could not unlock this key. Try again.'), true)
      }
      return false
    } finally {
      if (ticket === sequence.current) setBusy(false)
    }
  }

  return { value, busy, lock, unlock, cancelPending }
}

export type Secret = ReturnType<typeof useSecret>

export function useTokenModels(id?: number) {
  const host = useGuideHost()
  const [revision, setRevision] = useState(0)
  // 即使重新打开同一个令牌的导入框，也必须等这一轮查询确认模型权限。
  const request = useMemo(() => ({ id, revision }), [id, revision])
  const [result, setResult] = useState<{
    request: typeof request
    options?: Option[]
  }>()
  useEffect(() => {
    if (!request.id) return
    const controller = new AbortController()
    const { signal } = controller
    host
      .getModels(request.id, signal)
      .then((models) => {
        if (!signal.aborted) {
          const options = models.filter(
            (model) => typeof model.value === 'string' && model.value.trim()
          )
          setResult({ request, options })
        }
      })
      .catch(() => {
        if (!signal.aborted) setResult({ request })
      })
    return () => controller.abort()
  }, [request, host])
  const current = result?.request === request ? result : undefined
  return {
    loading: Boolean(id && !current),
    failed: Boolean(current && !current.options),
    models: current?.options ?? [],
    retry: () => setRevision((previous) => previous + 1),
  }
}
