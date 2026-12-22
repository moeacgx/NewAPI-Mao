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
import { Database, HardDrive, Layers, ShieldCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Metric, Notice, PagedTable, useDisplay } from './display'
import { useDatabaseHost } from './host'
import type { DatabaseState } from './use-database'

export function Overview(props: { stats: DatabaseState['stats'] }) {
  const { t } = useTranslation()
  const { Card, Field } = useDatabaseHost()
  const format = useDisplay()
  const [filter, setFilter] = useState('')
  const { data, error, loading } = props.stats
  const tables = useMemo(
    () => {
      const databases: Record<string, string> = { main: t('Main database'), log: t('Log database') }
      return [...(data?.tables || [])]
        .sort((a, b) => b.bytes - a.bytes)
        .map((row, index) => ({
          ...row,
          rank: row.bytes >= 0 ? index + 1 : '—',
          databaseName: databases[row.database] || row.database,
        }))
    },
    [data, t]
  )
  const query = filter.trim().toLowerCase()
  const matches = tables.filter((row) =>
    [row.database, row.databaseName, row.name].some((value) => value.toLowerCase().includes(query))
  )
  const indexBytes = tables.some((row) => !(row.index_bytes >= 0))
    ? -1
    : tables.reduce((sum, row) => sum + row.index_bytes, 0)

  return (
    <Card>
      {error && <Notice error>{error}</Notice>}
      {loading && <Notice loading>{t('Loading...')}</Notice>}
      {data && (
        <>
          <div className='dbm-metrics'>
            <Metric icon={HardDrive} label={t('Total storage')}>{format.bytes(data.total_bytes)}</Metric>
            <Metric icon={Layers} label={t('Index size')}>{format.bytes(indexBytes)}</Metric>
            <Metric icon={Database} label={t('Tables')}>{format.count(tables.length)}</Metric>
          </div>
          <div className='dbm-between dbm-divider'>
            <h3>{t('Tables by size')}</h3>
            <div className='dbm-search'>
              <Field label={t('Filter by database or table')} value={filter} onChange={setFilter} />
            </div>
          </div>
          <PagedTable
            key={query}
            data={matches}
            headings={[
              t('Rank'), t('Database'), t('Table name'), t('Storage used'),
              t('Share of total'), t('Index size'), t('Rows'),
            ]}
            row={(row) => {
              const ratio = data.total_bytes > 0 && row.bytes >= 0 ? row.bytes / data.total_bytes : -1
              return {
                key: row.database + '.' + row.name,
                cells: [
                  row.rank,
                  row.databaseName,
                  <strong className='dbm-name'>{row.name}</strong>,
                  format.bytes(row.bytes),
                  ratio >= 0 ? (
                    <div className='dbm-share'>
                      <span aria-hidden><i style={{ width: Math.min(ratio * 100, 100) + '%' }} /></span>
                      {format.percent(ratio)}
                    </div>
                  ) : '—',
                  format.bytes(row.index_bytes),
                  format.count(row.rows),
                ],
              }
            }}
          />
          <p className='dbm-muted'>{t('Table sizes include indexes. Row counts are estimates. A dash indicates unavailable data.')}</p>
        </>
      )}
    </Card>
  )
}

export function History(props: { db: DatabaseState }) {
  const { t } = useTranslation()
  const { Card, Button, Confirm } = useDatabaseHost()
  const format = useDisplay()
  const db = props.db
  const [pendingRestore, setPendingRestore] = useState<{ version: string }>()
  const { data, error, loading } = db.history
  const restoreBlocked =
    db.busy || db.running || !!db.status.data?.cleanup_status ||
    !!db.status.data?.compact_status || !!db.status.data?.restore_status
  const sorted = useMemo(
    () => [...(data || [])].sort((a, b) => b.created_at - a.created_at),
    [data]
  )
  return (
    <>
      <Card>
      <h3>{t('Backup history')}</h3>
      {!db.config.data?.has_credentials && <Notice>{t('Configure R2 before backing up.')}</Notice>}
      {db.status.data && !db.status.data.restore_supported && (
        <Notice>{t('Online restore is only available for a single PostgreSQL database.')}</Notice>
      )}
      {error && <Notice error>{error}</Notice>}
      {loading && <Notice loading>{t('Loading...')}</Notice>}
      {data && (
        <>
          <p className='dbm-muted'>{t('Snapshot times can differ from the backup time. Times are local.')}</p>
          <PagedTable
            data={sorted}
            headings={[
              t('Backup time'), t('Log snapshot'), t('Usage snapshot'), t('Daily snapshot'),
              t('Uploaded'), t('Duration'), t('Rows'), t('Verification'),
            ]}
            row={(entry) => ({
              key: entry.version,
              cells: [
                <div>
                  <strong>{format.time(entry.created_at)}</strong>
                  <code className='dbm-version'>{entry.version}</code>
                </div>,
                format.time(entry.log_at),
                format.time(entry.usage_at),
                format.time(entry.daily_at),
                format.bytes(entry.uploaded_bytes),
                format.duration(entry.duration_ms),
                format.count(entry.rows),
                <div className='dbm-row'>
                  {db.status.data?.verified_version === entry.version && (
                    <span className='dbm-good'><ShieldCheck size={15} aria-hidden />{t('Verified')}</span>
                  )}
                  <Button disabled={db.busy || db.running || restoreBlocked} onClick={() => db.start('verify', entry.version)}>
                    {t('Verify backup')}
                  </Button>
                  {db.status.data?.restore_supported && (
                    <Button
                      kind='danger'
                      disabled={restoreBlocked || !db.config.data?.has_credentials}
                      onClick={() => setPendingRestore({ version: entry.version })}
                    >
                      {t('Restore backup')}
                    </Button>
                  )}
                </div>,
              ],
            })}
          />
        </>
      )}
      </Card>
      {pendingRestore && (
        <Confirm
          title={t('Restore this backup?')}
          description={
            `${t('Restoring will replace the current business data with the selected backup point. Requests are paused briefly and in-flight requests may fail. Continue?')}\n${pendingRestore.version}`
          }
          confirmText={t('Restore')}
          onCancel={() => setPendingRestore(undefined)}
          onConfirm={() => {
            const version = pendingRestore.version
            setPendingRestore(undefined)
            void db.start('restore', version)
          }}
        />
      )}
    </>
  )
}
