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
import { useTranslation } from 'react-i18next'

import { guides, targets, targetName, type Target } from './catalog'
import {
  ccSwitchOptions,
  clientEndpoint,
  magpieLink,
  type Provider,
} from './config'
import { useGuideHost, type APIKey } from './host'
import {
  type ImportRequest,
  ModelPicker,
  type ModelState,
} from './key-controls'
import { keyLabel } from './use-keys'

export function ImportDialog(props: {
  request: ImportRequest
  provider: Provider
  token?: APIKey
  secret: string
  selection: ModelState
  onTarget: (target: Target) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { Button, Picker, Dialog, keyPath, buildCCSwitchURL, notify } =
    useGuideHost()
  const { provider, token, secret, selection, request } = props
  const { target, tool, skipKey } = request
  const magpie = tool === 'magpie'
  const name = guides[tool].name
  const disabled =
    (!skipKey && (!token || !secret)) || (!magpie && !selection.value)

  function openClient() {
    if (disabled) return
    const url = magpie
      ? magpieLink(provider, keyPath, skipKey ? undefined : secret)
      : buildCCSwitchURL(
          ccSwitchOptions(provider, target, selection.value, secret)
        )
    try {
      // 保持用户点击手势，避免把包含密钥的协议地址渲染为可复制或预取的网页链接。
      window.location.assign(url)
      props.onClose()
    } catch {
      notify(
        t('Could not open {{app}}. Check that it is installed.', { app: name }),
        true
      )
    }
  }
  return (
    <Dialog
      title={t('Import into {{app}}', { app: name })}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>{t('Cancel')}</Button>
          <Button kind='primary' disabled={disabled} onClick={openClient}>
            {t('Open {{app}}', { app: name })}
          </Button>
        </>
      }
    >
      <div className='cg-dialog'>
        {!magpie && (
          <>
            <div className='cg-control'>
              <span className='cg-label'>{t('Target application')}</span>
              <Picker
                label={t('Target application')}
                value={target}
                onChange={(value) => props.onTarget(value as Target)}
                options={targets.map((item) => ({
                  value: item,
                  label: targetName(item),
                }))}
              />
            </div>
            <ModelPicker state={selection} />
          </>
        )}
        <dl className='cg-summary'>
          <dt>{t('Provider')}</dt>
          <dd>{provider.name}</dd>
          <dt>{t('Base URL')}</dt>
          <dd>
            {magpie ? provider.base : clientEndpoint(provider.base, target)}
          </dd>
          <dt>{t('Connection key')}</dt>
          <dd>
            {!skipKey && token ? keyLabel(token) : t('Enter later in magpie')}
          </dd>
        </dl>
        <p>
          {skipKey
            ? t('Add the provider now and enter your key in magpie later.')
            : t(
                'Opening {{app}} passes the selected key to the app. Confirm the provider there.',
                { app: name }
              )}
        </p>
      </div>
    </Dialog>
  )
}
