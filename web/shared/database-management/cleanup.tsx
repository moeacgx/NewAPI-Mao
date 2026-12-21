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
import { CalendarClock, Eraser, ScanSearch, Trash2 } from 'lucide-react'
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
  const [confirm, setConfirm] = useState<'enable' | 'once'>()
  const values = draft.values
  if (!values) return null
  const status = db.status.data
  const preview = draft.dirty ? undefined : db.preview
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
          <h3>{t('Automatic cleanup')}</h3>
          <Switch
            label={t('Automatic cleanup')}
            checked={config.cleanup_enabled}
            disabled={db.busy || (!config.cleanup_enabled && !preview)}
            onChange={(enabled) => {
              if (enabled) setConfirm('enable')
              else void db.save({ ...config, cleanup_enabled: false })
            }}
          />
        </div>
        <div className='dbm-metrics'>
          <Metric icon={CalendarClock} label={t('Last cleanup')}>{format.time(status?.last_cleanup)}</Metric>
          <Metric icon={Eraser} label={t('Rows deleted')}>
            {status?.last_cleanup ? format.count(status.last_deleted) : '—'}
          </Metric>
        </div>
        {status?.cleanup_error && <Notice error>{status.cleanup_error}</Notice>}
      </Card>
      <Card>
        <h3>{t('Source database retention (days)')}</h3>
        <p className='dbm-muted'>
          {t('Only usage, login and error logs expire. Payments, refunds, admin audits and unsettled tasks are protected.')}
        </p>
        <p className='dbm-muted'>
          {config.cleanup_enabled
            ? t('Turn off automatic cleanup to edit retention periods.')
            : t('Save the rules, then preview eligible rows before enabling or running cleanup.')}
        </p>
        <NumberFields
          draft={draft}
          disabled={db.busy || config.cleanup_enabled}
          onEdit={db.clearPreview}
          fields={[
            ['log_days', categories.logs],
            ['task_days', categories.tasks],
            ['summary_days', categories.quota_data],
            ['ip_days', categories.user_ip_records],
          ]}
        />
        <div className='dbm-row dbm-actions'>
          <Button disabled={db.busy || !draft.dirty} onClick={draft.reset}>{t('Reset')}</Button>
          <Button
            disabled={db.busy || !draft.valid || config.cleanup_enabled}
            kind='primary'
            onClick={() => db.save(values, draft.reset)}
          >
            {t('Save rules')}
          </Button>
        </div>
      </Card>
      <Card>
        <div className='dbm-between'>
          <h3>{t('Cleanup preview')}</h3>
          <Button disabled={db.busy || draft.dirty} onClick={db.previewCleanup}>
            <ScanSearch size={16} aria-hidden />{t('Preview saved rules')}
          </Button>
        </div>
        {draft.dirty && <Notice>{t('Save your changes to preview these rules.')}</Notice>}
        {preview && (
          <>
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
                disabled={db.busy || preview.total <= 0}
                onClick={() => setConfirm('once')}
              >
                <Trash2 size={16} aria-hidden />{t('Clean up now')}
              </Button>
            </div>
          </>
        )}
      </Card>
      {confirm && preview && (
        <Confirm
          title={confirm === 'enable' ? t('Enable automatic cleanup?') : t('Confirm Cleanup')}
          description={t('The saved rules currently match {{rows}} rows in the source database. Deletion is permanent.', {
            rows: format.count(preview.total),
          })}
          onCancel={() => setConfirm(undefined)}
          onConfirm={() => {
            setConfirm(undefined)
            if (confirm === 'once') void db.start('cleanup')
            else void db.save({ ...config, cleanup_enabled: true, preview_at: preview.preview_at })
          }}
        />
      )}
    </>
  )
}
