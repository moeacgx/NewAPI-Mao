/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useQueries, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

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
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import { createAnalyticsParams, getErrors, getFailures } from './api'
import { ErrorDetail } from './error-detail'
import { SearchField, Segmented } from './insight-controls'
import {
  analyticsGenerationKey,
  hasResolvedWindow,
  omitWindowFor,
  useDebouncedValue,
  useInsightWindow,
  windowExtra,
} from './insight-window'
import {
  coverageMeta,
  formatRatio,
  issueLabel,
  shortenFingerprint,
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
import type { AnalyticsFilters, Coverage, ErrorItem, MatrixCell } from './types'
import { formatDateTime, formatInteger } from './utils'

const ERROR_PAGE_SIZE = 12
const MATRIX_PAGE_SIZE = 24
const RECORD_PAGE_SIZE = 8
const CHANNEL_CARD_LIMIT = 6

type Mode = 'errors' | 'channels'
type MatrixMetric = 'count' | 'share'
type SortMode = 'count' | 'recent'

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

export function ErrorsView({
  filters: parentFilters,
  refreshKey,
  groupName,
  onReset,
}: {
  filters: AnalyticsFilters
  refreshKey: number
  groupName: string
  onReset: () => void
  onDrillChannel: (channelId: number, issueType: string) => void
}) {
  const { t } = useTranslation()
  const [focusChannel, focus] = useState('')
  const filters = useMemo(
    () =>
      focusChannel
        ? { ...parentFilters, channelId: focusChannel }
        : parentFilters,
    [parentFilters, focusChannel]
  )
  const generationKey = useMemo(
    () => analyticsGenerationKey(parentFilters, refreshKey),
    [parentFilters, refreshKey]
  )
  const [mode, setMode] = useState<Mode>('errors')
  const [matrixMetric, setMatrixMetric] = useState<MatrixMetric>('count')
  const [sort, setSort] = useState<SortMode>('count')
  const [issueType, setIssueType] = useState('')
  const [search, setSearch] = useState('')
  const query = useDebouncedValue(search.trim())
  const [pageState, setPageState] = useState({
    page: 1,
    generation: generationKey,
  })
  const [matrixPageState, setMatrixPageState] = useState({
    page: 1,
    generation: generationKey,
  })
  const [selected, setSelected] = useState<{
    fingerprint: string
    seed?: ErrorItem
    generation: string
  } | null>(null)
  const [detailChannel, setDetailChannel] = useState<number | null>(null)
  const [recordPageState, setRecordPageState] = useState({
    page: 1,
    generation: generationKey,
  })
  const [showUnclassified, setShowUnclassified] = useState(false)
  const [unclassifiedPageState, setUnclassifiedPageState] = useState({
    page: 1,
    generation: generationKey,
  })
  const [insightWindow, commitWindow] = useInsightWindow(generationKey)
  const omitWindow = omitWindowFor(filters, insightWindow)
  const windowReady = hasResolvedWindow(filters, insightWindow)
  const page = pageState.generation === generationKey ? pageState.page : 1
  const setPage = (next: number) =>
    setPageState({ page: next, generation: generationKey })
  const matrixPage =
    matrixPageState.generation === generationKey ? matrixPageState.page : 1
  const setMatrixPage = (next: number) =>
    setMatrixPageState({ page: next, generation: generationKey })
  const recordPage =
    recordPageState.generation === generationKey ? recordPageState.page : 1
  const setRecordPage = (next: number) =>
    setRecordPageState({ page: next, generation: generationKey })
  const unclassifiedPage =
    unclassifiedPageState.generation === generationKey
      ? unclassifiedPageState.page
      : 1
  const setUnclassifiedPage = (next: number) =>
    setUnclassifiedPageState({ page: next, generation: generationKey })
  const activeSelected =
    selected?.generation === generationKey ? selected : null

  const errorsParams = useMemo(
    () =>
      paramsFor(
        filters,
        {
          view: 'errors',
          sort_by: sort === 'count' ? 'count' : 'last_seen_at',
          sort_order: 'desc',
          issue_type: issueType || undefined,
          q: query || undefined,
          page,
          page_size: ERROR_PAGE_SIZE,
          ...windowExtra(insightWindow),
        },
        omitWindow
      ).toString(),
    [filters, insightWindow, issueType, omitWindow, page, query, sort]
  )
  const matrixParams = useMemo(
    () =>
      paramsFor(
        filters,
        {
          view: 'matrix',
          issue_type: issueType || undefined,
          q: query || undefined,
          page: matrixPage,
          page_size: MATRIX_PAGE_SIZE,
          ...windowExtra(insightWindow),
        },
        omitWindow
      ).toString(),
    [filters, insightWindow, issueType, matrixPage, omitWindow, query]
  )
  const unclassifiedParams = useMemo(
    () =>
      paramsFor(
        filters,
        {
          classification: 'unclassified',
          page: unclassifiedPage,
          page_size: RECORD_PAGE_SIZE,
          ...windowExtra(insightWindow),
        },
        omitWindow
      ).toString(),
    [filters, insightWindow, omitWindow, unclassifiedPage]
  )

  const errorsQuery = useQuery({
    queryKey: ['channel-observability', 'errors', errorsParams, refreshKey],
    queryFn: ({ signal }) =>
      getErrors(new URLSearchParams(errorsParams), signal),
    placeholderData: (previous) => previous,
  })
  const stale = errorsQuery.isPlaceholderData
  const matrixQuery = useQuery({
    queryKey: [
      'channel-observability',
      'error-matrix',
      matrixParams,
      refreshKey,
    ],
    queryFn: ({ signal }) =>
      getErrors(new URLSearchParams(matrixParams), signal),
    enabled: windowReady,
  })
  const unclassifiedQuery = useQuery({
    queryKey: [
      'channel-observability',
      'unclassified-failures',
      unclassifiedParams,
      refreshKey,
    ],
    queryFn: () => getFailures(new URLSearchParams(unclassifiedParams)),
    enabled: showUnclassified && windowReady,
  })

  useEffect(() => {
    if (errorsQuery.isPlaceholderData) return
    const data = errorsQuery.data
    if (!insightWindow && data?.start_timestamp && data?.end_timestamp) {
      commitWindow(generationKey, {
        start: data.start_timestamp,
        end: data.end_timestamp,
      })
    }
  }, [
    commitWindow,
    errorsQuery.data,
    errorsQuery.isPlaceholderData,
    generationKey,
    insightWindow,
  ])

  const errors = errorsQuery.data?.items ?? []
  const unclassifiedItems = unclassifiedQuery.data?.items ?? []
  const matrixCells: MatrixCell[] = useMemo(
    () =>
      (matrixQuery.data?.matrix as MatrixCell[] | undefined) ??
      (matrixQuery.data?.items as unknown as MatrixCell[] | undefined) ??
      [],
    [matrixQuery.data]
  )
  const cardScope = JSON.stringify([matrixParams, mode])
  const [cardOffset, setCardOffset] = useState({ scope: '', page: 1 })
  const cardPage = cardOffset.scope === cardScope ? cardOffset.page : 1
  const loadedIds = useMemo(() => {
    const ids = new Set<number>()
    matrixCells.forEach((cell) => cell.channel_id && ids.add(cell.channel_id))
    return mode === 'channels' ? [...ids] : []
  }, [matrixCells, mode])
  const matrixChannelIds = loadedIds.slice(
    (cardPage - 1) * CHANNEL_CARD_LIMIT,
    cardPage * CHANNEL_CARD_LIMIT
  )
  const channelQueries = useQueries({
    queries: matrixChannelIds.map((channelId) => ({
      queryKey: [
        'channel-observability',
        'channel-errors',
        channelId,
        errorsParams,
        refreshKey,
      ],
      queryFn: () =>
        getErrors(
          new URLSearchParams(
            paramsFor(
              filters,
              {
                view: 'errors',
                channel_ids: channelId,
                page: 1,
                page_size: 8,
                issue_type: issueType || undefined,
                q: query || undefined,
                ...windowExtra(insightWindow),
              },
              omitWindow
            ).toString()
          )
        ),
      enabled: windowReady && !stale,
    })),
  })

  if (errorsQuery.isLoading && !errorsQuery.data) return <ViewSkeleton />
  const error = errorsQuery.error ?? matrixQuery.error
  if (error) {
    return (
      <ViewError
        error={error}
        retry={() => {
          // 只重试当前主查询；矩阵、渠道卡与未分类记录遵循 enabled 和实际窗口，
          // 主查询未拿到真实边界前不发依赖请求。
          void errorsQuery.refetch()
          if (windowReady) {
            void matrixQuery.refetch()
            if (showUnclassified) void unclassifiedQuery.refetch()
          }
        }}
        t={t}
      />
    )
  }
  if (
    !stale &&
    !errors.length &&
    matrixCells.length === 0 &&
    errorsQuery.data &&
    matrixQuery.data
  ) {
    return (
      <ViewEmpty
        reset={onReset}
        t={t}
        meta={errorsQuery.data?.meta ?? matrixQuery.data?.meta}
      />
    )
  }

  const coverage: Coverage | undefined =
    errorsQuery.data?.coverage ?? matrixQuery.data?.coverage
  const coverageInfo = coverageMeta(coverage, t)
  const actualStart =
    insightWindow?.start ??
    (stale ? undefined : errorsQuery.data?.start_timestamp)
  const actualEnd =
    insightWindow?.end ?? (stale ? undefined : errorsQuery.data?.end_timestamp)
  const fingerprints = [...new Set(matrixCells.map((cell) => cell.fingerprint))]
  const matrixChannels = [
    ...new Map(
      matrixCells
        .filter((cell) => cell.channel_id)
        .map((cell) => [
          cell.channel_id,
          cell.channel_name || `#${cell.channel_id}`,
        ])
    ).entries(),
  ]
  const cellLookup = new Map(
    matrixCells.map((cell) => [`${cell.fingerprint}:${cell.channel_id}`, cell])
  )
  const errorSeed = (fingerprint: string): ErrorItem | undefined =>
    errors.find((item) => item.fingerprint === fingerprint)
  const matrixTotal = matrixQuery.data?.matrix_axis?.total ?? 0
  const matrixPages = Math.max(1, Math.ceil(matrixTotal / MATRIX_PAGE_SIZE))

  const resetPaging = () => {
    setSelected(null)
    setPage(1)
    setMatrixPage(1)
    setRecordPage(1)
    setUnclassifiedPage(1)
  }

  const openError = (
    fingerprint: string,
    seed?: ErrorItem,
    channelId: number | null = null
  ) => {
    if (stale) return
    setSelected({ fingerprint, seed, generation: generationKey })
    setDetailChannel(channelId)
    setRecordPage(1)
  }

  return (
    <div className='flex min-w-0 flex-col gap-3 sm:gap-4'>
      {stale && <TransitionNotice t={t} />}
      {focusChannel && (
        <Button
          onClick={() => {
            focus('')
            resetPaging()
          }}
        >
          #{focusChannel} · {t('Back')}
        </Button>
      )}
      <QualityNotice meta={errorsQuery.data?.meta ?? matrixQuery.data?.meta} />
      <Card size='sm' className='shadow-none'>
        <CardHeader className='bg-muted/20 gap-3 border-b'>
          <div className='flex min-w-0 flex-col gap-1'>
            <CardTitle>{t('Error statistics')}</CardTitle>
            <CardDescription>
              {t(
                'What errors were recorded, which channels they concentrate in, and how often they happen.'
              )}
            </CardDescription>
          </div>
          <div className='cq-toolbar'>
            <SearchField
              value={search}
              onChange={(value) => {
                setSearch(value)
                resetPaging()
              }}
              placeholder={t('Search sanitized summary or error code')}
            />
            <label className='cq-inline-label'>
              {t('Problem type')}
              <Select
                items={[
                  { value: 'all', label: t('All problem types') },
                  {
                    value: 'transport_error',
                    label: issueLabel('transport_error', t),
                  },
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
                value={issueType || 'all'}
                onValueChange={(value) => {
                  setIssueType(!value || value === 'all' ? '' : value)
                  resetPaging()
                }}
              >
                <SelectTrigger className='h-9 min-w-44'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value='all'>
                      {t('All problem types')}
                    </SelectItem>
                    <SelectItem value='transport_error'>
                      {issueLabel('transport_error', t)}
                    </SelectItem>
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
            <Badge variant='outline'>{groupName || t('All groups')}</Badge>
            <Badge
              variant={coverageInfo.tone === 'good' ? 'secondary' : 'outline'}
            >
              {coverageInfo.label}
            </Badge>
            <Segmented<Mode>
              value={mode}
              label={t('View mode')}
              onChange={setMode}
              options={[
                { value: 'errors', label: t('By error') },
                { value: 'channels', label: t('By channel') },
              ]}
            />
          </div>
        </CardHeader>
        <CardContent className='pt-3'>
          <CoverageSummary coverage={coverage} t={t} />
          <p className='text-muted-foreground mt-2 text-xs'>
            {t('Statistical window: {{start}} – {{end}}', {
              start: actualStart ? formatDateTime(actualStart) : t('unknown'),
              end: actualEnd ? formatDateTime(actualEnd) : t('unknown'),
            })}
            {' · '}
            {t('All views and drill-downs reuse this exact window.')}
          </p>
        </CardContent>
      </Card>

      {mode === 'errors' ? (
        <>
          <Card size='sm' className='min-w-0 shadow-none'>
            <CardHeader className='gap-2 border-b pb-3 sm:flex-row sm:items-end sm:justify-between'>
              <div>
                <CardTitle>{t('Error by channel')}</CardTitle>
                <CardDescription>
                  {t(
                    'Each cell is an actually returned aggregate. Cells not returned by the current matrix page are shown as not loaded, never as zero.'
                  )}
                </CardDescription>
              </div>
              <Segmented<MatrixMetric>
                value={matrixMetric}
                label={t('Cell metric')}
                onChange={setMatrixMetric}
                options={[
                  { value: 'count', label: t('Recorded count') },
                  { value: 'share', label: t('Share of this error') },
                ]}
              />
            </CardHeader>
            <CardContent className='p-0'>
              {matrixCells.length === 0 ? (
                <p className='text-muted-foreground p-4 text-sm'>
                  {t(
                    'The current filters returned no recorded error. Zero recorded errors does not prove that a channel is healthy.'
                  )}
                </p>
              ) : (
                <div className='cq-table-wrap'>
                  <table className='cq-table cq-matrix'>
                    <thead>
                      <tr>
                        <th>{t('Recorded error')}</th>
                        {matrixChannels.map(([channelId, name]) => (
                          <th key={channelId} className='cq-num'>
                            {name}
                          </th>
                        ))}
                        <th className='cq-num'>{t('Total')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fingerprints.map((fingerprint) => {
                        const seed = matrixCells.find(
                          (cell) => cell.fingerprint === fingerprint
                        )
                        const total = seed?.error_denominator
                        return (
                          <tr key={fingerprint}>
                            <td>
                              <button
                                type='button'
                                className='cq-link'
                                onClick={() =>
                                  openError(fingerprint, errorSeed(fingerprint))
                                }
                              >
                                {seed?.error_summary ||
                                  seed?.error_code ||
                                  t('Recorded error')}
                              </button>
                              <div className='cq-code text-muted-foreground'>
                                {seed?.error_code || '—'} ·{' '}
                                {shortenFingerprint(fingerprint)}
                              </div>
                            </td>
                            {matrixChannels.map(([channelId]) => {
                              const cell = cellLookup.get(
                                `${fingerprint}:${channelId}`
                              )
                              if (!cell) {
                                return (
                                  <td
                                    key={channelId}
                                    className='cq-num cq-cell-missing'
                                  >
                                    <span className='cq-cell'>
                                      <strong>{t('Not loaded')}</strong>
                                      <small>{t('unknown')}</small>
                                    </span>
                                  </td>
                                )
                              }
                              const share =
                                cell.error_denominator &&
                                cell.error_denominator > 0
                                  ? cell.count / cell.error_denominator
                                  : null
                              return (
                                <td key={channelId} className='cq-num'>
                                  <button
                                    type='button'
                                    className='cq-cell'
                                    onClick={() =>
                                      openError(
                                        fingerprint,
                                        errorSeed(fingerprint)
                                      )
                                    }
                                  >
                                    <strong>
                                      {matrixMetric === 'count'
                                        ? t('{{count}} times', {
                                            count: formatInteger(cell.count),
                                          })
                                        : formatRatio(share)}
                                    </strong>
                                    <small>
                                      {matrixMetric === 'count'
                                        ? formatRatio(share)
                                        : `${cell.count} / ${cell.error_denominator ?? '—'}`}
                                    </small>
                                  </button>
                                </td>
                              )
                            })}
                            <td className='cq-num'>
                              {total == null ? '—' : formatInteger(total)}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className='cq-pager'>
                <span className='text-muted-foreground text-xs'>
                  {t('Loaded {{loaded}} of {{total}} matrix cells', {
                    loaded: matrixCells.length,
                    total: matrixTotal,
                  })}
                </span>
                <div className='flex gap-1.5'>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={stale || matrixPage <= 1}
                    onClick={() => {
                      if (!stale) setMatrixPage(Math.max(1, matrixPage - 1))
                    }}
                  >
                    {t('Previous')}
                  </Button>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={stale || matrixPage >= matrixPages}
                    onClick={() => {
                      if (!stale) setMatrixPage(matrixPage + 1)
                    }}
                  >
                    {t('Next')}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className='flex flex-wrap items-end justify-between gap-2'>
            <h3 className='text-sm font-semibold'>
              {t('Recorded error types')}
            </h3>
            <label className='cq-inline-label'>
              {t('Sort')}
              <Select
                items={[
                  { value: 'count', label: t('Most recorded') },
                  { value: 'recent', label: t('Most recent') },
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
                    <SelectItem value='count'>{t('Most recorded')}</SelectItem>
                    <SelectItem value='recent'>{t('Most recent')}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </label>
          </div>
          <div className='cq-cards'>
            {errors.map((item) => {
              const status = statusSemantics(
                item.upstream_status_present,
                item.upstream_status_code,
                t
              )
              return (
                <article
                  key={item.fingerprint}
                  className={`cq-card cq-error-card ${
                    activeSelected?.fingerprint === item.fingerprint
                      ? 'cq-card-selected'
                      : ''
                  }`}
                >
                  <div className='cq-card-head'>
                    <div className='min-w-0'>
                      <h3 className='break-words'>
                        {item.error_summary ||
                          item.error_code ||
                          t('Recorded error')}
                      </h3>
                      <p className='cq-code text-muted-foreground'>
                        {item.error_code || '—'} ·{' '}
                        {shortenFingerprint(item.fingerprint)}
                      </p>
                    </div>
                    <Badge variant='outline'>
                      {issueLabel(item.issue_type, t)}
                    </Badge>
                  </div>
                  <div className='cq-error-stat'>
                    <strong>{formatInteger(item.count)}</strong>
                    <span>{t('recorded times')}</span>
                    <span className='text-muted-foreground'>
                      {t('Share of all failures')}{' '}
                      {formatRatio(item.failure_share)}
                    </span>
                  </div>
                  <p className='cq-sub'>
                    {status.label} · {status.explanation}
                  </p>
                  <div className='cq-card-foot'>
                    <span>
                      {t('First')} {formatDateTime(item.first_seen_at)} ·{' '}
                      {t('Last')} {formatDateTime(item.last_seen_at)}
                    </span>
                    <Button
                      variant='link'
                      size='sm'
                      onClick={() => openError(item.fingerprint, item)}
                    >
                      {t('Channel distribution and records')}
                    </Button>
                  </div>
                </article>
              )
            })}
            {errors.length === 0 ? (
              <p className='text-muted-foreground p-4 text-sm'>
                {t('No recorded error matches the current filters.')}
              </p>
            ) : null}
          </div>
          <PageControls
            page={page}
            total={errorsQuery.data?.total ?? errors.length}
            pageSize={ERROR_PAGE_SIZE}
            onPage={setPage}
            disabled={stale}
            t={t}
          />
        </>
      ) : (
        <>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Each card is one channel. Ratios use that channel’s attempts as the denominator; client-side causes are not treated as upstream failures.'
            )}
          </p>
          <PageControls
            page={matrixPage}
            pageSize={MATRIX_PAGE_SIZE}
            total={matrixTotal}
            onPage={setMatrixPage}
            t={t}
          />
          {loadedIds.length > CHANNEL_CARD_LIMIT && (
            <PageControls
              page={cardPage}
              pageSize={CHANNEL_CARD_LIMIT}
              total={loadedIds.length}
              onPage={(page) => setCardOffset({ page, scope: cardScope })}
              t={t}
            />
          )}
          <div className='cq-cards'>
            {channelQueries.map((result, index) => {
              const channelId = matrixChannelIds[index]
              if (result.error) {
                return (
                  <Button key={channelId} onClick={() => void result.refetch()}>
                    #{channelId} · {t('Retry')}
                  </Button>
                )
              }
              if (!result.data) {
                return <span key={channelId}>{t('Loading')}</span>
              }
              const items = result.data?.items ?? []
              const first = items[0]
              const attemptDenominator = first?.attempt_denominator ?? null
              const recorded = items.reduce(
                (sum, item) => sum + (item.count || 0),
                0
              )
              return (
                <article key={channelId} className='cq-card'>
                  <div className='cq-card-head'>
                    <div>
                      <h3>{first?.channel_name || `#${channelId}`}</h3>
                      <p className='text-muted-foreground text-xs'>
                        {t('{{count}} error types recorded', {
                          count: items.length,
                        })}{' '}
                        / {result.data.total}
                      </p>
                    </div>
                    <Badge variant='outline'>
                      {attemptDenominator !== null && attemptDenominator < 30
                        ? t('Low sample')
                        : t('{{count}} attempts', {
                            count: attemptDenominator ?? '—',
                          })}
                    </Badge>
                  </div>
                  <div className='cq-error-stat'>
                    <strong>
                      {formatRatio(
                        attemptDenominator &&
                          result.data.coverage?.complete &&
                          result.data.total === items.length &&
                          !first?.low_sample
                          ? recorded / attemptDenominator
                          : null
                      )}
                    </strong>
                    <span>{t('Recorded error rate')}</span>
                  </div>
                  <p className='cq-sub'>
                    {t(
                      '{{recorded}} recorded / {{attempts}} channel attempts',
                      {
                        recorded,
                        attempts: attemptDenominator ?? '—',
                      }
                    )}
                  </p>
                  {items.map((item) => (
                    <div className='cq-kv' key={item.fingerprint}>
                      <span>
                        {item.error_summary || item.error_code}
                        <small>{issueLabel(item.issue_type, t)}</small>
                      </span>
                      <button
                        type='button'
                        className='cq-link'
                        onClick={() =>
                          openError(item.fingerprint, item, channelId)
                        }
                      >
                        {item.count} ·{' '}
                        {formatRatio(item.channel_incidence_rate)}
                      </button>
                    </div>
                  ))}
                  {items.length === 0 ? (
                    <p className='cq-sub'>
                      {t(
                        'No recorded error for this channel in the current window.'
                      )}
                    </p>
                  ) : null}
                  <div className='cq-card-foot'>
                    <span>{t('This card does not grade the channel.')}</span>
                    <Button
                      variant='link'
                      size='sm'
                      onClick={() => {
                        if (!stale && channelId) {
                          focus(String(channelId))
                          setMode('errors')
                          resetPaging()
                        }
                      }}
                    >
                      {t('By error')}
                    </Button>
                  </div>
                </article>
              )
            })}
          </div>
          {matrixChannelIds.length === 0 && (
            <p className='text-muted-foreground text-sm'>
              {t('No channel with recorded errors is loaded yet.')}
            </p>
          )}
        </>
      )}

      {activeSelected && !stale && (
        <ErrorDetail
          key={activeSelected.fingerprint}
          fingerprint={activeSelected.fingerprint}
          seed={activeSelected.seed}
          filters={filters}
          refreshKey={refreshKey}
          channelId={detailChannel}
          recordPage={recordPage}
          insightWindow={insightWindow}
          onRecordPage={setRecordPage}
          onSelectChannel={(channelId) => {
            setDetailChannel(channelId)
            setRecordPage(1)
          }}
          onClose={() => setSelected(null)}
        />
      )}

      <Card size='sm' className='shadow-none'>
        <CardHeader className='gap-2 border-b pb-3 sm:flex-row sm:items-center sm:justify-between'>
          <div>
            <CardTitle>{t('Unclassified historical failures')}</CardTitle>
            <CardDescription>
              {t(
                'Old records without a fingerprint are kept here. They cannot be treated as known error types.'
              )}
            </CardDescription>
          </div>
          <Button
            variant='outline'
            size='sm'
            onClick={() => {
              setShowUnclassified((value) => !value)
              setUnclassifiedPage(1)
            }}
          >
            {showUnclassified ? t('Hide records') : t('View records')}
          </Button>
        </CardHeader>
        {showUnclassified && (
          <CardContent className='p-0'>
            {unclassifiedQuery.isLoading && (
              <p className='text-muted-foreground p-4 text-sm'>
                {t('Loading records…')}
              </p>
            )}
            {unclassifiedQuery.error && (
              <Button onClick={() => void unclassifiedQuery.refetch()}>
                {t('Retry')}
              </Button>
            )}
            {unclassifiedQuery.data && unclassifiedItems.length === 0 && (
              <p className='text-muted-foreground p-4 text-sm'>
                {t('No unclassified historical failure is available.')}
              </p>
            )}
            {!unclassifiedQuery.isLoading && unclassifiedItems.length > 0 && (
              <>
                <div className='cq-table-wrap'>
                  <table className='cq-table'>
                    <thead>
                      <tr>
                        <th>{t('Time')}</th>
                        <th>{t('Channel / model')}</th>
                        <th>{t('Outcome')}</th>
                        <th>{t('Sanitized summary')}</th>
                        <th>{t('Trace ID')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {unclassifiedItems.map((record) => (
                        <tr key={record.event_id}>
                          <td>{formatDateTime(record.created_at)}</td>
                          <td>
                            {record.channel_name || `#${record.channel_id}`}
                            <br />
                            <small className='text-muted-foreground'>
                              {record.requested_model || record.upstream_model}
                            </small>
                          </td>
                          <td>{record.outcome ? t(record.outcome) : '—'}</td>
                          <td className='cq-wrap'>
                            {record.error_summary || '—'}
                          </td>
                          <td className='cq-code'>
                            {record.request_id || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PageControls
                  page={unclassifiedPage}
                  total={unclassifiedQuery.data?.total ?? 0}
                  pageSize={RECORD_PAGE_SIZE}
                  onPage={setUnclassifiedPage}
                  t={t}
                />
              </>
            )}
          </CardContent>
        )}
      </Card>
    </div>
  )
}

function CoverageSummary({
  coverage,
  t,
}: {
  coverage?: Coverage
  t: ReturnType<typeof useTranslation>['t']
}) {
  const info = coverageMeta(coverage, t)
  if (!coverage) {
    return (
      <div className='cq-conclusion' role='status'>
        <strong>{info.label}</strong>
        <p>{info.detail}</p>
      </div>
    )
  }
  return (
    <div className='cq-conclusion' role='status'>
      <div className='cq-coverage-grid'>
        <div>
          <span>{t('Recorded failures')}</span>
          <strong>{formatInteger(coverage.recorded_failure_count)}</strong>
        </div>
        <div>
          <span>{t('Terminal failures')}</span>
          <strong>
            {coverage.terminal_failure_count === null
              ? '—'
              : formatInteger(coverage.terminal_failure_count)}
          </strong>
        </div>
        <div>
          <span>{t('Classified records')}</span>
          <strong>
            {coverage.classified_failure_count === null
              ? '—'
              : formatInteger(coverage.classified_failure_count)}
          </strong>
        </div>
        <div>
          <span>{t('Coverage')}</span>
          <strong>{formatRatio(coverage.coverage_rate)}</strong>
        </div>
      </div>
      <p>
        <strong>{info.label}</strong> · {info.detail}
      </p>
      {coverage.reasons?.length ? (
        <p className='text-muted-foreground text-xs'>
          {coverage.reasons.join(' · ')}
        </p>
      ) : null}
      <p className='text-muted-foreground text-xs'>
        {t(
          'Counts come from saved failure records. Exact full-count ratios are shown as unknown when the denominator cannot be proven.'
        )}
      </p>
    </div>
  )
}
