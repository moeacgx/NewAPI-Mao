/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import {
  Alert02Icon,
  Analytics01Icon,
  ChartRelationshipIcon,
  RefreshIcon,
  Router01Icon,
  TestTube01Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api } from '@/lib/api'

import { ImpactExplorer } from '../../../shared/channel-impact'
import { createAnalyticsParams, getAnalyticsFilters } from './api'
import { FilterBar } from './filter-bar'
import { HealthSummary, ModelRankings } from './health-summary'
import { defaultFilters } from './insight-window'
import { OverviewView } from './overview-view'
import { ProbeView } from './probe-view'
import { SpeedMonitorView } from './speed-monitor-view'
import type {
  AnalyticsFilters,
  ChannelDrill,
  HealthLevel,
  HealthWindow,
} from './types'
import { formatDateTime } from './utils'

type View =
  | 'overview'
  | 'models'
  | 'issues'
  | 'errors'
  | 'failures'
  | 'operations'
  | 'probe'
  | 'speed'

function sourceScrollState() {
  let node = document.activeElement?.parentElement as HTMLElement | null
  while (node && node !== document.body) {
    const style = getComputedStyle(node)
    if (
      node.scrollHeight > node.clientHeight &&
      /(auto|scroll)/.test(style.overflowY)
    ) {
      return { node, top: node.scrollTop }
    }
    node = node.parentElement
  }
  return { node: null, top: window.scrollY }
}

async function loadImpact(url: string, signal: AbortSignal) {
  const response = await api.get(url, {
    signal,
    disableDuplicate: true,
    skipErrorHandler: true,
  })
  return response.data
}

