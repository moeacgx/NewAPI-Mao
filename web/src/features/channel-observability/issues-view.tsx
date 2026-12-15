/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts'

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

import { createAnalyticsParams, getFailures, getIssues } from './api'
import {
  analyticsGenerationKey,
  hasResolvedWindow,
  omitWindowFor,
  useInsightWindow,
  windowExtra,
} from './insight-window'
import {
  coverageMeta,
  formatRatio,
  issueLabel,
  ratioAvailable,
  statusSemantics,
} from './insights'
import {
  PageControls,
  QualityNotice,
  TransitionNotice,
  ViewEmpty,
  ViewError,
  ViewSkeleton,
} from './shared'
import type { AnalyticsFilters, FailureItem, IssueItem } from './types'
import { formatDateTime, formatInteger } from './utils'

const PAGE_SIZE = 30
const RECORD_PAGE_SIZE = 8

type SortMode = 'count' | 'channel_incidence_rate' | 'last_seen_at'

function paramsFor(
  filters: AnalyticsFilters,
  extra: Record<string, string | number | undefined>,
  omitWindow = false
) {
  return createAnalyticsParams(filters, extra, {
    includeOutcome: false,
    includeStatus: false,
    omitWindow,
  })
}

export function IssuesView({
  filters,
  refreshKey,
  groupName,
  onReset,
  onDrillChannel,
}: {
  filters: AnalyticsFilters
  refreshKey: number
  groupName: string
  onReset: () => void
  onDrillChannel: (channelId: number, issueType: string) => void
}) {
  const { t } = useTranslation()
  const generationKey = useMemo(
    () => analyticsGenerationKey(filters, refreshKey),
    [filters, refreshKey]
  )
  const [issueType, setIssueType] = useState('timeout')
  const [sort, setSort] = useState<SortMode>('count')
  const [pageState, setPageState] = useState({
    page: 1,
    generation: generationKey,
  })
  const [selectedChannel, setSelectedChannel] = useState<{
    id: number
    generation: string
  } | null>(null)
  const [recordPageState, setRecordPageState] = useState({
    page: 1,
    generation: generationKey,
  })
  const [insightWindow, commitWindow] = useInsightWindow(generationKey)
  const omitWindow = omitWindowFor(filters, insightWindow)
  const windowReady = hasResolvedWindow(filters, insightWindow)
  const page = pageState.generation === generationKey ? pageState.page : 1
  const setPage = (next: number) =>
    setPageState({ page: next, generation: generationKey })
  const recordPage =
    recordPageState.generation === generationKey ? recordPageState.page : 1
  const setRecordPage = (next: number) =>
    setRecordPageState({ page: next, generation: generationKey })
  const selectedChannelId =
    selectedChannel?.generation === generationKey ? selectedChannel.id : null

  const typesParams = useMemo(
    () =>
      paramsFor(
        filters,
        { view: 'types', ...windowExtra(insightWindow) },
        omitWindow
      ).toString(),
    [filters, insightWindow, omitWindow]
  )
  const channelsParams = useMemo(
    () =>
      paramsFor(
        filters,
        {
          view: 'channels',
          issue_type: issueType,
          sort_by: sort,
          sort_order: 'desc',
          page,
          page_size: PAGE_SIZE,
          ...windowExtra(insightWindow),
        },
        omitWindow
      ).toString(),
    [filters, insightWindow, issueType, omitWindow, page, sort]
  )
  const typesQuery = useQuery({
    queryKey: [
      'channel-observability',
      'issues-types',
      typesParams,
      refreshKey,
    ],
    queryFn: () => getIssues(new URLSearchParams(typesParams)),
    enabled: windowReady,
  })
  const channelsQuery = useQuery({
    queryKey: [
      'channel-observability',
      'issues-channels',
      channelsParams,
      refreshKey,
    ],
    queryFn: () => getIssues(new URLSearchParams(channelsParams)),
    placeholderData: (previous) => previous,
  })
  const stale = channelsQuery.isPlaceholderData
  const channelItems = useMemo(
    () => channelsQuery.data?.items ?? [],
    [channelsQuery.data]
  )

  useEffect(() => {
    if (channelsQuery.isPlaceholderData) return
    const data = channelsQuery.data
    if (!insightWindow && data?.start_timestamp && data?.end_timestamp) {
      commitWindow(generationKey, {
        start: data.start_timestamp,
        end: data.end_timestamp,
      })
    }
  }, [
    channelsQuery.data,
    channelsQuery.isPlaceholderData,
    commitWindow,
    generationKey,
    insightWindow,
  ])

  const selected = useMemo(
    () =>
      channelItems.find((item) => item.channel_id === selectedChannelId) ??
      null,
    [channelItems, selectedChannelId]
  )
  const activeChannelId = selected?.channel_id ?? null

  const modelsParams = useMemo(
    () =>
      activeChannelId
        ? paramsFor(
            filters,
            {
              view: 'models',
              issue_type: issueType,
              channel_ids: activeChannelId,
              page: 1,
              page_size: 100,
              ...windowExtra(insightWindow),
            },
            omitWindow
          ).toString()
        : '',
    [activeChannelId, filters, insightWindow, issueType, omitWindow]
  )
  const modelsQuery = useQuery({
    queryKey: [
      'channel-observability',
      'issues-models',
      modelsParams,
      refreshKey,
    ],
    queryFn: () => getIssues(new URLSearchParams(modelsParams)),
    enabled: Boolean(modelsParams) && windowReady,
  })

  const recordsParams = useMemo(
    () =>
      activeChannelId
        ? paramsFor(
            filters,
            {
              issue_type: issueType,
              channel_ids: activeChannelId,
              page: recordPage,
              page_size: RECORD_PAGE_SIZE,
              ...windowExtra(insightWindow),
            },
            omitWindow
          ).toString()
        : '',
    [activeChannelId, filters, insightWindow, issueType, omitWindow, recordPage]
  )
  const recordsQuery = useQuery({
    queryKey: [
      'channel-observability',
      'issues-records',
      recordsParams,
      refreshKey,
    ],
    queryFn: () => getFailures(new URLSearchParams(recordsParams)),
    enabled: Boolean(recordsParams) && windowReady,
  })

  if (channelsQuery.isLoading && !channelsQuery.data) return <ViewSkeleton />
  const error = channelsQuery.error ?? typesQuery.error
  if (error) {
    return (
      <ViewError
        error={error}
        retry={() => {
          // 先重试主列表；只有当前筛选已有真实窗口且具备实体时，才重试依赖查询。
          void channelsQuery.refetch()
          if (windowReady) {
            void typesQuery.refetch()
            if (modelsParams) void modelsQuery.refetch()
            if (recordsParams) void recordsQuery.refetch()
          }
        }}
        t={t}
      />
    )
  }
  if (!stale && !channelItems.length && !typesQuery.data?.items?.length) {
    return (
      <ViewEmpty
        reset={onReset}
        t={t}
        meta={channelsQuery.data?.meta ?? typesQuery.data?.meta}
      />
    )
  }

  const typeItems = typesQuery.data?.items ?? []
  const countRanked = [...channelItems].sort(
    (left, right) => right.count - left.count
  )
  const rateRanked = [...channelItems]
    .filter(
      (item) => !item.low_sample && ratioAvailable(item.channel_incidence_rate)
    )
    .sort(
      (left, right) =>
        (right.channel_incidence_rate ?? 0) - (left.channel_incidence_rate ?? 0)
    )
  const lowSample = channelItems.filter(
    (item) => item.low_sample || !ratioAvailable(item.channel_incidence_rate)
  )
  const topByCount = countRanked[0]
  const topByRate = rateRanked[0]
  const coverage = channelsQuery.data?.coverage
  const coverageInfo = coverageMeta(coverage, t)
  const windowStart =
    insightWindow?.start ??
    (stale ? undefined : channelsQuery.data?.start_timestamp)
  const windowEnd =
    insightWindow?.end ??
    (stale ? undefined : channelsQuery.data?.end_timestamp)
  const chartData = typeItems
    .filter((item) => item.issue_type !== 'client_cancelled')
    .map((item) => ({
      name: issueLabel(item.issue_type, t),
      count: item.count,
    }))
  const chartConfig = {
    count: { label: t('Recorded failures'), color: 'var(--chart-2)' },
  } satisfies ChartConfig

  const changeIssueType = (value: string) => {
    setIssueType(value)
    setPage(1)
    setSelectedChannel(null)
    setRecordPage(1)
  }
  const changeSort = (value: SortMode) => {
    setSort(value)
    setPage(1)
  }
  const selectChannel = (channelId: number) => {
    if (stale) return
    setSelectedChannel({ id: channelId, generation: generationKey })
    setRecordPage(1)
  }

  return (
    <div className='flex min-w-0 flex-col gap-3 sm:gap-4'>
      {stale && <TransitionNotice t={t} />}
      <QualityNotice meta={channelsQuery.data?.meta} />
      <Card size='sm' className='shadow-none'>
        <CardHeader className='bg-muted/20 gap-3 border-b'>
          <div className='flex min-w-0 flex-col gap-1'>
            <CardTitle>{t('Failure analysis')}</CardTitle>
            <CardDescription>
              {t(
                'Which channel produces the most failures, how often it happens, and which models are affected.'
              )}
            </CardDescription>
          </div>
          <div className='cq-toolbar'>
            <label className='cq-inline-label'>
              {t('Problem type')}
              <Select
                items={[
                  { value: 'timeout', label: issueLabel('timeout', t) },
                  { value: 'rate_limit', label: issueLabel('rate_limit', t) },
                  {
                    value: 'insufficient_quota',
                    label: issueLabel('insufficient_quota', t),
                  },
                  {
                    value: 'upstream_error',
                    label: issueLabel('upstream_error', t),
                  },
                  {
                    value: 'transport_error',
                    label: issueLabel('transport_error', t),
                  },
                  {
                    value: 'stream_interrupted',
                    label: issueLabel('stream_interrupted', t),
                  },
                  {
                    value: 'protocol_error',
                    label: issueLabel('protocol_error', t),
                  },
                  {
                    value: 'client_error',
                    label: issueLabel('client_error', t),
                  },
                  {
                    value: 'client_cancelled',
                    label: issueLabel('client_cancelled', t),
                  },
                  {
                    value: 'gateway_error',
                    label: issueLabel('gateway_error', t),
                  },
                  { value: 'unknown', label: issueLabel('unknown', t) },
                ]}
                value={issueType}
                onValueChange={(value) => value && changeIssueType(value)}
              >
                <SelectTrigger className='h-9 min-w-44'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value='timeout'>
                      {issueLabel('timeout', t)}
                    </SelectItem>
                    <SelectItem value='rate_limit'>
                      {issueLabel('rate_limit', t)}
                    </SelectItem>
                    <SelectItem value='insufficient_quota'>
                      {issueLabel('insufficient_quota', t)}
                    </SelectItem>
                    <SelectItem value='upstream_error'>
                      {issueLabel('upstream_error', t)}
                    </SelectItem>
                    <SelectItem value='transport_error'>
                      {issueLabel('transport_error', t)}
                    </SelectItem>
                    <SelectItem value='stream_interrupted'>
                      {issueLabel('stream_interrupted', t)}
                    </SelectItem>
                    <SelectItem value='protocol_error'>
                      {issueLabel('protocol_error', t)}
                    </SelectItem>
                    <SelectItem value='client_error'>
                      {issueLabel('client_error', t)}
                    </SelectItem>
                    <SelectItem value='client_cancelled'>
                      {issueLabel('client_cancelled', t)}
                    </SelectItem>
                    <SelectItem value='gateway_error'>
                      {issueLabel('gateway_error', t)}
                    </SelectItem>
                    <SelectItem value='unknown'>
                      {issueLabel('unknown', t)}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </label>
            <label className='cq-inline-label'>
              {t('Sort')}
              <Select
                items={[
                  { value: 'count', label: t('Failure count') },
                  {
                    value: 'channel_incidence_rate',
                    label: t('Channel incidence rate'),
                  },
                  { value: 'last_seen_at', label: t('Most recent') },
                ]}
                value={sort}
                onValueChange={(value) =>
                  value && changeSort(value as SortMode)
                }
              >
                <SelectTrigger className='h-9 min-w-40'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value='count'>{t('Failure count')}</SelectItem>
                    <SelectItem value='channel_incidence_rate'>
                      {t('Channel incidence rate')}
                    </SelectItem>
                    <SelectItem value='last_seen_at'>
                      {t('Most recent')}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </label>
            <Badge variant='outline'>{groupName || t('All groups')}</Badge>
            <Badge
              variant={coverageInfo.tone === 'good' ? 'secondary' : 'outline'}
            >
              {coverageInfo.label}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className='pt-3'>
          <p className='text-muted-foreground mb-2 text-xs'>
            {t('Statistical window: {{start}} – {{end}}', {
              start: formatDateTime(windowStart),
              end: formatDateTime(windowEnd),
            })}
            {' · '}
            {t(
              'Rankings, model distribution and records reuse this exact window.'
            )}
          </p>
          <div className='cq-conclusion' role='status'>
            {topByCount ? (
              <p>
                {t(
                  '{{channel}} produced the most recorded {{type}}: {{count}} times.',
                  {
                    channel:
                      topByCount.channel_name || `#${topByCount.channel_id}`,
                    type: issueLabel(issueType, t),
                    count: formatInteger(topByCount.count),
                  }
                )}
              </p>
            ) : (
              <p>
                {t('No recorded failures of this type in the current range.')}
              </p>
            )}
            {topByRate ? (
              <p>
                {t(
                  '{{channel}} has the highest channel incidence rate: {{rate}} ({{count}} / {{attempts}} attempts).',
                  {
                    channel:
                      topByRate.channel_name || `#${topByRate.channel_id}`,
                    rate: formatRatio(topByRate.channel_incidence_rate),
                    count: formatInteger(topByRate.count),
                    attempts: formatInteger(topByRate.attempt_denominator ?? 0),
                  }
                )}
              </p>
            ) : null}
            <p className='text-muted-foreground text-xs'>
              {coverageInfo.detail}
            </p>
          </div>
        </CardContent>
      </Card>

      <div className='cq-grid-two'>
        <RankingPanel
          title={t('{{type}} count ranking', {
            type: issueLabel(issueType, t),
          })}
          description={t('Which channels produced the most recorded failures.')}
          items={countRanked}
          metric='count'
          onSelect={selectChannel}
          t={t}
        />
        <RankingPanel
          title={t('{{type}} rate ranking', {
            type: issueLabel(issueType, t),
          })}
          description={t(
            'Count divided by all attempts of the same channel in the same scope; low-sample channels are not ranked.'
          )}
          items={rateRanked}
          metric='channel_incidence_rate'
          lowSample={lowSample}
          onSelect={selectChannel}
          t={t}
        />
      </div>

      {chartData.length > 0 && (
        <Card size='sm' className='shadow-none'>
          <CardHeader className='pb-2'>
            <CardTitle>{t('Recorded problem types')}</CardTitle>
            <CardDescription>
              {t(
                'Auxiliary view of the current range. The rankings above remain the primary content.'
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className='pt-0'>
            <ChartContainer
              config={chartConfig}
              className='aspect-auto h-48 w-full'
            >
              <BarChart data={chartData} margin={{ left: 4, right: 12 }}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey='name'
                  tickLine={false}
                  axisLine={false}
                  interval={0}
                  height={48}
                  angle={-18}
                  textAnchor='end'
                />
                <YAxis tickLine={false} axisLine={false} width={46} />
                <Tooltip content={<ChartTooltipContent />} />
                <Bar dataKey='count' fill='var(--color-count)' radius={3} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      <Card size='sm' className='min-w-0 shadow-none'>
        <CardHeader className='bg-muted/20 border-b pb-3'>
          <CardTitle>{t('Channel problem list')}</CardTitle>
          <CardDescription>
            {t(
              'Count, rate, affected models and the most recent occurrence stay on the same row.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className='p-0'>
          <div className='cq-table-wrap'>
            <table className='cq-table'>
              <thead>
                <tr>
                  <th>{t('Channel')}</th>
                  <th className='cq-num'>{t('All attempts')}</th>
                  <th className='cq-num'>{t('Recorded count')}</th>
                  <th className='cq-num'>{t('Channel incidence rate')}</th>
                  <th>{t('Last seen')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {channelItems.map((item) => (
                  <tr
                    key={`${item.channel_id}-${item.issue_type}`}
                    className={
                      item.channel_id === activeChannelId
                        ? 'cq-row-selected'
                        : undefined
                    }
                  >
                    <td>
                      <strong>
                        {item.channel_name || `#${item.channel_id}`}
                      </strong>
                      {item.low_sample ? (
                        <span className='cq-pill'>{t('Low sample')}</span>
                      ) : null}
                    </td>
                    <td className='cq-num'>
                      {formatInteger(item.attempt_denominator ?? 0)}
                    </td>
                    <td className='cq-num'>{formatInteger(item.count)}</td>
                    <td className='cq-num'>
                      {formatRatio(item.channel_incidence_rate)}
                    </td>
                    <td>{formatDateTime(item.last_seen_at)}</td>
                    <td>
                      <Button
                        variant='link'
                        size='sm'
                        onClick={() =>
                          item.channel_id && selectChannel(item.channel_id)
                        }
                      >
                        {t('View models and records')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PageControls
            page={page}
            total={channelsQuery.data?.total ?? channelItems.length}
            pageSize={PAGE_SIZE}
            onPage={setPage}
            disabled={stale}
            t={t}
          />
        </CardContent>
      </Card>

      {selected?.channel_id && !stale ? (
        <ChannelIssueDetail
          channelId={selected.channel_id}
          channelName={selected.channel_name}
          issueType={issueType}
          selected={selected}
          models={modelsQuery.data?.items ?? []}
          records={recordsQuery.data?.items ?? []}
          recordsTotal={recordsQuery.data?.total ?? 0}
          recordsLoading={recordsQuery.isLoading}
          recordPage={recordPage}
          onRecordPage={setRecordPage}
          onDrillChannel={onDrillChannel}
          t={t}
        />
      ) : null}
    </div>
  )
}

function RankingPanel({
  title,
  description,
  items,
  metric,
  lowSample,
  onSelect,
  t,
}: {
  title: string
  description: string
  items: IssueItem[]
  metric: 'count' | 'channel_incidence_rate'
  lowSample?: IssueItem[]
  onSelect: (channelId: number) => void
  t: ReturnType<typeof useTranslation>['t']
}) {
  const maximum = Math.max(
    1,
    ...items.map((item) =>
      metric === 'count' ? item.count : (item.channel_incidence_rate ?? 0) * 100
    )
  )
  return (
    <Card size='sm' className='min-w-0 shadow-none'>
      <CardHeader className='pb-2'>
        <CardTitle className='text-sm'>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className='flex flex-col gap-2 pt-0'>
        {items.length === 0 ? (
          <p className='text-muted-foreground text-sm'>
            {t('No ranked channel for this metric.')}
          </p>
        ) : (
          items.map((item) => {
            const value =
              metric === 'count'
                ? item.count
                : (item.channel_incidence_rate ?? 0) * 100
            return (
              <button
                key={`${item.channel_id}-${metric}`}
                type='button'
                className='cq-rank-row'
                onClick={() => item.channel_id && onSelect(item.channel_id)}
              >
                <span className='cq-rank-label'>
                  <strong>{item.channel_name || `#${item.channel_id}`}</strong>
                  <span>
                    {metric === 'count'
                      ? t('{{count}} times', {
                          count: formatInteger(item.count),
                        })
                      : `${formatRatio(item.channel_incidence_rate)} · ${formatInteger(item.count)} / ${formatInteger(item.attempt_denominator ?? 0)}`}
                  </span>
                </span>
                <span className='cq-track'>
                  <span
                    className={`cq-bar ${metric === 'count' ? '' : 'cq-bar-warn'}`}
                    style={{
                      width: `${Math.max(2, (value / maximum) * 100)}%`,
                    }}
                  />
                </span>
              </button>
            )
          })
        )}
        {lowSample && lowSample.length > 0 ? (
          <div className='cq-low-sample'>
            <p className='text-muted-foreground text-xs'>
              {t('Not ranked because the denominator is below 30 attempts:')}
            </p>
            {lowSample.map((item) => (
              <p key={item.channel_id} className='text-xs'>
                {item.channel_name || `#${item.channel_id}`}:{' '}
                {formatInteger(item.count)} /{' '}
                {item.attempt_denominator === null ||
                item.attempt_denominator === undefined
                  ? t('unknown denominator')
                  : formatInteger(item.attempt_denominator)}{' '}
                {t('attempts')}
              </p>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

function ChannelIssueDetail({
  channelId,
  channelName,
  issueType,
  selected,
  models,
  records,
  recordsTotal,
  recordsLoading,
  recordPage,
  onRecordPage,
  onDrillChannel,
  t,
}: {
  channelId: number
  channelName?: string
  issueType: string
  selected: IssueItem
  models: IssueItem[]
  records: FailureItem[]
  recordsTotal: number
  recordsLoading: boolean
  recordPage: number
  onRecordPage: (page: number) => void
  onDrillChannel: (channelId: number, issueType: string) => void
  t: ReturnType<typeof useTranslation>['t']
}) {
  const stageCounts = records.reduce<Record<string, number>>(
    (counts, record) => {
      counts[record.error_stage] = (counts[record.error_stage] || 0) + 1
      return counts
    },
    {}
  )
  const mainStage = Object.entries(stageCounts).sort(
    (left, right) => right[1] - left[1]
  )[0]

  return (
    <Card size='sm' className='cq-detail min-w-0 shadow-none'>
      <CardHeader className='gap-2 border-b'>
        <div className='flex flex-wrap items-start justify-between gap-2'>
          <div>
            <CardTitle>
              {channelName || `#${channelId}`} · {issueLabel(issueType, t)}
            </CardTitle>
            <CardDescription>
              {t('All models of this channel in the same statistical window.')}
            </CardDescription>
          </div>
          <Button
            variant='outline'
            size='sm'
            onClick={() => onDrillChannel(channelId, issueType)}
          >
            {t('Open error records')}
          </Button>
        </div>
      </CardHeader>
      <CardContent className='flex flex-col gap-3 pt-3'>
        <div className='cq-kpis'>
          <div>
            <strong>{formatInteger(selected.count)}</strong>
            <span>{t('Recorded failures')}</span>
          </div>
          <div>
            <strong>{formatRatio(selected.channel_incidence_rate)}</strong>
            <span>{t('Channel incidence rate')}</span>
          </div>
          <div>
            <strong>{formatInteger(selected.attempt_denominator ?? 0)}</strong>
            <span>{t('All channel attempts')}</span>
          </div>
          <div>
            <strong>{formatInteger(models.length)}</strong>
            <span>{t('Affected models')}</span>
          </div>
        </div>
        <p className='cq-guidance'>
          {mainStage
            ? t('Most recorded failures happened at the "{{stage}}" stage.', {
                stage: mainStage[0],
              })
            : t('No detailed record is loaded for this channel yet.')}{' '}
          {t(
            'Counts come from saved failure records; a low denominator is not evidence of channel health.'
          )}
        </p>
        <h3 className='text-sm font-semibold'>{t('Model distribution')}</h3>
        <div className='cq-table-wrap'>
          <table className='cq-table'>
            <thead>
              <tr>
                <th>{t('Model')}</th>
                <th className='cq-num'>{t('Count')}</th>
                <th className='cq-num'>{t('Share of this error')}</th>
                <th className='cq-num'>{t('Incidence rate')}</th>
              </tr>
            </thead>
            <tbody>
              {models.map((item) => (
                <tr
                  key={`${item.model_hash}-${item.model_name}`}
                  className='cursor-pointer'
                  onClick={() =>
                    item.model_hash && onDrillChannel(channelId, issueType)
                  }
                >
                  <td>{item.model_name || item.model || '—'}</td>
                  <td className='cq-num'>{formatInteger(item.count)}</td>
                  <td className='cq-num'>{formatRatio(item.error_share)}</td>
                  <td className='cq-num'>
                    {formatRatio(item.channel_incidence_rate)}
                  </td>
                </tr>
              ))}
              {models.length === 0 ? (
                <tr>
                  <td colSpan={4} className='text-muted-foreground'>
                    {t('No model-level distribution is available.')}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <h3 className='text-sm font-semibold'>{t('Failure records')}</h3>
        {recordsLoading && (
          <p className='text-muted-foreground text-sm'>
            {t('Loading records…')}
          </p>
        )}
        {!recordsLoading && records.length === 0 && (
          <p className='text-muted-foreground text-sm'>
            {t('No saved record matches this channel and problem type.')}
          </p>
        )}
        {!recordsLoading && records.length > 0 && (
          <div className='cq-table-wrap'>
            <table className='cq-table'>
              <thead>
                <tr>
                  <th>{t('Time')}</th>
                  <th>{t('Model')}</th>
                  <th>{t('Stage')}</th>
                  <th>{t('HTTP status')}</th>
                  <th>{t('Sanitized summary')}</th>
                  <th>{t('Trace ID / attempt')}</th>
                </tr>
              </thead>
              <tbody>
                {records.map((record) => {
                  const status = statusSemantics(
                    record.upstream_status_present,
                    record.upstream_status_code,
                    t
                  )
                  return (
                    <tr key={record.event_id}>
                      <td>{formatDateTime(record.created_at)}</td>
                      <td>
                        {record.requested_model || record.upstream_model || '—'}
                      </td>
                      <td>{record.error_stage || '—'}</td>
                      <td title={status.explanation}>{status.label}</td>
                      <td className='cq-wrap'>{record.error_summary || '—'}</td>
                      <td className='cq-code'>
                        {record.request_id || '—'} / #{record.attempt_seq || 1}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {recordsTotal > 0 && (
          <PageControls
            page={recordPage}
            total={recordsTotal}
            pageSize={RECORD_PAGE_SIZE}
            onPage={onRecordPage}
            t={t}
          />
        )}
      </CardContent>
    </Card>
  )
}
