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

import { getAnalyticsFilters } from './api'
import { ErrorsView } from './errors-view'
import { FailuresView } from './failures-view'
import { FilterBar } from './filter-bar'
import { HealthSummary, ModelRankings } from './health-summary'
import { defaultFilters } from './insight-window'
import { IssuesView } from './issues-view'
import { ModelsView, type HealthFilter } from './models-view'
import { OverviewView } from './overview-view'
import { ProbeView } from './probe-view'
import { StabilityView } from './stability-view'
import { SpeedMonitorView } from './speed-monitor-view'
import type { AnalyticsFilters, HealthLevel } from './types'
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

function healthFilterForLevel(level: HealthLevel): HealthFilter {
  if (level === 'abnormal' || level === 'attention') return level
  return ''
}

export function ChannelObservability() {
  const { t } = useTranslation()
  const [view, setView] = useState<View>('overview')
  const [filters, setFilters] = useState<AnalyticsFilters>(defaultFilters)
  const [modelsHealth, setModelsHealth] = useState<HealthFilter>('')
  const [refreshKey, setRefreshKey] = useState(0)
  const filtersQuery = useQuery({
    queryKey: ['channel-observability', 'filters', refreshKey],
    queryFn: getAnalyticsFilters,
    staleTime: 30_000,
  })
  const reset = () => setFilters(defaultFilters())
  const groupName =
    filtersQuery.data?.groups.find((group) => group.code === filters.group)
      ?.name ?? ''
  const timeZone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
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

  const drillChannel = (channelId: number) => {
    setFilters((current) => ({ ...current, channelId: String(channelId) }))
    setView('errors')
  }
  const openHealth = (level: HealthLevel) => {
    setModelsHealth(healthFilterForLevel(level))
    setView('models')
  }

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
        <Button
          variant='outline'
          size='sm'
          onClick={() => setRefreshKey((value) => value + 1)}
        >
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
          onValueChange={(value) => setView(value as View)}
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
            <FilterBar
              filters={filters}
              options={filtersQuery.data}
              onChange={setFilters}
              onReset={reset}
            />
            <TabsContent value='overview'>
              <div className='flex flex-col gap-3 sm:gap-4'>
                <HealthSummary
                  filters={filters}
                  refreshKey={refreshKey}
                  onOpenHealth={openHealth}
                />
                <OverviewView
                  filters={filters}
                  refreshKey={refreshKey}
                  onReset={reset}
                />
                <ModelRankings
                  filters={filters}
                  refreshKey={refreshKey}
                  onDrillChannel={drillChannel}
                />
              </div>
            </TabsContent>
            <TabsContent value='models'>
              <ModelsView
                filters={filters}
                refreshKey={refreshKey}
                groupName={groupName}
                healthFilter={modelsHealth}
                onHealthFilterChange={setModelsHealth}
                onReset={reset}
                onDrillChannel={drillChannel}
              />
            </TabsContent>
            <TabsContent value='issues'>
              <IssuesView
                filters={filters}
                refreshKey={refreshKey}
                groupName={groupName}
                onReset={reset}
                onDrillChannel={drillChannel}
              />
            </TabsContent>
            <TabsContent value='errors'>
              <ErrorsView
                filters={filters}
                refreshKey={refreshKey}
                groupName={groupName}
                onReset={reset}
                onDrillChannel={drillChannel}
              />
            </TabsContent>
            <TabsContent value='failures'>
              <FailuresView
                filters={filters}
                refreshKey={refreshKey}
                onReset={reset}
              />
            </TabsContent>
            <TabsContent value='operations'>
              <StabilityView
                filters={filters}
                refreshKey={refreshKey}
                retentionDays={filtersQuery.data?.meta.retention_days}
                initialDimension='group_channel_model'
                onReset={reset}
              />
            </TabsContent>
            <TabsContent value='probe'>
              <ProbeView filters={filters} refreshKey={refreshKey} />
            </TabsContent>
            <TabsContent value='speed'>
              <SpeedMonitorView key={refreshKey} />
            </TabsContent>
          </div>
        </Tabs>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
