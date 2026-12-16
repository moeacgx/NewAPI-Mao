/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import { TokenCount } from '../../../shared/channel-impact'
import {
  createAnalyticsParams,
  getModelPerformance,
  getPerformanceTrend,
  getRangeTimestamps,
} from './api'
import { HealthBadge, SearchField, Segmented } from './insight-controls'
import { useDebouncedValue } from './insight-window'
import {
  describeHealth,
  formatRatio,
  formatTps,
  healthMeta,
  healthReasonText,
  healthRank,
  trendKey,
  worstHealth,
} from './insights'
import {
  PageControls,
  QualityNotice,
  ViewEmpty,
  ViewError,
  ViewSkeleton,
} from './shared'
import type {
  AnalyticsFilters,
  ChannelDrill,
  ModelPerformanceChannel,
  ModelPerformanceItem,
  ModelPerformanceResponse,
  PerformanceTrendPoint,
} from './types'
import { formatDateTime, formatDuration, formatInteger } from './utils'

const MODEL_PAGE_SIZE = 12

type SortMode = 'health' | 'speed' | 'volume'
export type HealthFilter =
  | ''
  | 'attention'
  | 'abnormal'
  | 'normal'
  | 'insufficient_data'

function channelTps(channel: ModelPerformanceChannel) {
  return channel.stream ? channel.stream_tps : null
}

function addParams(
  filters: AnalyticsFilters,
  extra: Record<string, string | number | undefined>,
  dimension: 'requested' | 'upstream'
) {
  const params = createAnalyticsParams(filters, extra, {
    includeOutcome: false,
    includeStatus: false,
  })
  params.set('model_dimension', dimension)
  return params
}