export function ChannelObservability() {
  const { t } = useTranslation()
  const [view, setView] = useState<View>('overview')
  const [filters, setFilters] = useState<AnalyticsFilters>(defaultFilters)
  const [refreshKey, setRefreshKey] = useState(0)
  const [returnContext, setReturnContext] = useState<{
    view: View
    filters: AnalyticsFilters
    dimension: string
    health?: { level: HealthLevel; window: HealthWindow; scope: string }
    scroll: { node: HTMLElement | null; top: number }
    focus: HTMLElement | null
  } | null>(null)
  const filtersQuery = useQuery({
    queryKey: ['channel-observability', 'filters', refreshKey],
    queryFn: getAnalyticsFilters,
    staleTime: 30_000,
  })
  const reset = () => setFilters(defaultFilters())
  const refresh = () => {
    setFilters((current) => ({ ...current }))
    setRefreshKey((value) => value + 1)
  }
  const sourceFilters = returnContext?.filters ?? filters
  const drillChannel: ChannelDrill = (channelId, context) => {
    if (!channelId || !context.group || !context.modelHash) return
    const scroll = sourceScrollState()
    setReturnContext({
      view,
      filters,
      dimension: context.dimension,
      scroll,
      focus: document.activeElement as HTMLElement | null,
    })
    setFilters((current) => ({
      ...current,
      channelId: String(channelId),
      group: context?.group || current.group,
      [`${context.dimension}ModelHash`]: context.modelHash,
      stream: String(context.stream),
      ...(context.start &&
        context.end && {
          range: 'custom' as const,
          customStart: context.start,
          customEnd: context.end,
        }),
    }))
    setView('failures')
  }
  const returnToSource = () => {
    if (!returnContext) return
    setFilters(returnContext.filters)
    setView(returnContext.view)
    requestAnimationFrame(() => {
      if (returnContext.scroll.node?.isConnected) {
        returnContext.scroll.node.scrollTop = returnContext.scroll.top
      } else window.scrollTo(0, returnContext.scroll.top)
      returnContext.focus?.focus({ preventScroll: true })
    })
    setReturnContext(null)
  }
  const openHealth = (
    level: HealthLevel,
    window: HealthWindow,
    channelId?: number
  ) => {
    setReturnContext({
      view,
      filters,
      dimension: 'requested',
      health: {
        level,
        window,
        scope: createAnalyticsParams(
          filters,
          {},
          {
            omitWindow: true,
            includeStatus: false,
            includeOutcome: false,
          }
        ).toString(),
      },
      scroll: sourceScrollState(),
      focus: document.activeElement as HTMLElement | null,
    })
    if (channelId) setFilters({ ...filters, channelId: String(channelId) })
    setView('models')
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const tabs: Array<{
    value: View
    label: string
    icon: typeof Analytics01Icon
  }> = [
    { value: 'overview', label: t('Health overview'), icon: Analytics01Icon },
    {
      value: 'models',
      label: t('Models and channels'),
      icon: Router01Icon,
    },
    { value: 'issues', label: t('Failure analysis'), icon: Alert02Icon },
    { value: 'errors', label: t('Error statistics'), icon: Alert02Icon },
    {
      value: 'failures',
      label: t('Raw failures'),
      icon: Alert02Icon,
    },
    {
      value: 'operations',
      label: t('Operations matrix'),
      icon: ChartRelationshipIcon,
    },
    { value: 'probe', label: t('Active probes'), icon: TestTube01Icon },
    { value: 'speed', label: t('Speed monitor'), icon: Router01Icon },
  ]

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('Channel Observability')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {filtersQuery.data?.meta.generated_at ? (
          <Badge variant='outline' className='text-xs'>
            {t('Updated {{time}}', {
              time: formatDateTime(filtersQuery.data.meta.generated_at),
            })}
          </Badge>
        ) : null}
        <Badge variant='outline' className='text-xs'>
          {t('Display timezone: {{zone}}', { zone: timeZone })}
        </Badge>
        <Button variant='outline' size='sm' onClick={refresh}>
          <HugeiconsIcon
            icon={RefreshIcon}
            strokeWidth={2}
            data-icon='inline-start'
          />
          {t('Refresh')}
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <Tabs
          value={view}
          onValueChange={(value) => {
            if (returnContext) setFilters(returnContext.filters)
            setReturnContext(null)
            setView(value as View)
          }}
          className='min-w-0'
        >
          <div className='flex min-w-0 flex-col gap-3 sm:gap-4'>
            <div className='-mx-1 max-w-full overflow-x-auto px-1 pb-1'>
              <TabsList variant='line' aria-label={t('Channel Observability')}>
                {tabs.map((tab) => (
                  <TabsTrigger key={tab.value} value={tab.value}>
                    <HugeiconsIcon
                      icon={tab.icon}
                      strokeWidth={2}
                      data-icon='inline-start'
                    />
                    {tab.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            {view !== 'models' && (
              <FilterBar
                filters={filters}
                options={filtersQuery.data}
                onChange={setFilters}
                onReset={reset}
                showResponseMode={view !== 'speed'}
              />
            )}
            {returnContext && (
              <Button variant='outline' onClick={returnToSource}>
                {t('Back to source view')}
              </Button>
            )}
            {view !== 'probe' && view !== 'models' && (
              <ImpactExplorer
                key={JSON.stringify([view, filters, refreshKey])}
                tab={view}
                range={filters.range}
                Button={Button}
                load={loadImpact}
                params={createAnalyticsParams(
                  filters,
                  {
                    model_dimension:
                      returnContext?.dimension ||
                      (filters.upstreamModelHash ? 'upstream' : 'requested'),
                  },
                  {
                    includeStatus: view === 'failures',
                    includeOutcome: view === 'failures',
                  }
                )}
              />
            )}
            <TabsContent
              value='overview'
              keepMounted={returnContext?.view === 'overview'}
            >
              <div className='flex flex-col gap-3 sm:gap-4'>
                <HealthSummary
                  filters={sourceFilters}
                  refreshKey={refreshKey}
                  onOpenHealth={openHealth}
                />
                <OverviewView
                  filters={sourceFilters}
                  refreshKey={refreshKey}
                  onReset={reset}
                />
                <ModelRankings
                  filters={sourceFilters}
                  refreshKey={refreshKey}
                  onDrillChannel={drillChannel}
                />
              </div>
            </TabsContent>
            <TabsContent value='models'>
              {view === 'models' && (
                <ImpactExplorer
                  refreshKey={refreshKey}
                  tab='models'
                  Button={Button}
                  load={loadImpact}
                  range={returnContext?.health ? filters.range : '24h'}
                  health={returnContext?.health}
                  options={filtersQuery.data}
                  params={createAnalyticsParams(
                    returnContext?.health ? filters : defaultFilters(),
                    {},
                    { includeStatus: false, includeOutcome: false }
                  )}
                />
              )}
            </TabsContent>
            <TabsContent value='issues' />
            <TabsContent value='errors' />
            <TabsContent value='failures' />
            <TabsContent value='operations' />
            <TabsContent value='probe'>
              <ProbeView filters={filters} refreshKey={refreshKey} />
            </TabsContent>
            <TabsContent value='speed'>
              <SpeedMonitorView
                key={refreshKey}
                onConfigSaved={() => setRefreshKey((value) => value + 1)}
              />
            </TabsContent>
          </div>
        </Tabs>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
