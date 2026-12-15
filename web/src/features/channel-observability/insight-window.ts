/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useCallback, useEffect, useRef, useState } from 'react'

import type { AnalyticsFilters } from './types'

export type InsightWindow = { start: number; end: number } | null
export type ResolvedInsightWindow = NonNullable<InsightWindow>

export function analyticsGenerationKey(
  filters: AnalyticsFilters,
  refreshKey: number
) {
  return JSON.stringify({ filters, refreshKey })
}

export function useDebouncedValue(value: string, delay = 260) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [delay, value])
  return debounced
}

/**
 * 新增报错统计接口在默认 24 小时窗口下省略时间参数，由后端选择已闭合的时间桶。
 * 一旦拿到实际边界，后续分页、矩阵和下钻都复用同一对边界，刷新或改时间才重新取。
 *
 * 窗口按筛选/刷新代次保存：代次一变，返回值立即变回 null，不依赖事后 effect 清理，
 * 因此旧代次的窗口不会进入新代次的请求参数。提交时校验代次，只接收当前查询的真实返回，
 * placeholder 或迟到的旧响应无法锁定窗口。
 */
export function useInsightWindow(generationKey: string) {
  const [state, setState] = useState<{
    key: string
    window: ResolvedInsightWindow
  } | null>(null)
  const latestKey = useRef(generationKey)
  useEffect(() => {
    latestKey.current = generationKey
  }, [generationKey])

  const insightWindow =
    state && state.key === generationKey ? state.window : null
  const commit = useCallback((key: string, next: ResolvedInsightWindow) => {
    if (key !== latestKey.current) return
    setState((previous) =>
      previous?.key === key ? previous : { key, window: next }
    )
  }, [])
  return [insightWindow, commit] as const
}

/**
 * 默认 24 小时窗口要先拿到后端返回的真实边界，矩阵、趋势、明细和分页才能复用。
 * 显式时间已有请求边界；需要精确对齐的报错矩阵仍等待服务端返回实际边界。
 */
export function hasResolvedWindow(
  filters: AnalyticsFilters,
  insightWindow: InsightWindow
) {
  return filters.range !== '24h' || insightWindow !== null
}

export function windowExtra(insightWindow: InsightWindow) {
  return insightWindow
    ? {
        start_timestamp: insightWindow.start,
        end_timestamp: insightWindow.end,
      }
    : {}
}

export function omitWindowFor(
  filters: AnalyticsFilters,
  insightWindow: InsightWindow
) {
  return !insightWindow && filters.range === '24h'
}

export function defaultFilters(): AnalyticsFilters {
  const now = Math.floor(Date.now() / 1000)
  return {
    range: '24h',
    customStart: now - 3600,
    customEnd: now,
    granularity: 'auto',
    channelId: '',
    channelType: '',
    group: '',
    requestedModel: '',
    requestedModelHash: '',
    upstreamModel: '',
    upstreamModelHash: '',
    outcome: '',
    statusCode: '',
    stream: '',
    trafficSource: 'relay',
    dataOrigin: 'live',
  }
}
