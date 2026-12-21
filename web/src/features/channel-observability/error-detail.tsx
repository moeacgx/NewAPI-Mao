/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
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
  createAnalyticsParams,
  getErrorTrend,
  getErrors,
  getFailures,
} from './api'
import {
  omitWindowFor,
  windowExtra,
  type InsightWindow,
} from './insight-window'
import {
  fillTrend,
  formatRatio,
  issueLabel,
  ownerLabel,
  shortenFingerprint,
  stageLabel,
  statusSemantics,
} from './insights'
import { PageControls } from './shared'
import type { AnalyticsFilters, ErrorItem } from './types'
import { formatDateTime, formatInteger } from './utils'

const RECORD_PAGE_SIZE = 8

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

export function ErrorDetail({
  fingerprint,
  seed,
  filters,
  refreshKey,
  channelId,
  recordPage,
  insightWindow,
  onRecordPage,
  onSelectChannel,
  onClose,
}: {
  fingerprint: string
  seed?: ErrorItem
  filters: AnalyticsFilters
  refreshKey: number
  channelId: number | null
  recordPage: number
  insightWindow: InsightWindow
  onRecordPage: (page: number) => void
  onSelectChannel: (channelId: number | null) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const omitWindow = omitWindowFor(filters, insightWindow)
  const [channelPage, setChannelPage] = useState(1)
  const channelsParams = useMemo(
    () =>
      paramsFor(
        filters,
        {
          view: 'channels',
          fingerprint,
          page: channelPage,
          page_size: 100,
          ...windowExtra(insightWindow),
        },
        omitWindow
      ).toString(),
    [channelPage, filters, fingerprint, insightWindow, omitWindow]
  )
  const trendParams = useMemo(
    () =>
      paramsFor(
        filters,
        { fingerprint, ...windowExtra(insightWindow) },
        omitWindow
      ).toString(),
    [filters, fingerprint, insightWindow, omitWindow]
  )
  const recordsParams = useMemo(
    () =>
      paramsFor(
        filters,
        {
          fingerprint,
          channel_ids: channelId ?? undefined,
          page: recordPage,
          page_size: RECORD_PAGE_SIZE,
          ...windowExtra(insightWindow),
        },
        omitWindow
      ).toString(),
    [channelId, filters, fingerprint, insightWindow, omitWindow, recordPage]
  )
  const channelsQuery = useQuery({
    queryKey: [
      'channel-observability',
      'error-detail-channels',
      channelsParams,
      refreshKey,
    ],
    queryFn: () => getErrors(new URLSearchParams(channelsParams)),
  })
  const trendQuery = useQuery({
    queryKey: [
      'channel-observability',
      'error-detail-trend',
      trendParams,
      refreshKey,
    ],
    queryFn: () => getErrorTrend(new URLSearchParams(trendParams)),
  })
  const recordsQuery = useQuery({
    queryKey: [
      'channel-observability',
      'error-detail-records',
      recordsParams,
      refreshKey,
    ],
    queryFn: () => getFailures(new URLSearchParams(recordsParams)),
  })

  const channels = channelsQuery.data?.items ?? []
  const summary = seed ?? channels.find((row) => row.channel_id === channelId)
  const status = statusSemantics(
    summary?.upstream_status_present,
    summary?.upstream_status_code,
    t
  )
  const trend = fillTrend(
    trendQuery.data?.points ?? [],
    trendQuery.data?.start_timestamp,
    trendQuery.data?.end_timestamp
  )
  const chartConfig = {
    count: { label: t('Recorded failures'), color: 'var(--chart-1)' },
  } satisfies ChartConfig
  const records = recordsQuery.data?.items ?? []

  return (
    <Card size='sm' className='cq-detail min-w-0 shadow-none'>
      <CardHeader className='gap-2 border-b'>
        <div className='flex flex-wrap items-start justify-between gap-2'>
          <div className='min-w-0'>
            <CardTitle className='break-words'>
              {summary?.error_summary || t('Recorded error')}
            </CardTitle>
            <CardDescription className='break-all'>
              {summary?.error_code || '—'} · {shortenFingerprint(fingerprint)} ·{' '}
              {issueLabel(summary?.issue_type, t)}
            </CardDescription>
          </div>
          <div className='flex flex-wrap items-center gap-2'>
            <Badge variant={status.tone === 'bad' ? 'destructive' : 'outline'}>
              {status.label}
            </Badge>
            <Button variant='outline' size='sm' onClick={onClose}>
              {t('Collapse details')}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className='flex flex-col gap-3 pt-3'>
        <div className='cq-detail-grid'>
          <div>
            <span>{t('Recorded count')}</span>
            <strong>{summary ? formatInteger(summary.count) : '—'}</strong>
          </div>
          <div>
            <span>{t('Share of all failures')}</span>
            <strong>
              {formatRatio(summary?.failure_share)}{' '}
              <small className='text-muted-foreground'>
                {summary?.failure_denominator ?? '—'}
              </small>
            </strong>
          </div>
          <div>
            <span>{t('Share of this error')}</span>
            <strong>
              {formatRatio(summary?.error_share)}{' '}
              <small className='text-muted-foreground'>
                {summary?.error_denominator ?? '—'}
              </small>
            </strong>
          </div>
          <div>
            <span>{t('Affected channels')}</span>
            <strong>
              {channelsQuery.data
                ? formatInteger(channelsQuery.data.total)
                : '—'}
            </strong>
          </div>
        </div>

        <div className='cq-error-detail-grid'>
          <div>
            <p className='cq-sub'>{t('Sanitized representative summary')}</p>
            <div className='cq-raw'>
              {summary?.error_summary || t('No sanitized summary was saved.')}
            </div>
            <p className='cq-guidance'>
              {status.explanation}{' '}
              {t(
                'Stage: {{stage}}. Attribution: {{owner}}. This record is evidence for investigation, not a confirmed root cause.',
                {
                  stage: stageLabel(summary?.error_stage, t),
                  owner: ownerLabel(summary?.failure_owner, t),
                }
              )}
            </p>
          </div>
          <div>
            <p className='cq-sub'>
              {t('When this error clustered (empty buckets are shown as zero)')}
            </p>
            {trendQuery.isLoading && (
              <p className='text-muted-foreground text-sm'>
                {t('Loading trend…')}
              </p>
            )}
            {!trendQuery.isLoading && trendQuery.error && (
              <p className='text-destructive text-sm'>
                {trendQuery.error.message}
              </p>
            )}
            {!trendQuery.isLoading &&
              !trendQuery.error &&
              trend.length === 0 && (
                <p className='text-muted-foreground text-sm'>
                  {t('No trend points in this window.')}
                </p>
              )}
            {!trendQuery.isLoading && !trendQuery.error && trend.length > 0 && (
              <ChartContainer
                config={chartConfig}
                className='aspect-auto h-44 w-full'
              >
                <LineChart data={trend} margin={{ left: 4, right: 12 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey='time'
                    tickLine={false}
                    axisLine={false}
                    minTickGap={32}
                  />
                  <YAxis tickLine={false} axisLine={false} width={40} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Line
                    dataKey='count'
                    type='monotone'
                    stroke='var(--color-count)'
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ChartContainer>
            )}
          </div>
        </div>

        <h3 className='text-sm font-semibold'>
          {t('Channels where it appears')}
        </h3>
        <div className='cq-table-wrap'>
          <table className='cq-table'>
            <thead>
              <tr>
                <th>{t('Channel')}</th>
                <th className='cq-num'>{t('Recorded count')}</th>
                <th className='cq-num'>{t('Share of this error')}</th>
                <th className='cq-num'>{t('All channel attempts')}</th>
                <th className='cq-num'>{t('Channel incidence rate')}</th>
                <th>{t('First / most recent')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {channels.map((row) => (
                <tr
                  key={row.channel_id}
                  className={
                    row.channel_id === channelId ? 'cq-row-selected' : undefined
                  }
                >
                  <td>
                    {row.channel_name ||
                      (row.channel_id
                        ? `#${row.channel_id}`
                        : t('Unknown identity'))}
                    {row.low_sample ? (
                      <span className='cq-pill'>{t('Low sample')}</span>
                    ) : null}
                  </td>
                  <td className='cq-num'>{formatInteger(row.count)}</td>
                  <td className='cq-num'>{formatRatio(row.error_share)}</td>
                  <td className='cq-num'>{row.attempt_denominator ?? '—'}</td>
                  <td className='cq-num'>
                    {formatRatio(row.channel_incidence_rate)}
                  </td>
                  <td>
                    {formatDateTime(row.first_seen_at)} /{' '}
                    {formatDateTime(row.last_seen_at)}
                  </td>
                  <td>
                    <Button
                      variant='link'
                      size='sm'
                      onClick={() =>
                        row.channel_id && onSelectChannel(row.channel_id)
                      }
                    >
                      {t('View records')}
                    </Button>
                  </td>
                </tr>
              ))}
              {channels.length === 0 && channelsQuery.data ? (
                <tr>
                  <td colSpan={7} className='text-muted-foreground'>
                    {t('No channel distribution is available.')}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {channelsQuery.isLoading && t('Loading')}
        {channelsQuery.error && (
          <Button onClick={() => void channelsQuery.refetch()}>
            {t('Retry')}
          </Button>
        )}
        {channelsQuery.data && (
          <PageControls
            page={channelPage}
            pageSize={100}
            total={channelsQuery.data.total}
            onPage={setChannelPage}
            t={t}
          />
        )}
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h3 className='text-sm font-semibold'>{t('Occurrence records')}</h3>
          {channelId ? (
            <Button
              variant='ghost'
              size='sm'
              onClick={() => onSelectChannel(null)}
            >
              {t('Show all channels for this error')}
            </Button>
          ) : null}
        </div>
        {recordsQuery.isLoading && (
          <p className='text-muted-foreground text-sm'>
            {t('Loading records…')}
          </p>
        )}
        {!recordsQuery.isLoading && records.length === 0 && (
          <p className='text-muted-foreground text-sm'>
            {t('No saved record matches this error and channel.')}
          </p>
        )}
        {!recordsQuery.isLoading && records.length > 0 && (
          <div className='cq-table-wrap'>
            <table className='cq-table'>
              <thead>
                <tr>
                  <th>{t('Time')}</th>
                  <th>{t('Channel / model')}</th>
                  <th>{t('Status / stage')}</th>
                  <th>{t('Sanitized summary')}</th>
                  <th>{t('Trace ID')}</th>
                </tr>
              </thead>
              <tbody>
                {records.map((record) => {
                  const semantics = statusSemantics(
                    record.upstream_status_present,
                    record.upstream_status_code,
                    t
                  )
                  return (
                    <tr key={record.event_id}>
                      <td>{formatDateTime(record.created_at)}</td>
                      <td>
                        {record.channel_name || `#${record.channel_id}`}
                        <br />
                        <small className='text-muted-foreground'>
                          {record.requested_model || record.upstream_model}
                        </small>
                      </td>
                      <td title={semantics.explanation}>
                        {semantics.label}
                        <br />
                        <small className='text-muted-foreground'>
                          {stageLabel(record.error_stage, t)}
                        </small>
                      </td>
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
        {recordsQuery.data && recordsQuery.data.total > 0 && (
          <PageControls
            page={recordPage}
            total={recordsQuery.data.total}
            pageSize={RECORD_PAGE_SIZE}
            onPage={onRecordPage}
            t={t}
          />
        )}
      </CardContent>
    </Card>
  )
}