export function ModelsView({
  filters,
  refreshKey,
  groupName,
  healthFilter,
  onHealthFilterChange,
  onReset,
  onDrillChannel,
}: {
  filters: AnalyticsFilters
  refreshKey: number
  groupName: string
  healthFilter: HealthFilter
  onHealthFilterChange: (value: HealthFilter) => void
  onReset: () => void
  onDrillChannel: ChannelDrill
}) {
  const { t } = useTranslation()
  const [sort, setSort] = useState<SortMode>('health')
  const [dimension, setDimension] = useState<'requested' | 'upstream'>(
    'requested'
  )
  const [columns, setColumns] = useState<2 | 3>(2)
  const [search, setSearch] = useState('')
  const query = useDebouncedValue(search.trim())
  // 页码属于完整列表身份；筛选/刷新/维度/排序/健康/搜索变化时，渲染期即回到第 1 页。
  const listScope = JSON.stringify({
    filters,
    refreshKey,
    sort,
    dimension,
    healthFilter,
    query,
  })
  const listScopeRef = useRef(listScope)
  const listScopeEpochRef = useRef(0)
  if (listScopeRef.current !== listScope) {
    listScopeRef.current = listScope
    listScopeEpochRef.current += 1
  }
  const pageScope = `${listScope}|${listScopeEpochRef.current}`
  const [pageState, setPageState] = useState({ page: 1, identity: pageScope })
  const page = pageState.identity === pageScope ? pageState.page : 1
  const setPage = useCallback(
    (next: number) => setPageState({ page: next, identity: pageScope }),
    [pageScope]
  )
  const [channelPages, setChannelPages] = useState<Record<string, number>>({})
  const [channelExtra, setChannelExtra] = useState<
    Record<string, ModelPerformanceChannel[]>
  >({})
  const [channelLoading, setChannelLoading] = useState<Record<string, boolean>>(
    {}
  )
  const [channelError, setChannelError] = useState('')
  const [detail, setDetail] = useState<{
    model: ModelPerformanceItem
    channel: ModelPerformanceChannel
    identity: number
    dimension: 'requested' | 'upstream'
  } | null>(null)

  const windowFilters = useMemo<AnalyticsFilters>(() => {
    const [customStart, customEnd] = getRangeTimestamps(filters)
    return { ...filters, range: 'custom', customStart, customEnd }
  }, [filters])
  const listParams = useMemo(() => {
    let sortBy = 'output_tokens'
    if (sort === 'health') sortBy = 'health_level'
    else if (sort === 'speed') sortBy = 'stream_tps'
    return addParams(
      windowFilters,
      {
        page,
        page_size: MODEL_PAGE_SIZE,
        channel_page: 1,
        channel_page_size: 30,
        sort_by: sortBy,
        sort_order: 'desc',
        health_level: healthFilter || undefined,
        q: query || undefined,
      },
      dimension
    ).toString()
  }, [dimension, windowFilters, healthFilter, page, query, sort])

  // 刷新、筛选、排序/维度/健康/搜索与分页共同构成唯一请求代次；A→B→A 或只刷新时，
  // 旧追加与旧详情都不能写回。参数相同不代表同一代次。
  const requestScope = JSON.stringify({ listParams, refreshKey })
  const listEpochRef = useRef(0)
  const latestScopeRef = useRef(requestScope)
  if (latestScopeRef.current !== requestScope) {
    latestScopeRef.current = requestScope
    listEpochRef.current += 1
  }
  const extraControllersRef = useRef(new Map<string, AbortController>())
  useEffect(
    () => () => {
      extraControllersRef.current.forEach((controller) => controller.abort())
      extraControllersRef.current.clear()
    },
    [requestScope]
  )

  const listQuery = useQuery({
    queryKey: [
      'channel-observability',
      'model-performance',
      listParams,
      refreshKey,
    ],
    queryFn: ({ signal }) =>
      getModelPerformance(new URLSearchParams(listParams), signal),
    placeholderData: (previous) => previous,
  })

  const modelsReady = !listQuery.isPlaceholderData && Boolean(listQuery.data)
  const models = listQuery.data?.items ?? []

  if (listQuery.isLoading && !listQuery.data) return <ViewSkeleton />
  if (listQuery.error) {
    return (
      <ViewError
        error={listQuery.error}
        retry={() => void listQuery.refetch()}
        t={t}
      />
    )
  }
  if (!models.length) {
    return <ViewEmpty reset={onReset} t={t} meta={listQuery.data?.meta} />
  }

  const totalChannels = models.reduce(
    (sum, item) => sum + (item.channel_total || 0),
    0
  )
  const issueCombos = models.reduce(
    (sum, item) =>
      sum +
      (item.channels ?? []).filter(
        (channel) => healthRank(channel.health_level) <= 1
      ).length,
    0
  )

  // 分组是模型卡的稳定身份：同一 model_hash 在不同分组下是不同实体，不能共用缓存。
  const groupOf = (model: ModelPerformanceItem) => model.group || ''
  const hashOf = (model: ModelPerformanceItem) =>
    model.model_hash || model.model || ''
  const channelScope = JSON.stringify({
    filters,
    refreshKey,
    sort,
    dimension,
    healthFilter,
    query,
  })
  const channelKeyOf = (model: ModelPerformanceItem) =>
    `${channelScope}|${dimension}|${groupOf(model)}|${hashOf(model)}`

  const loadMoreChannels = async (model: ModelPerformanceItem) => {
    if (!modelsReady) return
    const key = channelKeyOf(model)
    if (channelLoading[key]) return
    if (!model.group || !model.model_hash) {
      setChannelError(t('Unknown identity'))
      return
    }
    const epoch = listEpochRef.current
    const startedParams = listParams
    const nextPage = (channelPages[key] ?? 1) + 1
    const controller = new AbortController()
    extraControllersRef.current.set(key, controller)
    setChannelLoading((current) => ({ ...current, [key]: true }))
    setChannelError('')
    // 所有完成路径都必须结束这张卡的在途状态；旧代次或较新请求不得被清除。
    const finishLoading = () => {
      const currentController = extraControllersRef.current.get(key)
      if (currentController && currentController !== controller) return
      setChannelLoading((current) => {
        if (!current[key]) return current
        const next = { ...current }
        delete next[key]
        return next
      })
    }
    try {
      // 直接复用主查询的实际参数（排序、健康、搜索、分组与时间），只改分页和模型身份。
      const params = new URLSearchParams(startedParams)
      if (listQuery.data?.start_timestamp && listQuery.data.end_timestamp) {
        params.set('start_timestamp', String(listQuery.data.start_timestamp))
        params.set('end_timestamp', String(listQuery.data.end_timestamp))
      }
      params.set('page', '1')
      params.set('page_size', '1')
      params.set('channel_page', String(nextPage))
      params.set('channel_page_size', '30')
      params.set('model_dimension', dimension)
      params.set('groups', model.group)
      if (dimension === 'requested') {
        params.set('requested_model_hashes', model.model_hash || hashOf(model))
      } else {
        params.set('upstream_model_hashes', model.model_hash || hashOf(model))
      }
      const result = await getModelPerformance(params, controller.signal)
      if (controller.signal.aborted || listEpochRef.current !== epoch) {
        return
      }
      // 全部分组下同一 model_hash 可能返回多条分组实体，必须按分组+模型匹配。
      const matched = (result.items ?? []).find(
        (item) =>
          groupOf(item) === groupOf(model) && hashOf(item) === hashOf(model)
      )
      if (!matched) return
      const incoming = matched.channels ?? []
      setChannelPages((current) => ({ ...current, [key]: nextPage }))
      setChannelExtra((current) => {
        const existing = current[key] ?? []
        const seen = new Set(
          existing.map((channel) => `${channel.channel_id}-${channel.stream}`)
        )
        const appended = incoming.filter(
          (channel) => !seen.has(`${channel.channel_id}-${channel.stream}`)
        )
        return { ...current, [key]: [...existing, ...appended] }
      })
    } catch (error) {
      if (!controller.signal.aborted && listEpochRef.current === epoch) {
        setChannelError(
          error instanceof Error ? error.message : t('Request failed')
        )
      }
    } finally {
      finishLoading()
      if (extraControllersRef.current.get(key) === controller) {
        extraControllersRef.current.delete(key)
      }
    }
  }

  const mergedChannels = (model: ModelPerformanceItem) => {
    const extra = channelExtra[channelKeyOf(model)] ?? []
    const seen = new Set<string>()
    return [...(model.channels ?? []), ...extra].filter((channel) => {
      const key = `${channel.channel_id}-${channel.stream}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  const sortChannels = (items: ModelPerformanceChannel[]) => {
    const rows = [...items]
    if (sort === 'speed') {
      return rows.sort((a, b) => (channelTps(b) ?? -1) - (channelTps(a) ?? -1))
    }
    if (sort === 'health') {
      return rows.sort(
        (a, b) => healthRank(a.health_level) - healthRank(b.health_level)
      )
    }
    if (sort === 'volume') {
      return rows.sort(
        (a, b) => (b.output_tokens ?? 0) - (a.output_tokens ?? 0)
      )
    }
    return rows.sort((a, b) => a.channel_name.localeCompare(b.channel_name))
  }

  return (
    <div className='flex min-w-0 flex-col gap-3 sm:gap-4'>
      <QualityNotice meta={listQuery.data?.meta} />
      <Card size='sm' className='shadow-none'>
        <CardHeader className='bg-muted/20 gap-3 border-b'>
          <div className='flex min-w-0 flex-col gap-1'>
            <CardTitle>{t('Models and channel performance')}</CardTitle>
            <CardDescription>
              {t(
                'Multiple models of the same group stay side by side; every channel inside a model is compared on its own scale.'
              )}
            </CardDescription>
          </div>
          <div className='cq-toolbar'>
            <SearchField
              value={search}
              onChange={(value) => {
                setSearch(value)
                setPage(1)
              }}
              placeholder={t('Search model or channel')}
            />
            <label className='cq-inline-label'>
              {t('Sort channels')}
              <Select
                items={[
                  { value: 'health', label: t('Abnormal first') },
                  { value: 'speed', label: t('Fastest first') },
                  { value: 'volume', label: t('Most output') },
                ]}
                value={sort}
                onValueChange={(value) => {
                  if (value) setSort(value as SortMode)
                  setPage(1)
                }}
              >
                <SelectTrigger className='h-9 min-w-36'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value='health'>
                      {t('Abnormal first')}
                    </SelectItem>
                    <SelectItem value='speed'>{t('Fastest first')}</SelectItem>
                    <SelectItem value='volume'>{t('Most output')}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </label>
            <label className='cq-inline-label'>
              {t('Model dimension')}
              <Select
                items={[
                  { value: 'requested', label: t('Requested model') },
                  { value: 'upstream', label: t('Upstream model') },
                ]}
                value={dimension}
                onValueChange={(value) => {
                  if (value) setDimension(value as 'requested' | 'upstream')
                  setPage(1)
                }}
              >
                <SelectTrigger className='h-9 min-w-32'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value='requested'>
                      {t('Requested model')}
                    </SelectItem>
                    <SelectItem value='upstream'>
                      {t('Upstream model')}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </label>
            <Segmented<HealthFilter>
              value={healthFilter}
              label={t('Health filter')}
              onChange={(value) => {
                onHealthFilterChange(value)
                setPage(1)
              }}
              options={[
                { value: '', label: t('All health states') },
                { value: 'attention', label: t('Needs attention') },
                { value: 'abnormal', label: t('Abnormal') },
                { value: 'normal', label: t('Healthy') },
                { value: 'insufficient_data', label: t('Insufficient data') },
              ]}
            />
            <Segmented<2 | 3>
              value={columns}
              label={t('Card columns')}
              onChange={setColumns}
              options={[
                { value: 2, label: t('Two columns') },
                { value: 3, label: t('Three columns') },
              ]}
            />
          </div>
        </CardHeader>
        <CardContent className='cq-context pt-3'>
          <div>
            <strong>{groupName || t('All groups')}</strong>
            <p className='text-muted-foreground text-xs'>
              {t(
                'One card per model. Channel health is judged per model and stream; the bars are comparable only inside the same model.'
              )}
            </p>
          </div>
          <div className='cq-context-counts'>
            <span>
              <strong>{formatInteger(listQuery.data?.total ?? 0)}</strong>{' '}
              {t('models')}
            </span>
            <span>
              <strong>{formatInteger(totalChannels)}</strong>{' '}
              {t('Channel rows on this page')}
            </span>
            <span>
              <strong>{formatInteger(issueCombos)}</strong>{' '}
              {t('Needs attention in initial rows')}
            </span>
          </div>
        </CardContent>
      </Card>

      <p className='text-muted-foreground text-xs'>
        {t(
          'Output speed is summed output tokens divided by summed generation time for paired samples; first-token wait is excluded. Rows that do not meet the sample threshold stay visible but are not ranked.'
        )}
      </p>

      <div className={`cq-cards ${columns === 3 ? 'cq-cards-three' : ''}`}>
        {models.map((model) => {
          const channels = sortChannels(mergedChannels(model))
          const allChannels = channels
          const maxSpeed = Math.max(
            1,
            ...allChannels.map((channel) => channelTps(channel) ?? 0)
          )
          const outputTotal = allChannels.reduce(
            (sum, channel) => sum + (channel.output_tokens || 0),
            0
          )
          const level = worstHealth(allChannels.map((c) => c.health_level))
          const meta = healthMeta(level)
          return (
            <article
              key={`${groupOf(model)}|${hashOf(model)}`}
              className='cq-card'
              aria-label={t('{{model}} channel performance', {
                model: model.model_name || model.model,
              })}
            >
              <div className='cq-card-head'>
                <div className='min-w-0'>
                  <h3 title={model.model_name || model.model}>
                    {model.model_name || model.model}
                  </h3>
                  <p className='text-muted-foreground text-xs'>
                    {model.group_name || model.group || t('All groups')} ·{' '}
                    {t('{{count}} channels', {
                      count: model.channel_total ?? allChannels.length,
                    })}
                  </p>
                </div>
                <span className={`cq-health cq-health-${meta.tone}`}>
                  <span className='cq-dot' aria-hidden='true' />
                  {allChannels.length
                    ? t('{{count}} need attention', {
                        count: allChannels.filter(
                          (channel) => healthRank(channel.health_level) <= 1
                        ).length,
                      })
                    : t(meta.label)}
                </span>
              </div>
              <div className='cq-card-total'>
                <span>
                  {t('Showing {{shown}} of {{total}} channels', {
                    shown: channels.length,
                    total: model.channel_total || 0,
                  })}
                </span>
                <span>
                  {t('Output total')}{' '}
                  <b>
                    <TokenCount value={outputTotal} />
                  </b>{' '}
                  {t('tokens')}
                </span>
                <span>
                  {t('Paired speed samples')}{' '}
                  <b>
                    {formatInteger(
                      allChannels.reduce(
                        (sum, channel) =>
                          sum + (channel.generation_sample_count || 0),
                        0
                      )
                    )}
                  </b>
                </span>
              </div>

              {channels.map((channel) => {
                const tps = channelTps(channel)
                const eligible = channel.speed_rank_eligible !== false
                const reason = describeHealth(
                  channel.health_level,
                  channel.health_reasons,
                  t
                )
                return (
                  <section
                    key={`${channel.channel_id}-${channel.stream}`}
                    className='cq-channel'
                  >
                    <div className='cq-channel-head'>
                      <div className='flex min-w-0 flex-wrap items-center gap-2'>
                        <strong className='truncate'>
                          {channel.channel_name || `#${channel.channel_id}`}
                        </strong>
                        <Badge variant='outline' className='text-xs'>
                          {channel.stream ? t('Streaming') : t('Non-streaming')}
                        </Badge>
                        <span
                          className={`cq-state cq-${healthMeta(channel.health_level).tone}`}
                        >
                          {t(healthMeta(channel.health_level).label)}
                        </span>
                      </div>
                      {channel.stream && (
                        <span className='cq-rate'>
                          {formatTps(tps)}{' '}
                          <small>
                            {tps === null ? t('no reliable sample') : t('t/s')}
                          </small>
                        </span>
                      )}
                    </div>
                    {channel.stream && (
                      <>
                        <div
                          className='cq-track'
                          aria-label={t(
                            'Output speed {{value}} tokens per second',
                            {
                              value: formatTps(tps),
                            }
                          )}
                        >
                          <div
                            className='cq-bar'
                            style={{
                              width: `${eligible && tps ? Math.max(2, (tps / maxSpeed) * 100) : 0}%`,
                            }}
                          />
                        </div>
                        {!eligible && (
                          <p className='cq-note'>
                            {t(
                              'This row has too few paired samples or incomplete timing, so it is excluded from the formal speed ranking.'
                            )}
                          </p>
                        )}
                      </>
                    )}
                    <div className='cq-stats'>
                      <div>
                        <span>{t('Success rate')}</span>
                        <b>{formatRatio(channel.attempt_success_rate)}</b>
                      </div>
                      {channel.stream && (
                        <div>
                          <span>{t('First-token wait')}</span>
                          <b>{formatDuration(channel.avg_ttft_ms)}</b>
                        </div>
                      )}
                      <div>
                        <span>{t('Output')}</span>
                        <b>
                          <TokenCount value={channel.output_tokens} />
                        </b>
                      </div>
                    </div>
                    <div className='cq-reason'>
                      <span
                        className={`cq-${healthMeta(channel.health_level).tone}`}
                      >
                        {reason}
                      </span>
                      <Button
                        variant='link'
                        size='sm'
                        disabled={!modelsReady}
                        onClick={() => {
                          if (!modelsReady) return
                          setDetail({
                            model,
                            channel,
                            identity: listEpochRef.current,
                            dimension,
                          })
                        }}
                      >
                        {t('Details')}
                      </Button>
                    </div>
                  </section>
                )
              })}

              {channels.length < (model.channel_total ?? channels.length) && (
                <div className='cq-card-foot cq-card-foot-action'>
                  <span>
                    {t('Showing {{shown}} of {{total}} channels', {
                      shown: channels.length,
                      total: model.channel_total,
                    })}
                  </span>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={
                      !modelsReady ||
                      Boolean(channelLoading[channelKeyOf(model)])
                    }
                    onClick={() => {
                      if (!modelsReady) return
                      void loadMoreChannels(model)
                    }}
                  >
                    {t('Load more channels')}
                  </Button>
                </div>
              )}
              {channels.length >= (model.channel_total ?? channels.length) && (
                <div className='cq-card-foot'>
                  {t(
                    'Speed excludes first-token wait. Health uses the last 30 minutes against the previous 24 hours.'
                  )}
                </div>
              )}
            </article>
          )
        })}
      </div>

      {channelError ? (
        <p className='text-destructive text-xs'>{channelError}</p>
      ) : null}

      <PageControls
        page={page}
        total={listQuery.data?.total ?? models.length}
        pageSize={MODEL_PAGE_SIZE}
        onPage={(next) => {
          if (modelsReady) setPage(next)
        }}
        disabled={!modelsReady}
        t={t}
      />

      {detail && detail.identity === listEpochRef.current && modelsReady && (
        <ModelChannelDetail
          key={JSON.stringify([
            detail.model.group,
            detail.model.model_hash,
            detail.channel.channel_id,
            detail.channel.stream,
          ])}
          model={detail.model}
          channel={detail.channel}
          filters={{
            ...windowFilters,
            range: 'custom',
            customStart:
              listQuery.data?.start_timestamp || windowFilters.customStart,
            customEnd: listQuery.data?.end_timestamp || windowFilters.customEnd,
          }}
          dimension={detail.dimension}
          healthWindow={listQuery.data?.health_window}
          refreshKey={refreshKey}
          onClose={() => setDetail(null)}
          onDrillChannel={onDrillChannel}
        />
      )}
    </div>
  )
}

