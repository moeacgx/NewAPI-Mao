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
import { CloudUpload, KeyRound, Save, ShieldCheck, Unplug } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { BackupConfig, DatabaseConfig } from './api'
import { Notice } from './display'
import { useDatabaseHost } from './host'
import type { DatabaseState } from './use-database'

const ranges = {
  interval_minutes: [1, 60],
  usage_hours: [1, 24],
  daily_hour: [0, 23],
  retention_days: [1, 90],
  log_days: [1, 3650],
  task_days: [1, 3650],
  summary_days: [1, 3650],
  ip_days: [1, 3650],
} as const

type NumericKey = keyof typeof ranges
type DraftKey = NumericKey | 'endpoint' | 'bucket' | 'prefix' | 'access_key' | 'secret_key'
type Draft = Partial<Record<DraftKey, string>>

// 每个页签只保留自己编辑过的字段，避免保存一组规则时提交另一组草稿或密钥。
export function useDraft(config?: DatabaseConfig) {
  const [edits, setEdits] = useState<Draft>({})
  const values: BackupConfig | undefined = config && { ...config }
  const invalid = new Set<DraftKey>()
  if (values) {
    for (const key of Object.keys(edits) as DraftKey[]) {
      const input = edits[key]?.trim() || ''
      if (key === 'access_key' || key === 'secret_key') {
        if (input) values[key] = input
      } else if (key === 'endpoint' || key === 'bucket' || key === 'prefix') {
        values[key] = input
      } else {
        const [min, max] = ranges[key]
        const value = Number(input)
        if (!input || !Number.isInteger(value) || value < min || value > max) invalid.add(key)
        values[key] = value
      }
    }
  }
  function field(key: DraftKey) {
    const saved = key === 'access_key' || key === 'secret_key' ? '' : String(config?.[key] ?? '')
    return {
      value: edits[key] ?? saved,
      invalid: invalid.has(key),
      onChange(value: string) {
        setEdits((prev) => {
          const next = { ...prev, [key]: value }
          if (value === saved) delete next[key]
          return next
        })
      },
    }
  }
  return {
    field, values, valid: invalid.size === 0,
    dirty: Object.keys(edits).length > 0,
    reset: () => setEdits({}),
  }
}

export type SettingsProps = {
  db: DatabaseState
  config: DatabaseConfig
  draft: ReturnType<typeof useDraft>
}

export function NumberFields(props: {
  draft: SettingsProps['draft']
  fields: [NumericKey, string][]
  disabled: boolean
  onEdit?: () => void
}) {
  const { t } = useTranslation()
  const { Field } = useDatabaseHost()
  return (
    <>
      <div className='dbm-fields dbm-numbers'>
        {props.fields.map(([name, label]) => {
          const [min, max] = ranges[name]
          const field = props.draft.field(name)
          return (
            <Field
              key={name}
              {...field}
              label={label + ' · ' + min + '–' + max}
              type='number'
              min={min}
              max={max}
              disabled={props.disabled}
              onChange={(value) => {
                props.onEdit?.()
                field.onChange(value)
              }}
            />
          )
        })}
      </div>
      {!props.draft.valid && <Notice error>{t('Enter a whole number within the indicated range.')}</Notice>}
    </>
  )
}

function validEndpoint(endpoint: string) {
  if (!endpoint.toLowerCase().startsWith('https://')) return false
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
}

