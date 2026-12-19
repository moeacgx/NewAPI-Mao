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
import { LockKeyhole, LockKeyholeOpen, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { Target, Tool } from './catalog'
import { useGuideHost } from './host'
import {
  keyLabel,
  type KeyList,
  type Secret,
  type useTokenModels,
} from './use-keys'

export function KeyControls(props: {
  list: KeyList
  secret: Secret
  quickImport?: () => void
}) {
  const { t } = useTranslation()
  const { Button, Picker, CreateKey } = useGuideHost()
  const { list, secret, quickImport } = props
  const [creating, setCreating] = useState(false)
  const selected = list.selected
  let lockLabel = secret.value ? t('Lock key') : t('Unlock key')
  if (secret.busy) lockLabel = t('Unlocking…')
  return (
    <div className='cg-key'>
      <div className='cg-between'>
        <span className='cg-label'>{t('Connection key')}</span>
        <div className='cg-row'>
          {quickImport && selected && (
            <Button
              kind='link'
              disabled={secret.busy}
              onClick={secret.value ? secret.lock : secret.unlock}
            >
              {secret.value ? (
                <LockKeyhole size={14} aria-hidden />
              ) : (
                <LockKeyholeOpen size={14} aria-hidden />
              )}
              {lockLabel}
            </Button>
          )}
          <Button
            kind='link'
            onClick={() => {
              secret.cancelPending()
              setCreating(true)
            }}
          >
            <Plus size={15} aria-hidden />
            {t('Create API Key')}
          </Button>
        </div>
      </div>
      <div className='cg-row cg-key-row'>
        {list.keys.length > 0 && (
          <div className='cg-key-field'>
            <Picker
              label={t('Connection key')}
              options={list.keys.map((key) => ({
                value: String(key.id),
                label: keyLabel(key),
              }))}
              value={selected ? String(selected.id) : ''}
              onChange={(value) => list.select(Number(value))}
            />
          </div>
        )}
        {!list.keys.length && !list.failed && (
          <p role='status'>
            {list.loading
              ? t('Loading...')
              : t('No usable keys. Create one or choose another page.')}
          </p>
        )}
        {selected && quickImport && (
          <Button kind='primary' disabled={secret.busy} onClick={quickImport}>
            {secret.value ? t('Preview import') : t('Unlock and import')}
          </Button>
        )}
        {selected && !quickImport && (
          <Button
            disabled={secret.busy}
            onClick={secret.value ? secret.lock : secret.unlock}
          >
            {secret.value ? (
              <LockKeyhole size={15} aria-hidden />
            ) : (
              <LockKeyholeOpen size={15} aria-hidden />
            )}
            {lockLabel}
          </Button>
        )}
      </div>
      {list.failed && (
        <div className='cg-row' role='alert'>
          <p>{t('Failed to load API keys')}</p>
          <Button kind='link' onClick={list.retry}>
            {t('Retry')}
          </Button>
        </div>
      )}
      {list.more && !list.failed && (
        <Button kind='link' disabled={list.loading} onClick={list.loadMore}>
          {list.loading ? t('Loading...') : t('Load more')}
        </Button>
      )}
      {creating && (
        <CreateKey
          onCreated={list.created}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  )
}

export type ModelState = ReturnType<typeof useTokenModels> & {
  value: string
  select: (value: string) => void
}

export function ModelPicker(props: { state: ModelState }) {
  const { t } = useTranslation()
  const { Button, Picker } = useGuideHost()
  const { state } = props
  if (state.loading) return <p role='status'>{t('Loading...')}</p>
  if (state.failed || !state.models.length) {
    return (
      <div className='cg-row' role='alert'>
        <p>
          {state.failed
            ? t('Failed to load models for this key.')
            : t('No models found')}
        </p>
        <Button kind='link' onClick={state.retry}>
          {t('Retry')}
        </Button>
      </div>
    )
  }
  return (
    <div className='cg-control'>
      <span className='cg-label'>{t('Default model')}</span>
      <Picker
        label={t('Default model')}
        value={state.value}
        onChange={state.select}
        options={state.models}
      />
    </div>
  )
}

export type ImportRequest = { tool: Tool; target: Target; skipKey: boolean }
