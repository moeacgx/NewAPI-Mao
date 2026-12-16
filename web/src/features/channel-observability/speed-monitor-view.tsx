/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { api } from '@/lib/api'

type MonitorScope = {
  type: 'all' | 'group' | 'model' | 'channel'
  group_id?: number
  group_name?: string
  model_dimension?: 'requested' | 'upstream'
  model_hash?: string
  model_name?: string
  channel_id?: number
  channel_name?: string
}

type MonitorConfig = {
  bucket_seconds?: number
  enabled: boolean
  model_dimension: 'requested' | 'upstream'
  output_speed_red_yellow: number
  output_speed_yellow_green: number
  output_speed_green_deep: number
  ttft_deep_green_seconds: number
  ttft_green_yellow_seconds: number
  ttft_yellow_red_seconds: number
  alert_output_speed_below: number
  alert_ttft_above_seconds: number
  alert_window_minutes: number
  alert_sustain_minutes: number
  alert_minimum_samples: number
  alert_cooldown_minutes: number
  revision: number
  updated_at: number
  can_edit: boolean
  scopes: MonitorScope[]
}

type MonitorOptions = {
  groups: Array<{ id: number; code: string; name: string }>
  channels: Array<{ id: number; name: string }>
  models: Array<{
    group_id: number
    group_name: string
    group_code: string
    model_dimension: string
    model_hash: string
    model_name: string
  }>
}

type MonitorItem = {
  group: string
  group_name: string
  group_id: number
  model: string
  model_name: string
  model_hash: string
  channel_id: number
  channel_name: string
  channel_type_name?: string
  stream: boolean
  stream_tps: number | null
  nonstream_tps: number | null
  generation_sample_count: number
  generation_candidate_count: number
  avg_ttft_ms: number | null
  ttft_sample_count: number
  speed_sample_sufficient: boolean
  ttft_sample_sufficient: boolean
  latest_bucket_ts: number
}

type MonitorResponse = {
  items: MonitorItem[]
  total: number
  page: number
  page_size: number
  window_start: number
  window_end: number
  updated_at: number
  reliable: boolean
  config: MonitorConfig
}

function defaultConfig(): MonitorConfig {
  return {
    enabled: false,
    model_dimension: 'requested',
    output_speed_red_yellow: 10,
    output_speed_yellow_green: 25,
    output_speed_green_deep: 50,
    ttft_deep_green_seconds: 1,
    ttft_green_yellow_seconds: 2,
    ttft_yellow_red_seconds: 5,
    alert_output_speed_below: 10,
    alert_ttft_above_seconds: 2,
    alert_window_minutes: 5,
    alert_sustain_minutes: 10,
    alert_minimum_samples: 5,
    alert_cooldown_minutes: 30,
    revision: 0,
    updated_at: 0,
    can_edit: false,
    scopes: [{ type: 'all' }],
  }
}

function validIncreasing(values: number[]): boolean {
  return (
    values.every((value) => Number.isFinite(value) && value >= 0) &&
    values[0] < values[1] &&
    values[1] < values[2]
  )
}

function formatMetric(value: number | null, unit: string, digits: number) {
  return value === null || !Number.isFinite(value)
    ? '—'
    : `${value.toFixed(digits)} ${unit}`
}

function toneClass(tone: string) {
  return `csm-value csm-${tone}`
}

function speedTone(
  value: number | null,
  config: MonitorConfig,
  sufficient: boolean,
  reliable: boolean
) {
  if (value === null || !sufficient || !reliable) return 'unknown'
  if (value < config.output_speed_red_yellow) return 'red'
  if (value < config.output_speed_yellow_green) return 'yellow'
  if (value < config.output_speed_green_deep) return 'green'
  return 'deep-green'
}

function ttftTone(
  valueMs: number | null,
  config: MonitorConfig,
  sufficient: boolean,
  reliable: boolean
) {
  if (valueMs === null || !sufficient || !reliable) return 'unknown'
  const value = valueMs / 1000
  if (value < config.ttft_deep_green_seconds) return 'deep-green'
  if (value < config.ttft_green_yellow_seconds) return 'green'
  if (value < config.ttft_yellow_red_seconds) return 'yellow'
  return 'red'
}