function ModelChannelDetail({
  model,
  channel,
  filters,
  dimension,
  healthWindow,
  refreshKey,
  onClose,
  onDrillChannel,
}: {
  model: ModelPerformanceItem
  channel: ModelPerformanceChannel
  filters: AnalyticsFilters
  dimension: 'requested' | 'upstream'
  healthWindow?: ModelPerformanceResponse['health_window']
  refreshKey: number
  onClose: () => void
  onDrillChannel: ChannelDrill
}) {
  const { t } = useTranslation()
  const trendBaseParams = useMemo(() => {
    const params = addParams(
      filters,
      {
        requested_model_hashes:
          dimension === 'requested' ? model.model_hash : undefined,
        upstream_model_hashes:
          dimension === 'upstream' ? model.model_hash : undefined,
        groups: model.group || undefined,
        channel_ids: channel.channel_id,
        stream: String(channel.stream),
      },
      dimension
    )
    return params.toString()
  }, [
    channel.channel_id,
    channel.stream,
    dimension,
    filters,
    model.group,
    model.model_hash,
  ])
  const [trendPoints, setTrendPoints] = useState<PerformanceTrendPoint[]>([])
  const [trendTotal, setTrendTotal] = useState(0)
  const [trendPage, setTrendPage] = useState(1)
  const [trendLoading, setTrendLoading] = useState(true)
  const [trendError, setTrendError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setTrendPoints([])
    setTrendTotal(0)
    setTrendPage(1)
    setTrendError('')
    setTrendLoading(true)
    if (!model.group || !model.model_hash || !channel.channel_id) {
      setTrendError(t('Unknown identity'))
      setTrendLoading(false)
      return
    }
    const params = new URLSearchParams(trendBaseParams)
    params.set('page', '1')
    params.set('page_size', '100')
    void getPerformanceTrend(params, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        const points = (data.points ?? []).filter(
          (point) =>
            point.channel_id === channel.channel_id &&
            Boolean(point.stream) === Boolean(channel.stream)
        )
        setTrendPoints(points)
        setTrendTotal(data.total ?? points.length)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setTrendError(
          error instanceof Error ? error.message : t('Request failed')
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) setTrendLoading(false)
      })
    return () => controller.abort()
  }, [
    channel.channel_id,
    channel.stream,
    model.group,
    model.model_hash,
    refreshKey,
    t,
    trendBaseParams,
  ])

  const loadMoreTrend = async () => {
    const nextPage = trendPage + 1
    const params = new URLSearchParams(trendBaseParams)
    params.set('page', String(nextPage))
    params.set('page_size', '100')
    setTrendLoading(true)
    try {
      const data = await getPerformanceTrend(params)
      const incoming = (data.points ?? []).filter(
        (point) =>
          point.channel_id === channel.channel_id &&
          Boolean(point.stream) === Boolean(channel.stream)
      )
      setTrendPoints((current) => {
        const seen = new Set(current.map((point) => trendKey(point)))
        return [
          ...current,
          ...incoming.filter((point) => !seen.has(trendKey(point))),
        ]
      })
      setTrendPage(nextPage)
      setTrendTotal(data.total ?? trendTotal)
    } catch (error) {
      setTrendError(
        error instanceof Error ? error.message : t('Request failed')
      )
    } finally {
      setTrendLoading(false)
    }
  }

  const series = trendPoints.map((point) => ({
    time: formatDateTime(point.bucket_ts),
    tps: channel.stream ? point.stream_tps : null,
  }))
  const chartConfig = {
    tps: { label: t('Output tokens per second'), color: 'var(--chart-1)' },
  } satisfies ChartConfig
  const baseline = channel.health_reasons?.find(
    (reason) => reason.code === 'stream_speed_decline'
  )?.baseline_value

  return (
    <Card size='sm' className='cq-detail shadow-none'>
      <CardHeader className='gap-2 border-b'>
        <div className='flex flex-wrap items-start justify-between gap-2'>
          <div className='min-w-0'>
            <CardTitle>
              {model.model_name || model.model} /{' '}
              {channel.channel_name || `#${channel.channel_id}`}
            </CardTitle>
            <CardDescription>
              {channel.stream ? t('Streaming') : t('Non-streaming')} ·{' '}
              {describeHealth(channel.health_level, channel.health_reasons, t)}
            </CardDescription>
          </div>
          <div className='flex gap-2'>
            <Button variant='outline' size='sm' onClick={onClose}>
              {t('Collapse details')}
            </Button>
            <Button
              variant='outline'
              size='sm'
              onClick={() =>
                onDrillChannel(channel.channel_id, {
                  group: model.group,
                  modelHash: model.model_hash,
                  dimension,
                  stream: channel.stream,
                  start: filters.customStart,
                  end: filters.customEnd,
                })
              }
            >
              {t('View failure records')}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className='flex flex-col gap-3 pt-3'>
        {channel.stream && (
          <div className='cq-detail-grid'>
            <div>
              <span>{t('Current output speed')}</span>
              <strong>{formatTps(channelTps(channel))} t/s</strong>
            </div>
            <div>
              <span>{t('Baseline before the health window')}</span>
              <strong>
                {baseline === null || baseline === undefined
                  ? '—'
                  : `${formatTps(baseline)} t/s`}
              </strong>
            </div>
            <div>
              <span>{t('Paired speed samples')}</span>
              <strong>
                {formatInteger(channel.generation_sample_count)} /{' '}
                {formatInteger(channel.generation_candidate_count)}
              </strong>
            </div>
            <div>
              <span>{t('Timing coverage')}</span>
              <strong>{formatRatio(channel.generation_coverage, 1)}</strong>
            </div>
          </div>
        )}
        <p className='text-muted-foreground text-xs'>
          {t(
            'This conclusion applies only to this model and channel in the selected group. The same channel under another model is judged separately.'
          )}
        </p>
        {channel.health_reasons?.length ? (
          <ul className='cq-reasons'>
            {channel.health_reasons.map((reason) => (
              <li
                key={`${reason.code}-${reason.model ?? ''}-${reason.stream ? 's' : 'n'}`}
              >
                <HealthBadge level={reason.level} />
                <span>{healthReasonText(reason, t)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {healthWindow ? (
          <p className='text-muted-foreground text-xs'>
            {t('Health window')}:{' '}
            {formatDateTime(healthWindow.current_start_timestamp)} –{' '}
            {formatDateTime(healthWindow.current_end_timestamp)} ·{' '}
            {t('Baseline')}:{' '}
            {formatDateTime(healthWindow.baseline_start_timestamp)} –{' '}
            {formatDateTime(healthWindow.baseline_end_timestamp)}
          </p>
        ) : null}
        {channel.stream && (
          <div>
            <h4 className='mb-2 text-sm font-medium'>
              {t('Speed trend in the selected window')}
            </h4>
            {trendLoading && series.length === 0 && (
              <p className='text-muted-foreground text-sm'>
                {t('Loading trend…')}
              </p>
            )}
            {!trendLoading && trendError && (
              <p className='text-destructive text-sm'>{trendError}</p>
            )}
            {!trendLoading && !trendError && series.length === 0 && (
              <p className='text-muted-foreground text-sm'>
                {t('No paired trend samples in this window.')}
              </p>
            )}
            {!trendLoading && !trendError && series.length > 0 && (
              <>
                <ChartContainer
                  config={chartConfig}
                  className='aspect-auto h-56 w-full'
                >
                  <LineChart data={series} margin={{ left: 4, right: 12 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis
                      dataKey='time'
                      tickLine={false}
                      axisLine={false}
                      minTickGap={42}
                    />
                    <YAxis tickLine={false} axisLine={false} width={46} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Line
                      dataKey='tps'
                      type='monotone'
                      stroke='var(--color-tps)'
                      strokeWidth={2}
                      dot={false}
                      connectNulls={false}
                    />
                  </LineChart>
                </ChartContainer>
                <p className='text-muted-foreground mt-1 text-xs'>
                  {t('Loaded {{loaded}} of {{total}} trend points.', {
                    loaded: trendPoints.length,
                    total: trendTotal || trendPoints.length,
                  })}{' '}
                  {t(
                    'Unloaded segments stay empty and are not connected or filled with zero.'
                  )}
                </p>
                {trendTotal > trendPoints.length && (
                  <Button
                    variant='outline'
                    size='sm'
                    className='mt-2'
                    disabled={trendLoading}
                    onClick={() => void loadMoreTrend()}
                  >
                    {trendLoading ? t('Loading…') : t('Load more trend points')}
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