export function BackupSettings(props: SettingsProps & { openHistory: () => void }) {
  const { t } = useTranslation()
  const { Card, Field, Switch, Button } = useDatabaseHost()
  const { db, config, draft } = props
  const values = draft.values
  if (!values) return null
  const validUrl = validEndpoint(values.endpoint)
  const configured = config.has_credentials && !!config.bucket && !!config.endpoint
  const writable = draft.valid && validUrl && !!values.bucket && !db.busy && !db.running
  const canEnable = !draft.dirty && config.verified && configured
  const retained = config.has_credentials ? t('Leave blank to keep the current key') : ''
  const changingTarget = config.enabled && (
    values.endpoint !== config.endpoint || values.bucket !== config.bucket ||
    values.prefix !== config.prefix || !!values.access_key || !!values.secret_key
  )

  return (
    <>
      <Card>
        <div className='dbm-between'>
          <h3>{t('Automatic backup')}</h3>
          <Switch
            label={t('Automatic backup')}
            checked={config.enabled}
            disabled={db.busy || (!config.enabled && !canEnable)}
            onChange={(enabled) => db.save({ ...config, enabled })}
          />
        </div>
        <div className='dbm-between'>
          <div className='dbm-row'>
            {config.verified ? (
              <span className='dbm-good'><ShieldCheck size={16} aria-hidden />{t('Verified')}</span>
            ) : (
              <p className='dbm-muted'>{t('Run a manual backup and verify it in Backup history before enabling.')}</p>
            )}
          </div>
          <div className='dbm-row'>
            <Button onClick={props.openHistory}>{t('Backup history')}</Button>
            <Button
              kind='primary'
              onClick={() => db.start('backup')}
              disabled={!configured || draft.dirty || db.busy || db.running}
            >
              <CloudUpload size={16} aria-hidden />{t('Back up now')}
            </Button>
          </div>
        </div>
        {draft.dirty && <Notice>{t('Save or reset your changes before backing up.')}</Notice>}
      </Card>
      <Card>
        <div className='dbm-between'>
          <h3>{t('R2 storage')}</h3>
          <span className='dbm-row dbm-muted'>
            <KeyRound size={15} aria-hidden />
            {config.has_credentials ? t('Credentials configured') : t('Credentials required')}
          </span>
        </div>
        <div className='dbm-fields'>
          <div className='dbm-full'>
            <Field
              label={t('R2 endpoint')}
              placeholder='https://<account-id>.r2.cloudflarestorage.com'
              {...draft.field('endpoint')}
              invalid={!!values.endpoint && !validUrl}
              disabled={db.busy}
            />
          </div>
          <Field label={t('Bucket name')} {...draft.field('bucket')} disabled={db.busy} />
          <Field label={t('Object prefix')} {...draft.field('prefix')} disabled={db.busy} />
          <Field label='Access Key ID' type='password' placeholder={retained} {...draft.field('access_key')} disabled={db.busy} />
          <Field label='Secret Access Key' type='password' placeholder={retained} {...draft.field('secret_key')} disabled={db.busy} />
        </div>
        {values.endpoint && !validUrl && <Notice error>{t('Enter an HTTPS endpoint without credentials or query parameters.')}</Notice>}
        <div className='dbm-between'>
          <p className='dbm-muted'>{t('Use a private bucket. Set CRYPTO_SECRET to store keys or supply them through environment variables.')}</p>
          <Button disabled={!writable} onClick={() => db.probe(values)}>
            <Unplug size={16} aria-hidden />{t('Test connection')}
          </Button>
        </div>
        <h3 className='dbm-divider'>{t('Backup schedule')}</h3>
        <NumberFields
          draft={draft}
          disabled={db.busy}
          fields={[
            ['interval_minutes', t('Core data (minutes)')],
            ['usage_hours', t('Usage (hours)')],
            ['daily_hour', t('Daily snapshot (server hour)')],
            ['retention_days', t('Backup retention (days)')],
          ]}
        />
        <p className='dbm-muted'>{t('Manual backups check all data types. All versions are kept for 24 hours, then one per hour.')}</p>
        <p className='dbm-muted'>
          {t('Each version includes the full payment history. Usage details share one rolling 24-hour window.')}
        </p>
        {changingTarget && <Notice>{t('Turn off automatic backup before changing the storage destination or keys.')}</Notice>}
        <div className='dbm-row dbm-actions'>
          <Button disabled={db.busy || !draft.dirty} onClick={draft.reset}>{t('Reset')}</Button>
          <Button kind='primary' disabled={!writable || changingTarget} onClick={() => db.save(values, draft.reset)}>
            <Save size={16} aria-hidden />{t('Save backup settings')}
          </Button>
        </div>
      </Card>
    </>
  )
}