function toneLabel(
  tone: string,
  metric: 'speed' | 'ttft',
  value: number | null,
  t: (key: string) => string
) {
  if (!Number.isFinite(value)) {
    return metric === 'ttft'
      ? t('No first-token timing')
      : t('No paired generation timing')
  }
  if (tone === 'unknown') return t('Reference only')
  if (tone === 'red') {
    return t(metric === 'speed' ? 'Very slow' : 'First token is very slow')
  }
  if (tone === 'yellow') return t('Needs attention')
  if (tone === 'green') return t('Good')
  return t('Very fast')
}

export function SpeedMonitorView({
  onConfigSaved,
}: {
  onConfigSaved?: () => void
}) {
  const { t } = useTranslation()
  const [config, setConfig] = useState<MonitorConfig>(defaultConfig)
  const [data, setData] = useState<MonitorResponse | null>(null)
  const [options, setOptions] = useState<MonitorOptions>({
    groups: [],
    channels: [],
    models: [],
  })
  const [selectedGroupId, setSelectedGroupId] = useState(0)
  const [modelQuery, setModelQuery] = useState('')
  const [modelDimension, setModelDimension] = useState<
    'requested' | 'upstream'
  >('requested')
  const [modelHash, setModelHash] = useState('')
  const [filterChannelId, setFilterChannelId] = useState(0)
  const [tick, setTick] = useState(0)
  const snapshot = useRef({ key: '', end: 0 })
  const [page, setPage] = useState(1)
  const [configError, setConfigError] = useState('')
  const [optionPage, setOptionPage] = useState(1)
  const [optionTotal, setOptionTotal] = useState(0)
  useEffect(() => {
    if (page !== 1) return
    const timer = window.setInterval(() => setTick((n) => n + 1), 60000)
    return () => window.clearInterval(timer)
  }, [page])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [optionsError, setOptionsError] = useState('')
  const [scopes, setScopes] = useState<MonitorScope[]>([{ type: 'all' }])
  const [draftScopeType, setDraftScopeType] =
    useState<MonitorScope['type']>('group')
  const [draftChannelId, setDraftChannelId] = useState('')
  const [draftModelHash, setDraftModelHash] = useState('')

  useEffect(() => {
    let active = true
    void api
      .get('/api/channel-analytics/speed-monitor/config')
      .then((response) => {
        if (!active) return
        const payload = response.data?.data as MonitorConfig | undefined
        if (payload) {
          setConfig(payload)
          setModelDimension(payload.model_dimension)
          setScopes(payload.scopes ?? [])
        } else throw new Error(t('Unable to load speed monitor settings'))
      })
      .catch((reason: unknown) => {
        if (active) {
          setConfigError(
            reason instanceof Error
              ? reason.message
              : t('Unable to load speed monitor settings')
          )
        }
      })
    return () => {
      active = false
    }
  }, [t])

  useEffect(() => {
    let active = true
    if (!config.revision) return
    setData(null)
    const params = new URLSearchParams({
      model_dimension: modelDimension,
      page: String(page),
      page_size: '100',
    })
    if (selectedGroupId) params.set('group_id', String(selectedGroupId))
    if (modelHash) params.set('model_hash', modelHash)
    if (filterChannelId) params.set('channel_id', String(filterChannelId))
    if (modelQuery.trim()) params.set('q', modelQuery.trim())
    const key = JSON.stringify([
      tick,
      modelDimension,
      config.revision,
      selectedGroupId,
      modelHash,
      filterChannelId,
      modelQuery,
    ])
    if (snapshot.current.key === key) {
      params.set('window_end', String(snapshot.current.end))
    }
    setLoading(true)
    void api
      .get(`/api/channel-analytics/speed-monitor?${params}`)
      .then((response) => {
        if (!active) return
        const payload = response.data?.data as MonitorResponse | undefined
        if (!payload || payload.config.revision !== config.revision) {
          throw new Error(t('Unable to load channel speed data'))
        }
        snapshot.current = { key, end: payload.window_end }
        setData(payload)
        setError('')
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : t('Unable to load channel speed data')
          )
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [
    page,
    tick,
    modelDimension,
    config.revision,
    selectedGroupId,
    modelHash,
    filterChannelId,
    modelQuery,
    t,
  ])

  useEffect(() => {
    let active = true
    const params = new URLSearchParams({
      model_dimension: modelDimension,
      q: modelQuery,
      page: String(optionPage),
      page_size: '100',
    })
    if (selectedGroupId) params.set('group_id', String(selectedGroupId))
    void api
      .get(`/api/channel-analytics/speed-monitor/options?${params}`)
      .then((response) => {
        if (!active) return
        setOptionTotal(response.data?.data?.total ?? 0)
        setOptions(
          (response.data?.data as MonitorOptions | undefined) ?? {
            groups: [],
            channels: [],
            models: [],
          }
        )
        setOptionsError('')
      })
      .catch((reason: unknown) => {
        if (active) {
          setOptionsError(
            reason instanceof Error
              ? reason.message
              : t('Unable to load monitor scope options')
          )
        }
      })
    return () => {
      active = false
    }
  }, [selectedGroupId, modelDimension, modelQuery, optionPage, t])

  const addScope = () => {
    const group = options.groups.find((item) => item.id === selectedGroupId)
    if (!group && draftScopeType !== 'all') return
    let next: MonitorScope | null = null
    if (draftScopeType === 'all') next = { type: 'all' }
    if (draftScopeType === 'group' && group) {
      next = { type: 'group', group_id: group.id, group_name: group.name }
    }
    if (draftScopeType === 'model' && group) {
      const item = options.models.find(
        (model) => model.model_hash === draftModelHash
      )
      if (item) {
        next = {
          type: 'model',
          group_id: group.id,
          group_name: group.name,
          model_dimension: modelDimension,
          model_hash: item.model_hash,
          model_name: item.model_name,
        }
      }
    }
    if (draftScopeType === 'channel' && group) {
      const channelId = Number(draftChannelId)
      const item = options.channels.find((channel) => channel.id === channelId)
      if (item) {
        next = {
          type: 'channel',
          group_id: group.id,
          group_name: group.name,
          channel_id: item.id,
          channel_name: item.name,
        }
      }
    }
    if (!next) return
    if (next.type === 'all') setScopes([next])
    else {
      setScopes((current) =>
        current
          .filter((scope) => scope.type !== 'all')
          .some((scope) => JSON.stringify(scope) === JSON.stringify(next))
          ? current
          : [...current.filter((scope) => scope.type !== 'all'), next]
      )
    }
  }

  const save = async () => {
    if (
      !config.bucket_seconds ||
      (config.alert_window_minutes * 60) % config.bucket_seconds !== 0
    ) {
      toast.error(
        t('Window must be a multiple of {{seconds}} seconds', {
          seconds: config.bucket_seconds,
        })
      )
      return
    }
    const speedBounds = [
      config.output_speed_red_yellow,
      config.output_speed_yellow_green,
      config.output_speed_green_deep,
    ]
    const ttftBounds = [
      config.ttft_deep_green_seconds,
      config.ttft_green_yellow_seconds,
      config.ttft_yellow_red_seconds,
    ]
    if (
      !validIncreasing(speedBounds) ||
      !validIncreasing(ttftBounds) ||
      ![config.alert_output_speed_below, config.alert_ttft_above_seconds].every(
        (value) => Number.isFinite(value) && value >= 0
      ) ||
      !scopes.length ||
      scopes.some(
        (scope) =>
          scope.type === 'model' && scope.model_dimension !== modelDimension
      ) ||
      ![
        config.alert_window_minutes,
        config.alert_sustain_minutes,
        config.alert_minimum_samples,
        config.alert_cooldown_minutes,
      ].every((n) => Number.isInteger(n) && n > 0) ||
      config.alert_window_minutes > 1440 ||
      config.alert_sustain_minutes > 10080 ||
      config.alert_minimum_samples > 100000 ||
      config.alert_cooldown_minutes > 10080
    ) {
      toast.error(t('Check the non-negative thresholds and monitoring scope'))
      return
    }
    setSaving(true)
    try {
      const response = await api.put(
        '/api/channel-analytics/speed-monitor/config',
        { ...config, model_dimension: modelDimension, scopes }
      )
      const saved = response.data?.data as MonitorConfig | undefined
      if (!saved) throw new Error(t('Unable to save speed monitor settings'))
      setPage(1)
      setConfig(saved)
      setScopes(saved.scopes)
      snapshot.current = { key: '', end: 0 }
      onConfigSaved?.()
      toast.success(t('Speed monitor settings saved'))
    } catch (reason) {
      toast.error(
        reason instanceof Error
          ? reason.message
          : t('Unable to save speed monitor settings')
      )
    } finally {
      setSaving(false)
    }
  }

  const visibleItems = data?.items ?? []
  const showRows = !configError && !error && !loading
  const scopeLabels = {
    group: t('All models and channels'),
    all: t('All groups'),
  }

  const changeGroup = (id: number) => {
    setSelectedGroupId(id)
    setModelHash('')
    setFilterChannelId(0)
    setDraftModelHash('')
    setDraftChannelId('')
    setPage(1)
    setOptionPage(1)
  }
  const changeDimension = (value: 'requested' | 'upstream') => {
    setModelDimension(value)
    changeGroup(selectedGroupId)
  }
  return (
    <div className='csm-root space-y-4'>
      {configError || error ? (
        <Alert variant='destructive'>
          <AlertDescription>{configError || error}</AlertDescription>
        </Alert>
      ) : null}
      {optionsError && (
        <Alert variant='destructive'>
          <AlertDescription>{optionsError}</AlertDescription>
        </Alert>
      )}
      <Card className='csm-module'>
        <CardHeader>
          <CardTitle>{t('Channel speed and first-token wait')}</CardTitle>
          <CardDescription>
            {t(
              'Real streaming first-token delay and generation speed are measured independently. Missing or stale data stays unknown.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className='csm-filters'>
            <label>
              <span>{t('Group filter')}</span>
              <select
                value={selectedGroupId || ''}
                onChange={(event) =>
                  changeGroup(Number(event.target.value) || 0)
                }
              >
                <option value=''>{t('All groups')}</option>
                {options.groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t('Model or channel')}</span>
              <Input
                value={modelQuery}
                onChange={(event) => {
                  setModelHash('')
                  setDraftModelHash('')
                  setModelQuery(event.target.value)
                  setPage(1)
                  setOptionPage(1)
                }}
                placeholder={t('Search model, channel, or ID')}
              />
            </label>
            <label>
              <span>{t('Model dimension')}</span>
              <select
                value={modelDimension}
                onChange={(event) =>
                  changeDimension(
                    event.target.value as 'requested' | 'upstream'
                  )
                }
              >
                <option value='requested'>{t('Requested model')}</option>
                <option value='upstream'>{t('Upstream model')}</option>
              </select>
            </label>
            {selectedGroupId ? (
              <label>
                <span>{t('Model within group')}</span>
                <select
                  value={modelHash}
                  onChange={(event) => {
                    setModelHash(event.target.value)
                    setPage(1)
                  }}
                >
                  <option value=''>{t('All models')}</option>
                  {options.models.map((item) => (
                    <option key={item.model_hash} value={item.model_hash}>
                      {item.model_name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              <span>{t('Channel filter')}</span>
              <select
                value={filterChannelId || ''}
                onChange={(event) => {
                  setFilterChannelId(Number(event.target.value) || 0)
                  setPage(1)
                }}
              >
                <option value=''>{t('All channels')}</option>
                {options.channels.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {selectedGroupId > 0 && optionTotal > 100 && (
            <div className='csm-pagination'>
              <Button
                disabled={optionPage <= 1}
                onClick={() => {
                  setModelHash('')
                  setDraftModelHash('')
                  setPage(1)
                  setOptionPage((p) => p - 1)
                }}
              >
                {t('Previous')}
              </Button>
              <span>
                {t('Model')} · {optionPage} /{' '}
                {Math.max(1, Math.ceil(optionTotal / 100))}
              </span>
              <Button
                disabled={optionPage * 100 >= optionTotal}
                onClick={() => {
                  setModelHash('')
                  setDraftModelHash('')
                  setPage(1)
                  setOptionPage((p) => p + 1)
                }}
              >
                {t('Next')}
              </Button>
            </div>
          )}
          <div className='csm-window'>
            {t('Window: {{start}} – {{end}}', {
              start: data?.window_start
                ? new Date(data.window_start * 1000).toLocaleString()
                : '—',
              end: data?.window_end
                ? new Date(data.window_end * 1000).toLocaleString()
                : '—',
            })}{' '}
            ·{' '}
            {t('Updated {{time}}', {
              time: data?.updated_at
                ? new Date(data.updated_at * 1000).toLocaleString()
                : '—',
            })}
          </div>
          <div className='csm-table-wrap'>
            <Table className='csm-table'>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Group / channel')}</TableHead>
                  <TableHead>{t('Model')}</TableHead>
                  <TableHead>{t('First-token wait')}</TableHead>
                  <TableHead>{t('Output speed')}</TableHead>
                  <TableHead>{t('Effective samples')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!configError && !error && loading && (
                  <TableRow>
                    <TableCell colSpan={5}>
                      {t('Loading channel speed data')}
                    </TableCell>
                  </TableRow>
                )}
                {showRows && visibleItems.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5}>
                      {t('No channel speed data in this window')}
                    </TableCell>
                  </TableRow>
                )}
                {showRows &&
                  visibleItems.map((item) => {
                    const speed = item.stream
                      ? item.stream_tps
                      : item.nonstream_tps
                    const speedToneValue = speedTone(
                      speed,
                      config,
                      item.speed_sample_sufficient,
                      data?.reliable ?? false
                    )
                    const ttftToneValue = ttftTone(
                      item.avg_ttft_ms,
                      config,
                      item.ttft_sample_sufficient,
                      data?.reliable ?? false
                    )
                    return (
                      <TableRow
                        key={`${item.group}-${item.model_hash}-${item.channel_id}-${item.stream}`}
                      >
                        <TableCell>
                          <strong>
                            {item.channel_name || `#${item.channel_id}`}
                          </strong>
                          <div className='csm-sub'>
                            {item.group_name} · #{item.channel_id}
                          </div>
                        </TableCell>
                        <TableCell>
                          {item.model_name}
                          <div className='csm-sub'>
                            {item.stream ? t('Streaming') : t('Non-streaming')}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className={toneClass(ttftToneValue)}>
                            {item.stream
                              ? formatMetric(
                                  item.avg_ttft_ms === null
                                    ? null
                                    : item.avg_ttft_ms / 1000,
                                  's',
                                  2
                                )
                              : t('Not measured for non-streaming')}
                          </div>
                          {item.stream && (
                            <div className='csm-sub'>
                              {toneLabel(
                                ttftToneValue,
                                'ttft',
                                item.avg_ttft_ms,
                                t
                              )}{' '}
                              ·{' '}
                              {t('{{count}} valid samples', {
                                count: item.ttft_sample_count,
                              })}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className={toneClass(speedToneValue)}>
                            {formatMetric(
                              speed,
                              item.stream
                                ? 'token/s'
                                : t('token/s · end-to-end'),
                              1
                            )}
                          </div>
                          <div className='csm-bar'>
                            <span
                              className={`csm-bar-fill csm-${speedToneValue}`}
                              style={{
                                width:
                                  speed === null
                                    ? 0
                                    : `${Math.max(2, Math.min(100, (speed / Math.max(config.output_speed_green_deep * 1.5, 1)) * 100))}%`,
                              }}
                            />
                          </div>
                          <div className='csm-sub'>
                            {toneLabel(speedToneValue, 'speed', speed, t)} ·{' '}
                            {t('{{count}} valid samples', {
                              count: item.generation_sample_count,
                            })}
                          </div>
                        </TableCell>
                        <TableCell>
                          {t('Generation {{samples}} / {{candidates}}', {
                            samples: item.generation_sample_count,
                            candidates: item.generation_candidate_count,
                          })}
                          <div className='csm-sub'>
                            {t('First-token samples: {{count}}', {
                              count: item.ttft_sample_count,
                            })}
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
              </TableBody>
            </Table>
          </div>
          <div className='csm-pagination'>
            <Button
              variant='outline'
              size='sm'
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              {t('Previous')}
            </Button>
            <span>
              {t('Page {{page}} · {{total}} rows', {
                page,
                total: data?.total ?? 0,
              })}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={page * 100 >= (data?.total ?? 0)}
              onClick={() => setPage((value) => value + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        </CardContent>
      </Card>
      {config.can_edit ? (
        <Card className='csm-module'>
          <CardHeader>
            <CardTitle>{t('Speed monitor settings')}</CardTitle>
            <CardDescription>
              {t(
                'Display boundaries do not change notification thresholds. Alerting only monitors and sends notifications; it never disables or reroutes a channel.'
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className='space-y-5'>
            <label className='csm-enable'>
              <Switch
                checked={config.enabled}
                onCheckedChange={(checked) =>
                  setConfig((current) => ({ ...current, enabled: checked }))
                }
              />
              <span>{t('Enable persistent channel speed alerts')}</span>
            </label>
            <section className='csm-config-block'>
              <h3>{t('Output speed color boundaries · token/s')}</h3>
              <div className='csm-number-grid'>
                {(
                  [
                    ['output_speed_red_yellow', 'Red / yellow'],
                    ['output_speed_yellow_green', 'Yellow / green'],
                    ['output_speed_green_deep', 'Green / deep green'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key}>
                    <span>{t(label)}</span>
                    <Input
                      type='number'
                      min='0'
                      step='any'
                      value={Number.isFinite(config[key]) ? config[key] : ''}
                      onChange={(event) => {
                        const raw = event.target.value
                        setConfig((current) => ({
                          ...current,
                          [key]: raw.trim() ? Number(raw) : Number.NaN,
                        }))
                      }}
                    />
                  </label>
                ))}
              </div>
            </section>
            <section className='csm-config-block'>
              <h3>{t('First-token wait color boundaries · seconds')}</h3>
              <div className='csm-number-grid'>
                {(
                  [
                    ['ttft_deep_green_seconds', 'Deep green / green'],
                    ['ttft_green_yellow_seconds', 'Green / yellow'],
                    ['ttft_yellow_red_seconds', 'Yellow / red'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key}>
                    <span>{t(label)}</span>
                    <Input
                      type='number'
                      min='0'
                      step='any'
                      value={Number.isFinite(config[key]) ? config[key] : ''}
                      onChange={(event) => {
                        const raw = event.target.value
                        setConfig((current) => ({
                          ...current,
                          [key]: raw.trim() ? Number(raw) : Number.NaN,
                        }))
                      }}
                    />
                  </label>
                ))}
              </div>
            </section>
            <section className='csm-config-block'>
              <h3>{t('Notification thresholds')}</h3>
              <div className='csm-number-grid'>
                <label>
                  <span>{t('Output speed below · token/s')}</span>
                  <Input
                    type='number'
                    min='0'
                    step='any'
                    value={
                      Number.isFinite(config.alert_output_speed_below)
                        ? config.alert_output_speed_below
                        : ''
                    }
                    onChange={(event) => {
                      const raw = event.target.value
                      setConfig((current) => ({
                        ...current,
                        alert_output_speed_below: raw.trim()
                          ? Number(raw)
                          : Number.NaN,
                      }))
                    }}
                  />
                </label>
                <label>
                  <span>{t('First-token wait above · seconds')}</span>
                  <Input
                    type='number'
                    min='0'
                    step='any'
                    value={
                      Number.isFinite(config.alert_ttft_above_seconds)
                        ? config.alert_ttft_above_seconds
                        : ''
                    }
                    onChange={(event) => {
                      const raw = event.target.value
                      setConfig((current) => ({
                        ...current,
                        alert_ttft_above_seconds: raw.trim()
                          ? Number(raw)
                          : Number.NaN,
                      }))
                    }}
                  />
                </label>
                <label>
                  <span>{t('Mean window · minutes')}</span>
                  <Input
                    type='number'
                    min='1'
                    value={
                      Number.isFinite(config.alert_window_minutes)
                        ? config.alert_window_minutes
                        : ''
                    }
                    onChange={(event) => {
                      const raw = event.target.value
                      setConfig((current) => ({
                        ...current,
                        alert_window_minutes: raw.trim()
                          ? Number(raw)
                          : Number.NaN,
                      }))
                    }}
                  />
                </label>
                <label>
                  <span>{t('Sustain duration · minutes')}</span>
                  <Input
                    type='number'
                    min='1'
                    value={
                      Number.isFinite(config.alert_sustain_minutes)
                        ? config.alert_sustain_minutes
                        : ''
                    }
                    onChange={(event) => {
                      const raw = event.target.value
                      setConfig((current) => ({
                        ...current,
                        alert_sustain_minutes: raw.trim()
                          ? Number(raw)
                          : Number.NaN,
                      }))
                    }}
                  />
                </label>
                <label>
                  <span>{t('Minimum samples')}</span>
                  <Input
                    type='number'
                    min='1'
                    value={
                      Number.isFinite(config.alert_minimum_samples)
                        ? config.alert_minimum_samples
                        : ''
                    }
                    onChange={(event) => {
                      const raw = event.target.value
                      setConfig((current) => ({
                        ...current,
                        alert_minimum_samples: raw.trim()
                          ? Number(raw)
                          : Number.NaN,
                      }))
                    }}
                  />
                </label>
                <label>
                  <span>{t('Repeat notification cooldown · minutes')}</span>
                  <Input
                    type='number'
                    min='1'
                    value={
                      Number.isFinite(config.alert_cooldown_minutes)
                        ? config.alert_cooldown_minutes
                        : ''
                    }
                    onChange={(event) => {
                      const raw = event.target.value
                      setConfig((current) => ({
                        ...current,
                        alert_cooldown_minutes: raw.trim()
                          ? Number(raw)
                          : Number.NaN,
                      }))
                    }}
                  />
                </label>
              </div>
            </section>
            <section className='csm-config-block'>
              <h3>{t('Monitoring coverage')}</h3>
              <div className='csm-number-grid'>
                <label>
                  <span>{t('Scope type')}</span>
                  <select
                    value={draftScopeType}
                    onChange={(event) =>
                      setDraftScopeType(
                        event.target.value as MonitorScope['type']
                      )
                    }
                  >
                    <option value='all'>{t('All groups')}</option>
                    <option value='group'>{t('Group')}</option>
                    <option value='model'>{t('Model in a group')}</option>
                    <option value='channel'>{t('Channel in a group')}</option>
                  </select>
                </label>
                <label>
                  <span>{t('Group')}</span>
                  <select
                    value={selectedGroupId || ''}
                    onChange={(event) =>
                      changeGroup(Number(event.target.value) || 0)
                    }
                  >
                    <option value=''>{t('Select a group')}</option>
                    {options.groups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                </label>
                {draftScopeType === 'model' ? (
                  <>
                    <label>
                      <span>{t('Model dimension')}</span>
                      <select
                        value={modelDimension}
                        onChange={(event) =>
                          changeDimension(
                            event.target.value as 'requested' | 'upstream'
                          )
                        }
                      >
                        <option value='requested'>
                          {t('Requested model')}
                        </option>
                        <option value='upstream'>{t('Upstream model')}</option>
                      </select>
                    </label>
                    <label>
                      <span>{t('Model')}</span>
                      <select
                        value={draftModelHash}
                        onChange={(event) =>
                          setDraftModelHash(event.target.value)
                        }
                      >
                        <option value=''>{t('Select a model')}</option>
                        {options.models.map((option) => (
                          <option
                            key={option.model_hash}
                            value={option.model_hash}
                          >
                            {option.model_name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : null}
                {draftScopeType === 'channel' ? (
                  <label>
                    <span>{t('Channel')}</span>
                    <select
                      value={draftChannelId}
                      onChange={(event) =>
                        setDraftChannelId(event.target.value)
                      }
                    >
                      <option value=''>{t('Select a channel')}</option>
                      {options.channels.map((channel) => (
                        <option key={channel.id} value={channel.id}>
                          {channel.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <Button type='button' variant='outline' onClick={addScope}>
                  {t('Add monitoring scope')}
                </Button>
              </div>
              <ul className='csm-scope-list'>
                {scopes.map((scope, index) => (
                  <li
                    key={`${scope.type}-${scope.group_id}-${scope.model_hash}-${scope.channel_id}`}
                  >
                    {scope.type !== 'all' &&
                      `${scope.group_name || t('Unknown')} · `}
                    {scope.type === 'model' && scope.model_name}
                    {scope.type === 'channel' && scope.channel_name}
                    {(scope.type === 'group' || scope.type === 'all') &&
                      scopeLabels[scope.type]}
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      aria-label={t('Remove monitoring scope')}
                      onClick={() =>
                        setScopes((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index)
                        )
                      }
                    >
                      {t('Remove')}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
            <Button onClick={save} disabled={saving}>
              {saving ? t('Saving') : t('Save speed monitor settings')}
            </Button>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
