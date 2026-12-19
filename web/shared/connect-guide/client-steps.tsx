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
import { ArrowUpRight, ExternalLink, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  guides,
  installCommands,
  launchCommands,
  targetName,
  type Target,
  type Tool,
} from './catalog'
import { CodeSample, CodeSamples } from './code-sample'
import { manualConfig, type Provider } from './config'
import { useGuideHost } from './host'
import { KeyControls, ModelPicker, type ModelState } from './key-controls'
import type { KeyList, Secret } from './use-keys'

export type Method = Tool | 'manual'

function manualHint(target: Target, t: ReturnType<typeof useTranslation>['t']) {
  switch (target) {
    case 'claude-code':
      return t(
        'Run the commands in your terminal or merge the env section into ~/.claude/settings.json.'
      )
    case 'claude-desktop':
      return t(
        'Enter these provider settings in your local routing tool and enable routing for Claude Desktop.'
      )
    case 'codex':
      return t(
        'Merge both files into ~/.codex/ or {{folder}} on Windows. Keep your other settings.',
        { folder: '%USERPROFILE%\\.codex\\' }
      )
    case 'deepseek-harness':
      return t('Set these variables and run dsh in the same terminal.')
    case 'pi':
      return t(
        'Add this provider to ~/.pi/agent/models.json alongside your existing providers.'
      )
  }
}

function Install(props: { target: Target }) {
  const { t } = useTranslation()
  return (
    <section className='cg-panel cg-step'>
      <span className='cg-number'>1</span>
      <h2>{t('Install {{app}}', { app: targetName(props.target) })}</h2>
      <p>{t('Skip this step if the app is already installed.')}</p>
      {props.target === 'deepseek-harness' ? (
        <p>
          {t(
            'Open Apps in CC Switch, find DeepSeek Harness and click Install.'
          )}
        </p>
      ) : (
        <CodeSamples
          label={t('Installation method')}
          samples={installCommands[props.target]}
        />
      )}
    </section>
  )
}

function Launch(props: { target: Target }) {
  const { t } = useTranslation()
  const { logPath } = useGuideHost()
  return (
    <section className='cg-panel cg-step'>
      <span className='cg-number'>3</span>
      {props.target === 'claude-desktop' ? (
        <>
          <h2>{t('Restart Claude Desktop')}</h2>
          <p>
            {t(
              'Keep your routing tool running. Quit Claude Desktop completely, then reopen it.'
            )}
          </p>
        </>
      ) : (
        <>
          <h2>{t('Start {{app}}', { app: targetName(props.target) })}</h2>
          <p>
            {t(
              'Run this in your project folder. For temporary variables, use the same terminal.'
            )}
          </p>
          <CodeSample value={launchCommands[props.target]} />
        </>
      )}
      <div className='cg-row'>
        <p>{t('Send a message and check the request in your usage logs.')}</p>
        <a className='cg-link' href={logPath}>
          {t('View logs')}
          <ArrowUpRight size={14} aria-hidden />
        </a>
      </div>
    </section>
  )
}

function Manual(props: {
  provider: Provider
  target: Target
  secret: Secret
  selection: ModelState
  hasToken: boolean
}) {
  const { t } = useTranslation()
  const { provider, target, selection, secret } = props
  const samples = manualConfig(target, provider, selection.value, secret.value)
  return (
    <div className='cg-stack'>
      <p>{manualHint(target, t)}</p>
      {props.hasToken && <ModelPicker state={selection} />}
      <CodeSamples
        samples={samples}
        target={target}
        label={t('Configuration format')}
      />
      {(!secret.value || !selection.value) && (
        <p className='cg-hint'>
          <Info size={15} aria-hidden />
          {t(
            'Replace any YOUR_API_KEY and YOUR_MODEL_ID placeholders before use.'
          )}
        </p>
      )}
    </div>
  )
}

export function ClientSteps(props: {
  target: Target
  method: Method
  onMethod: (method: Method) => void
  onImport: (skipKey: boolean) => void
  provider: Provider
  list: KeyList
  secret: Secret
  selection: ModelState
}) {
  const { t } = useTranslation()
  const { Tabs, Button, keyPath } = useGuideHost()
  const { method, target, list, secret } = props
  const methods = [
    { value: 'cc-switch', label: guides['cc-switch'].name },
    { value: 'magpie', label: guides.magpie.name },
    { value: 'manual', label: t('Manual configuration') },
  ]
  return (
    <>
      <Install target={target} />
      <section className='cg-panel cg-step'>
        <span className='cg-number'>2</span>
        <div className='cg-between'>
          <h2>{t('Connect to {{name}}', { name: props.provider.name })}</h2>
          <a href={keyPath} className='cg-link'>
            {t('Manage API keys')}
            <ArrowUpRight size={14} aria-hidden />
          </a>
        </div>
        <KeyControls list={list} secret={secret} />
        <Tabs
          line
          label={t('Connection method')}
          options={methods}
          value={method}
          onChange={(value) => props.onMethod(value as Method)}
        >
          {method === 'manual' ? (
            <Manual
              provider={props.provider}
              target={target}
              secret={secret}
              selection={props.selection}
              hasToken={Boolean(list.selected)}
            />
          ) : (
            <div className='cg-stack'>
              <p>
                {method === 'magpie'
                  ? t('Add this provider once to share a key across your apps.')
                  : t(
                      'Choose a default model for {{app}} in the import dialog.',
                      { app: targetName(target) }
                    )}
              </p>
              <div className='cg-row'>
                <Button
                  kind='primary'
                  disabled={!list.selected || secret.busy}
                  onClick={() => props.onImport(false)}
                >
                  {secret.value
                    ? t('Import into {{app}}', { app: guides[method].name })
                    : t('Unlock and import')}
                </Button>
                {method === 'magpie' && (
                  <Button kind='link' onClick={() => props.onImport(true)}>
                    {t('Enter later in magpie')}
                  </Button>
                )}
                <a
                  className='cg-link'
                  href={guides[method].site}
                  target='_blank'
                  rel='noopener noreferrer'
                >
                  {t('Download {{app}}', { app: guides[method].name })}
                  <ExternalLink size={14} aria-hidden />
                </a>
              </div>
            </div>
          )}
        </Tabs>
      </section>
      <Launch target={target} />
    </>
  )
}
