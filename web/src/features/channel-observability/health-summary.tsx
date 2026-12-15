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

import {
  createAnalyticsParams,
  getHealth,
  getModelPerformance,
  getRangeTimestamps,
} from './api'
import { describeHealth, formatRatio, formatTps, healthMeta } from './insights'
import type {
  AnalyticsFilters,
  ChannelDrill,
  HealthItem,
  HealthLevel,
  ModelPerformanceChannel,
  ModelPerformanceItem,
} from './types'
import { formatCompact, formatDateTime, formatInteger } from './utils'

function rankingKey(model: ModelPerformanceItem) {
  return JSON.stringify([model.group, model.model_hash])
}

function baseParams(
  filters: AnalyticsFilters,
  extra: Record<string, string | number | undefined>,
  options: { omitWindow?: boolean } = {}
) {
  return createAnalyticsParams(filters, extra, {
    includeOutcome: false,
    includeStatus: false,
    omitWindow: options.omitWindow,
  })
}

export function HealthSummary({
  filters,
  refreshKey,
  onOpenHealth,
}: {
  filters: AnalyticsFilters
  refreshKey: number
  onOpenHealth: (level: HealthLevel) => void
}) {
  const { t } = useTranslation()
  // 健康窗口独立于展示窗口：省略时间参数，使用后端默认的近 30 分钟对照此前 24 小时。
  const params = useMemo(
    () =>
      baseParams(
        filters,
        { page: 1, page_size: 8 },
        { omitWindow: true }
      ).toString(),
    [filters]
  )
  const query = useQuery({
    queryKey: ['channel-observability', 'health-summary', params, refreshKey],
    queryFn: () => getHealth(new URLSearchParams(params)),
  })

  if (query.isLoading) {
    return (
      <Card size='sm' className='shadow-none'>
        <CardContent className='text-muted-foreground p-4 text-sm'>
          {t('Loading channel health…')}
        </CardContent>
      </Card>
    )
  }
  if (query.error) {
    return (
      <Card size='sm' className='shadow-none'>
        <CardContent className='p-4 text-sm'>
          <strong>{t('Channel health is unavailable')}</strong>
          <p className='text-muted-foreground'>
            {t(
              'This host or backend version does not return the health aggregate yet; no green status is shown without coverage.'
            )}
          </p>
        </CardContent>
      </Card>
    )
  }

  const data = query.data
  if (!data) return null
  const counts = data.level_counts ?? {}
  const levelOrder: HealthLevel[] = [
    'abnormal',
    'attention',
    'normal',
    'insufficient_data',
  ]
  const items = data.items ?? []
  const abnormal = items.filter(
    (item) =>
      item.health_level === 'abnormal' || item.health_level === 'attention'
  )

  return (
    <Card size='sm' className='shadow-none'>
      <CardHeader className='gap-2 border-b pb-3'>
        <div className='flex flex-wrap items-start justify-between gap-2'>
          <div>
            <CardTitle>{t('Channel health')}</CardTitle>
            <CardDescription>
              {t(
                'Reasons first, then evidence. Health compares the last 30 minutes with the previous 24 hours in the same group and model scope.'
              )}
            </CardDescription>
          </div>
          <Badge variant='outline'>
            {t('Health window')}:{' '}
            {formatDateTime(data.health_window?.current_start_timestamp)} –{' '}
            {formatDateTime(data.health_window?.current_end_timestamp)}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className='flex flex-col gap-3 pt-3'>
        <div className='cq-health-counts'>
          {levelOrder.map((level) => {
            const meta = healthMeta(level)
            return (
              <button
                key={level}
                type='button'
                className={`cq-health-count cq-${meta.tone}`}
                onClick={() => onOpenHealth(level)}
              >
                <strong>{formatInteger(counts[level] ?? 0)}</strong>
                <span>{t(meta.label)}</span>
              </button>
            )
          })}
        </div>
        {abnormal.length === 0 ? (
          <p className='text-muted-foreground text-sm'>
            {t('No channel needs attention in the health window.')}
          </p>
        ) : (
          <div className='cq-health-list'>
            {abnormal.map((item: HealthItem) => (
              <div key={item.channel_id} className='cq-health-row'>
                <div className='min-w-0'>
                  <strong>{item.channel_name || `#${item.channel_id}`}</strong>
                  <p className='text-muted-foreground text-xs'>
                    {describeHealth(item.health_level, item.health_reasons, t)}
                    {' · '}
                    {t('{{count}} affected models', {
                      count: item.affected_model_count,
                    })}
                  </p>
                </div>
                <div className='flex items-center gap-2'>
                  <Badge
                    variant='outline'
                    className={`cq-health cq-health-${healthMeta(item.health_level).tone}`}
                  >
                    {t(healthMeta(item.health_level).label)}
                  </Badge>
                  <Button
                    variant='link'
                    size='sm'
                    onClick={() => onOpenHealth(item.health_level)}
                  >
                    {t('View models')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        <p className='text-muted-foreground text-xs'>
          {t(
            'Health does not change routing or disable a channel. Client cancellations and request errors are attributed separately.'
          )}
        </p>
      </CardContent>
    </Card>
  )
}

export function ModelRankings({
  filters,
  refreshKey,
  onDrillChannel,
}: {
  filters: AnalyticsFilters
  refreshKey: number
  onDrillChannel: ChannelDrill
}) {
  const { t } = useTranslation()
  const [modelHash, setModelHash] = useState('')
  const [channelPage, setChannelPage] = useState(1)
  const rankingFilters = useMemo<AnalyticsFilters>(() => {
    const [customStart, customEnd] = getRangeTimestamps(filters)
    return { ...filters, range: 'custom', customStart, customEnd }
  }, [filters])
  const listParams = useMemo(
    () =>
      baseParams(rankingFilters, {
        page: 1,
        page_size: 20,
        sort_by: 'output_tokens',
        sort_order: 'desc',
      }).toString(),
    [rankingFilters]
  )
  const listQuery = useQuery({
    queryKey: [
      'channel-observability',
      'ranking-models',
      listParams,
      refreshKey,
    ],
    queryFn: () => getModelPerformance(new URLSearchParams(listParams)),
  })
  const models = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])
  const firstModelHash = models[0] && rankingKey(models[0])
  useEffect(() => {
    if (
      firstModelHash &&
      !models.some((item) => rankingKey(item) === modelHash)
    ) {
      setChannelPage(1)
      setModelHash(firstModelHash)
    }
  }, [firstModelHash, modelHash, models])
  const selected = models.find((item) => rankingKey(item) === modelHash)
  const channelParams = useMemo(() => {
    if (!selected?.group || !selected.model_hash) return ''
    return baseParams(rankingFilters, {
      page: 1,
      page_size: 1,
      requested_model_hashes: selected.model_hash,
      groups: selected.group,
      start_timestamp: listQuery.data?.start_timestamp,
      end_timestamp: listQuery.data?.end_timestamp,
      channel_page: channelPage,
      channel_page_size: 100,
      sort_by: 'stream_tps',
      sort_order: 'desc',
    }).toString()
  }, [rankingFilters, selected, listQuery.data, channelPage])
  const channelsQuery = useQuery({
    queryKey: [
      'channel-observability',
      'ranking-channels',
      channelParams,
      refreshKey,
    ],
    queryFn: () => getModelPerformance(new URLSearchParams(channelParams)),
    enabled: Boolean(channelParams),
  })

  if (listQuery.isLoading) {
    return (
      <Card size='sm' className='shadow-none'>
        <CardContent className='text-muted-foreground p-4 text-sm'>
          {t('Loading model rankings…')}
        </CardContent>
      </Card>
    )
  }
  if (listQuery.error) {
    return (
      <Card size='sm' className='shadow-none'>
        <CardContent className='p-4 text-sm'>
          <strong>{t('Model rankings are unavailable')}</strong>
          <p className='text-muted-foreground'>
            {t(
              'The model-performance aggregate is not available on this host; no fallback ranking is fabricated.'
            )}
          </p>
        </CardContent>
      </Card>
    )
  }

  const matched: ModelPerformanceItem | undefined =
    channelsQuery.data?.items?.find((row) => rankingKey(row) === modelHash)
  const item: ModelPerformanceItem | undefined = matched ?? selected
  const channels = matched?.channels ?? []
  const speed = channels
    .filter((channel) => channel.stream && channel.stream_tps !== null)
    .sort((left, right) => (right.stream_tps ?? 0) - (left.stream_tps ?? 0))
  const speedEligible = speed.filter(
    (channel) => channel.speed_rank_eligible !== false
  )
  const speedExcluded = speed.filter(
    (channel) => channel.speed_rank_eligible === false
  )
  const volume = [...channels].sort(
    (left, right) => (right.output_tokens ?? 0) - (left.output_tokens ?? 0)
  )
  const maxSpeed = Math.max(
    1,
    ...speed.map((channel) => channel.stream_tps ?? 0)
  )
  const maxVolume = Math.max(
    1,
    ...volume.map((channel) => channel.output_tokens ?? 0)
  )
  const streaming = channels.filter((row) => row.stream)
  const candidates = streaming.reduce(
    (n, row) => n + row.generation_candidate_count,
    0
  )
  const coverage =
    candidates && streaming.every((row) => row.generation_coverage != null)
      ? streaming.reduce((n, row) => n + row.generation_sample_count, 0) /
        candidates
      : null

  return (
    <Card size='sm' className='min-w-0 shadow-none'>
      <CardHeader className='gap-2 border-b pb-3 sm:flex-row sm:items-end sm:justify-between'>
        <div>
          <CardTitle>{t('Output speed and volume ranking')}</CardTitle>
          <CardDescription>
            {t(
              'Rankings compare channels inside the same model. Cross-model speed is not mixed; volume is shown separately.'
            )}
          </CardDescription>
        </div>
        <Select
          items={models.map((model) => ({
            value: rankingKey(model),
            label: `${model.group_name || '—'} · ${model.model_name || model.model}`,
          }))}
          value={modelHash}
          onValueChange={(value) => {
            if (value) {
              setChannelPage(1)
              setModelHash(value)
            }
          }}
        >
          <SelectTrigger className='h-9 min-w-48'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {models.map((model) => (
                <SelectItem key={rankingKey(model)} value={rankingKey(model)}>
                  {model.group_name} · {model.model_name || model.model}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent className='flex flex-col gap-4 pt-3'>
        {channelsQuery.isLoading && (
          <p role='status'>{t('Loading channel rankings')}</p>
        )}
        {channelsQuery.error && (
          <p role='alert' className='text-destructive'>
            {t('Channel ranking data is unavailable')}:{' '}
            {channelsQuery.error.message}
          </p>
        )}
        <p className='text-muted-foreground text-xs'>
          {t(
            'Ranking scope: {{shown}} of {{total}} models, and {{channelsShown}} of {{channelsTotal}} channels; output volume ranks only displayed rows.',
            {
              shown: models.length,
              total: listQuery.data?.total ?? models.length,
              channelsShown: channels.length,
              channelsTotal: item?.channel_total ?? 0,
            }
          )}
        </p>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Model: {{model}} · {{count}} channels · timing coverage {{coverage}}. Rows below the speed sample threshold stay visible but are not ranked.',
            {
              model: item?.model_name || item?.model || '—',
              count: channels.length,
              coverage: formatRatio(coverage, 1),
            }
          )}{' '}
          {t('Total')} {item?.channel_total ?? '—'}
        </p>
        {item && item.channel_total > 100 && (
          <div className='cq-toolbar'>
            <Button
              variant='outline'
              size='sm'
              disabled={channelPage <= 1 || channelsQuery.isLoading}
              onClick={() => setChannelPage((p) => p - 1)}
            >
              {t('Previous')}
            </Button>
            <span>
              {t('Page {{page}} · {{total}} rows', {
                page: channelPage,
                total: item.channel_total,
              })}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={
                channelPage * 100 >= item.channel_total ||
                channelsQuery.isLoading
              }
              onClick={() => setChannelPage((p) => p + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        )}
        <div className='cq-rankings'>
          <div>
            <h4 className='mb-2 text-sm font-medium'>
              {t('Effective streaming speed (t/s)')}
            </h4>
            {speedEligible.map((channel) => (
              <RankRow
                key={`speed-${channel.channel_id}`}
                channel={channel}
                value={`${formatTps(channel.stream_tps)} t/s`}
                width={((channel.stream_tps ?? 0) / maxSpeed) * 100}
                onOpen={() =>
                  onDrillChannel(channel.channel_id, {
                    group: item?.group,
                    modelHash: item?.model_hash,
                    dimension: 'requested',
                    stream: channel.stream,
                    start: listQuery.data?.start_timestamp,
                    end: listQuery.data?.end_timestamp,
                  })
                }
              />
            ))}
            {speedExcluded.length > 0 ? (
              <div className='cq-low-sample'>
                <p className='text-muted-foreground text-xs'>
                  {t('Not ranked (low sample or incomplete timing):')}
                </p>
                {speedExcluded.map((channel) => (
                  <RankRow
                    key={`speed-low-${channel.channel_id}`}
                    channel={channel}
                    value={formatTps(channel.stream_tps)}
                    width={0}
                    onOpen={() =>
                      onDrillChannel(channel.channel_id, {
                        group: item?.group,
                        modelHash: item?.model_hash,
                        dimension: 'requested',
                        stream: channel.stream,
                        start: listQuery.data?.start_timestamp,
                        end: listQuery.data?.end_timestamp,
                      })
                    }
                  />
                ))}
              </div>
            ) : null}
          </div>
          <div>
            <h4 className='mb-2 text-sm font-medium'>
              {t('Settled output tokens')}
            </h4>
            {volume.map((channel) => (
              <RankRow
                key={`volume-${channel.channel_id}-${channel.stream}`}
                channel={channel}
                value={`${formatCompact(channel.output_tokens)} ${t('tokens')}`}
                width={((channel.output_tokens ?? 0) / maxVolume) * 100}
                onOpen={() =>
                  onDrillChannel(channel.channel_id, {
                    group: item?.group,
                    modelHash: item?.model_hash,
                    dimension: 'requested',
                    stream: channel.stream,
                    start: listQuery.data?.start_timestamp,
                    end: listQuery.data?.end_timestamp,
                  })
                }
              />
            ))}
          </div>
        </div>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Non-streaming end-to-end throughput is shown separately in the model cards and is not mixed into the streaming speed ranking.'
          )}
        </p>
      </CardContent>
    </Card>
  )
}

function RankRow({
  channel,
  value,
  width,
  onOpen,
}: {
  channel: ModelPerformanceChannel
  value: string
  width: number
  onOpen: () => void
}) {
  const { t } = useTranslation()
  return (
    <button type='button' className='cq-rank-row' onClick={onOpen}>
      <span className='cq-rank-label'>
        <strong>{channel.channel_name || `#${channel.channel_id}`}</strong>
        <span>
          {channel.stream ? t('Streaming') : t('Non-streaming')} · {value}
        </span>
      </span>
      <span className='cq-track'>
        <span className='cq-bar' style={{ width: `${Math.max(2, width)}%` }} />
      </span>
    </button>
  )
}
