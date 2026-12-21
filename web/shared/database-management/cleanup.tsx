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
import { CalendarClock, Clock3, Eraser, HardDrive, ScanSearch, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Metric, Notice, useDisplay } from './display'
import { useDatabaseHost } from './host'
import { NumberFields, type SettingsProps } from './settings'

export function CleanupSettings(props: SettingsProps) {
  const { t } = useTranslation()
  const { Card, Switch, Button, Table, Confirm } = useDatabaseHost()
  const format = useDisplay()
  const { config, db, draft } = props
  const preview = draft.dirty ? undefined : db.preview
  const [confirmation, setConfirmation] = useState<{ action: 'enable' | 'once'; preview: typeof preview }>()
  const [confirmCompact, setConfirmCompact] = useState(false)
  const confirm = confirmation?.preview === preview ? confirmation?.action : undefined
  const values = draft.values
  if (!values) return null
  const status = db.status.data
  const cleanupActive = status?.cleanup_status === 'pending' || status?.cleanup_status === 'running' || db.task?.job === 'cleanup'
  const compactActive = status?.compact_status === 'pending' || status?.compact_status === 'running' || db.task?.job === 'compact'
  const maintenanceActive = cleanupActive || compactActive
  const compactSupported = status?.compact_supported === true
  const schedule = t('The first cleanup runs on the next scheduler check. Each subsequent run starts one hour after the previous run finishes.')
  const enable = t('Enable automatic cleanup')
  const once = t('Clean up once')
  const deletion = t('The saved rules currently match {{rows}} rows in the source database. Deletion is permanent.', {
    rows: format.count(preview?.total),
  })
  const categories: Record<string, string> = {
    logs: t('Logs'),
    tasks: t('Completed tasks'),
    midjourneys: 'Midjourney',
    quota_data: t('Usage summaries'),
    user_ip_records: t('IP records'),
  }
  return (
    <>
      <Card>
        <div className='dbm-between'>
          <div className='dbm-row'>
            <h3>{t('Automatic cleanup')}</h3>
            <span className='dbm-state' data-enabled={config.cleanup_enabled} role='status'>
              {config.cleanup_enabled ? t('Enabled') : t('Disabled')}
            </span>
          </div>
          <Switch
            label={t('Automatic cleanup')}
            checked={config.cleanup_enabled}
            disabled={db.busy || (!config.cleanup_enabled && (!preview || maintenanceActive))}
            onChange={(enabled) => {
              if (enabled) setConfirmation({ action: 'enable', preview })
              else void db.save({ ...config, cleanup_enabled: false })
            }}
          />
        </div>
        <div className='dbm-metrics'>
          <Metric icon={CalendarClock} label={t('Last cleanup')}>{format.time(status?.last_cleanup)}</Metric>
          <Metric icon={Eraser} label={t('Rows deleted')}>
            {status?.last_cleanup ? format.count(status.last_deleted) : '—'}
          </Metric>
          {config.cleanup_enabled && !cleanupActive && (
            <Metric icon={Clock3} label={t('Next cleanup')}>
              {status?.cleanup_status === 'waiting' ? t('Waiting for scheduler') : format.time(status?.next_cleanup_at)}
            </Metric>
          )}
        </div>
        {cleanupActive && <Notice loading>{status?.cleanup_status === 'pending' ? t('Queued') : t('Cleaning...')}</Notice>}
        {config.cleanup_enabled && <p className='dbm-muted'>{schedule}</p>}
        {status?.cleanup_error && <Notice error>{status.cleanup_error}</Notice>}
      </Card>
      <Card>
        <div className='dbm-between'>
          <h3>{t('Online space reclaim')}</h3>
          <Button
            disabled={db.busy || maintenanceActive || !compactSupported}
            onClick={() => setConfirmCompact(true)}
          >
            <HardDrive size={16} aria-hidden />{t('Compact online')}
          </Button>
        </div>
        <div className='dbm-metrics'>
          <Metric icon={HardDrive} label={t('Last online compact')}>{format.time(status?.last_compact)}</Metric>
          <Metric icon={Eraser} label={t('Space reclaimed')}>
            {status?.last_compact ? format.bytes(status.last_compacted ?? -1) : '—'}
          </Metric>
        </div>
        {compactActive && <Notice loading>{status?.compact_status === 'pending' ? t('Queued') : t('Compacting...')}</Notice>}
        {!compactActive && status?.compact_error && <Notice error>{status.compact_error}</Notice>}
        <p className='dbm-muted'>
          {compactSupported
            ? t('Uses pg_repack to rebuild tables with minimal locks, so the service stays online. Runs automatically after cleanup at most once every 24 hours on PostgreSQL.')
            : t('Online compaction currently supports PostgreSQL only.')}
        </p>
        {compactSupported && (
          <p className='dbm-muted'>
            {t('Online compaction requires the pg_repack extension in PostgreSQL and the pg_repack client in the application image.')}
          </p>
        )}
      </Card>
      <Card>
        <h3>{t('Source database retention (days)')}</h3>
        <p className='dbm-muted'>
          {t('Only usage, login and error logs expire. Payments, refunds, admin audits and unsettled tasks are protected.')}
        </p>
        {config.cleanup_enabled && <p className='dbm-muted'>{t('Turn off automatic cleanup to edit retention periods.')}</p>}
        <NumberFields
          draft={draft}
          disabled={db.busy || maintenanceActive || config.cleanup_enabled}
          onEdit={db.clearPreview}
          fields={[
            ['log_days', categories.logs],
            ['task_days', categories.tasks],
            ['summary_days', categories.quota_data],
            ['ip_days', categories.user_ip_records],
          ]}
        />
        <div className='dbm-between dbm-divider'>
          <h3>{t('Cleanup preview')}</h3>
          <div className='dbm-row'>
            {draft.dirty && <Button disabled={db.busy} onClick={draft.reset}>{t('Reset')}</Button>}
            <Button
              disabled={db.busy || maintenanceActive || !draft.valid}
              kind={preview ? undefined : 'primary'}
              onClick={() => db.previewCleanup(draft.dirty ? values : undefined, draft.reset)}
            >
              <ScanSearch size={16} aria-hidden />
              {draft.dirty ? t('Save and preview') : t('Preview saved rules')}
            </Button>
            {preview && !config.cleanup_enabled && (
              <Button kind='primary' disabled={db.busy || maintenanceActive} onClick={() => setConfirmation({ action: 'enable', preview })}>
                <CalendarClock size={16} aria-hidden />{enable}
              </Button>
            )}
          </div>
        </div>
        {!config.cleanup_enabled && !preview && <p className='dbm-muted'>{t('Preview the rules, then confirm to enable automatic cleanup.')}</p>}
        {db.busy && !db.task && <Notice loading>{t('Processing...')}</Notice>}
        {preview && (
          <>
            {!config.cleanup_enabled && <Notice>{schedule}</Notice>}
            <Table
              headings={[t('Category'), t('Table name'), t('Retention days'), t('Oldest eligible record'), t('Eligible rows')]}
              rows={preview.items.map((item) => ({
                key: item.name,
                cells: [categories[item.name] || '—', item.name, format.count(item.days), format.time(item.oldest_at), format.count(item.rows)],
              }))}
            />
            <div className='dbm-between dbm-divider'>
              <strong>{t('Total eligible rows: {{rows}}', { rows: format.count(preview.total) })}</strong>
              <Button
                kind='danger'
                disabled={db.busy || maintenanceActive || preview.total <= 0}
                onClick={() => setConfirmation({ action: 'once', preview })}
              >
                <Trash2 size={16} aria-hidden />{once}
              </Button>
            </div>
          </>
        )}
      </Card>
      {confirm && preview && !maintenanceActive && (
        <Confirm
          title={confirm === 'enable' ? t('Enable automatic cleanup?') : t('Confirm Cleanup')}
          description={confirm === 'enable' ? schedule + ' ' + deletion : deletion}
          confirmText={confirm === 'enable' ? enable : once}
          onCancel={() => setConfirmation(undefined)}
          onConfirm={() => {
            setConfirmation(undefined)
            if (confirm === 'once') void db.start('cleanup')
            else void db.save({ ...config, cleanup_enabled: true, preview_at: preview.preview_at })
          }}
        />
      )}
      {confirmCompact && compactSupported && !maintenanceActive && (
        <Confirm
          title={t('Compact database online?')}
          description={t('Uses pg_repack to rebuild tables with minimal locks, so the service stays online. Runs automatically after cleanup at most once every 24 hours on PostgreSQL.')}
          confirmText={t('Compact online')}
          onCancel={() => setConfirmCompact(false)}
          onConfirm={() => {
            setConfirmCompact(false)
            void db.start('compact')
          }}
        />
      )}
    </>
  )
}
