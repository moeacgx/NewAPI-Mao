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
import { Clock3, Cloud, RefreshCw, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CleanupSettings } from './cleanup'
import { Metric, Notice, useDisplay } from './display'
import { HostContext, useDatabaseHost, type DatabaseHost, type Tab } from './host'
import { History, Overview } from './overview'
import { BackupSettings, useDraft } from './settings'
import { useDatabase, type DatabaseState } from './use-database'

import './style.css'

function Status(props: { db: DatabaseState }) {
  const { t } = useTranslation()
  const { Card, Button } = useDatabaseHost()
  const format = useDisplay()
  const db = props.db
  const config = db.config.data
  const status = db.status.data
  const lag = status?.last_success ? Math.max(0, Date.now() - status.last_success * 1000) : -1
  const jobNames = {
    backup: t('Backing up'),
    verify: t('Verifying backup'),
    cleanup: t('Cleaning...'),
    compact: t('Compacting database'),
    restore: t('Restoring database'),
  }
  return (
    <Card>
      <div className='dbm-between'>
        <div className='dbm-row'>
          {config && (
            <>
              <span className='dbm-state' data-enabled={config.enabled}>
                {t('Automatic backup')} · {config.enabled ? t('Enabled') : t('Disabled')}
              </span>
              <span className='dbm-state' data-enabled={config.cleanup_enabled}>
                {t('Automatic cleanup')} · {config.cleanup_enabled ? t('Enabled') : t('Disabled')}
              </span>
            </>
          )}
          {db.config.loading && <Notice loading>{t('Loading...')}</Notice>}
        </div>
        <Button disabled={db.busy} onClick={db.refresh}>
          <RefreshCw size={15} aria-hidden />{t('Refresh')}
        </Button>
      </div>
      {status && (
        <div className='dbm-metrics'>
          <Metric icon={Cloud} label={t('Last successful backup')}>{format.time(status.last_success)}</Metric>
          <Metric icon={Clock3} label={t('Backup lag')} warning={config?.enabled && lag > 300000}>
            {format.duration(lag)}
          </Metric>
          <Metric icon={TriangleAlert} label={t('Consecutive failures')} warning={status.failures > 0}>
            {format.count(status.failures)}
          </Metric>
        </div>
      )}
      {!!status?.last_attempt && (
        <p className='dbm-muted'>{t('Last backup attempt')} · {format.time(status.last_attempt)}</p>
      )}
      {db.task && <Notice loading>{jobNames[db.task.job]} · {db.task.id}</Notice>}
      {!db.task && db.running && <Notice loading>{t('Backing up')}</Notice>}
      {!db.task && status?.restore_status && <Notice loading>{t('Restoring database')}</Notice>}
      {!db.task && db.busy && !db.config.loading && <Notice loading>{t('Processing...')}</Notice>}
      {db.config.error && <Notice error>{db.config.error}</Notice>}
      {db.status.error && <Notice error>{db.status.error}</Notice>}
      {status?.error && <Notice error>{t('Automatic backup')} · {status.error}</Notice>}
      {db.error && db.error !== status?.error && <Notice error>{db.error}</Notice>}
    </Card>
  )
}

function DatabasePage() {
  const { t } = useTranslation()
  const { Tabs } = useDatabaseHost()
  const [tab, setTab] = useState<Tab>('overview')
  const db = useDatabase(tab)
  const config = db.config.data
  const backup = useDraft(config)
  const cleanup = useDraft(config)
  return (
    <div className='database-management dbm-stack'>
      <Status db={db} />
      <Tabs
        label={t('Database management')}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'overview', label: t('Overview') },
          { value: 'backup', label: t('Automatic backup') },
          { value: 'history', label: t('Backup history') },
          { value: 'cleanup', label: t('Automatic cleanup') },
        ]}
      >
        <div className='dbm-stack'>
          {tab === 'overview' && <Overview stats={db.stats} />}
          {tab === 'backup' && config && (
            <BackupSettings db={db} config={config} draft={backup} openHistory={() => setTab('history')} />
          )}
          {tab === 'history' && config && <History db={db} />}
          {tab === 'cleanup' && config && <CleanupSettings db={db} config={config} draft={cleanup} />}
        </div>
      </Tabs>
    </div>
  )
}

export function DatabaseManagement(props: { host: DatabaseHost }) {
  return (
    <HostContext.Provider value={props.host}>
      <DatabasePage />
    </HostContext.Provider>
  )
}
