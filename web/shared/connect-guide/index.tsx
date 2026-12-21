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
import {
  ArrowRight,
  ChevronRight,
  ExternalLink,
  Globe,
  Zap,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  clients,
  guides,
  isClaude,
  targetName,
  type Guide,
  type Target,
  type Tool,
} from './catalog'
import { ClientSteps, type Method } from './client-steps'
import { CopyButton } from './code-sample'
import { defaultModel, type Provider } from './config'
import { HostContext, useGuideHost, type GuideHost } from './host'
import { ImportDialog } from './import-dialog'
import { KeyControls, type ImportRequest } from './key-controls'
import {
  useKeyList,
  useSecret,
  useTokenModels,
  type KeyList,
  type Secret,
} from './use-keys'

import './style.css'

function useDescriptions() {
  const { t } = useTranslation()
  return {
    'cc-switch': t(
      'Choose a separate key and default model for each app in CC Switch.'
    ),
    magpie: t('Add this provider once to share a key across your apps.'),
    'claude-code': t(
      'Use Claude in your terminal, IDE or desktop app via Anthropic Messages.'
    ),
    codex: t('Configure Codex CLI with the OpenAI Responses API.'),
    'deepseek-harness': t(
      'Set an OpenAI-compatible endpoint and model for the dsh command.'
    ),
    pi: t('Add a custom provider and model to the pi coding agent.'),
  }
}

function ClientCards(props: { tool: Tool }) {
  const { t } = useTranslation()
  const descriptions = useDescriptions()
  const { Link } = useGuideHost()
  return (
    <section className='cg-clients'>
      <h2>{t('Choose a client')}</h2>
      <p>{t('View installation steps, import options and manual settings.')}</p>
      <div className='cg-grid'>
        {clients.map((page) => {
          const { name, icon: Icon } = guides[page]
          return (
            <Link
              key={page}
              className='cg-client'
              page={page}
              tool={props.tool}
            >
              <span className={`cg-logo cg-${page}`}>
                <Icon size={24} aria-hidden />
              </span>
              <span>
                <strong>{name}</strong>
                <span className='cg-description'>{descriptions[page]}</span>
              </span>
              <ChevronRight size={16} aria-hidden />
            </Link>
          )
        })}
      </div>
    </section>
  )
}

function QuickImport(props: {
  tool: Tool
  provider: Provider
  list: KeyList
  secret: Secret
  onImport: (skip: boolean) => void
}) {
  const { t } = useTranslation()
  const { Button } = useGuideHost()
  const { tool, provider } = props
  return (
    <>
      <section className='cg-panel cg-stack'>
        <h2 className='cg-row'>
          <Zap size={19} aria-hidden />
          {t('Quick import')}
        </h2>
        <p>
          {tool === 'magpie'
            ? t('Add the provider now and enter your key in magpie later.')
            : t('Select a key, then choose the client and its default model.')}
        </p>
        <KeyControls
          list={props.list}
          secret={props.secret}
          quickImport={() => props.onImport(false)}
        />
        {tool === 'magpie' && (
          <div>
            <Button kind='link' onClick={() => props.onImport(true)}>
              {t('Enter later in magpie')}
            </Button>
          </div>
        )}
        <div className='cg-between cg-address'>
          <span className='cg-row'>
            <Globe size={15} aria-hidden />
            {t('Base URL')}
            <code>{provider.base}</code>
            <CopyButton value={provider.base} label={t('Base URL')} />
          </span>
          <a
            className='cg-link'
            href={guides[tool].site}
            target='_blank'
            rel='noopener noreferrer'
          >
            {t('Download {{app}}', { app: guides[tool].name })}
            <ExternalLink size={14} aria-hidden />
          </a>
        </div>
      </section>
      <ClientCards tool={tool} />
    </>
  )
}

type PageProps = { page: Guide; tool: Tool; provider: Provider }

function GuideContent(props: PageProps & { list: KeyList; secret: Secret }) {
  const { t } = useTranslation()
  const descriptions = useDescriptions()
  const { Tabs, Link } = useGuideHost()
  const { page, tool, provider, list, secret } = props
  const manager = page === 'cc-switch' || page === 'magpie'
  const [target, setTarget] = useState<Target>(manager ? 'claude-code' : page)
  const [method, setMethod] = useState<Method>(tool)
  const [request, setRequest] = useState<ImportRequest>()
  // 取消旧操作的解锁请求，防止切换客户端或接入方式后又打开原来的导入框。
  const { cancelPending } = secret
  useEffect(() => cancelPending, [cancelPending, method, target])
  const [chosen, setChosen] = useState<{
    keyId: number
    target: Target
    value: string
  }>()
  const keyId = list.selected?.id
  const catalog = useTokenModels(
    request?.tool === 'cc-switch' || method === 'manual' ? keyId : undefined
  )
  const activeTarget = request?.target ?? target
  const model =
    chosen?.target === activeTarget &&
    chosen?.keyId === keyId &&
    catalog.models.some((item) => item.value === chosen.value)
      ? chosen.value
      : defaultModel(activeTarget, catalog.models)
  const selection = {
    ...catalog,
    value: model,
    select: (value: string) => {
      if (keyId) setChosen({ keyId, target: activeTarget, value })
    },
  }
  const { name, icon: Icon, site } = guides[page]
  const other: Tool = tool === 'cc-switch' ? 'magpie' : 'cc-switch'
  const clientSite =
    !manager && target === 'claude-desktop'
      ? 'https://claude.ai/download'
      : site

  async function startImport(skipKey: boolean) {
    if (method === 'manual' || (skipKey && method !== 'magpie')) return
    if (skipKey && secret.busy) secret.lock()
    if (!skipKey && !(await secret.unlock())) return
    setRequest({ tool: method, target, skipKey })
  }

  let body
  if (manager) {
    body = (
      <QuickImport
        tool={page}
        provider={provider}
        list={list}
        secret={secret}
        onImport={startImport}
      />
    )
  } else {
    const steps = (
      <ClientSteps
        key={target}
        target={target}
        method={method}
        onMethod={setMethod}
        provider={provider}
        onImport={startImport}
        list={list}
        secret={secret}
        selection={selection}
      />
    )
    body = isClaude(target) ? (
      <Tabs
        value={target}
        label='Claude'
        onChange={(value) => setTarget(value as Target)}
        options={['claude-code', 'claude-desktop'].map((value) => ({
          value,
          label: targetName(value as Target),
        }))}
      >
        {steps}
      </Tabs>
    ) : (
      steps
    )
  }
  return (
    <div className='connect-guide'>
      <header className='cg-intro'>
        <div className='cg-between'>
          <h1 className='cg-row'>
            <span className={`cg-${page}`}>
              <Icon size={32} aria-hidden />
            </span>
            {page === 'claude-code' ? 'Claude Code / Desktop' : name}
          </h1>
          <a
            className='cg-official'
            href={clientSite}
            target='_blank'
            rel='noopener noreferrer'
          >
            {page === 'deepseek-harness'
              ? t('Download {{app}}', { app: 'CC Switch' })
              : t('Official website')}
            <ExternalLink size={14} aria-hidden />
          </a>
        </div>
        <p>{descriptions[page]}</p>
      </header>
      {body}
      <footer className='cg-between cg-footer'>
        <Link className='cg-link' page={manager ? other : tool}>
          {manager
            ? t('Use {{app}} instead', { app: guides[other].name })
            : t('Back to {{app}}', { app: guides[tool].name })}
          <ArrowRight size={15} aria-hidden />
        </Link>
      </footer>
      {request && (
        <ImportDialog
          provider={provider}
          token={list.selected}
          secret={secret.value}
          selection={selection}
          request={request}
          onTarget={(value) => setRequest({ ...request, target: value })}
          onClose={() => setRequest(undefined)}
        />
      )}
    </div>
  )
}

function GuideSession(props: PageProps) {
  const keys = useKeyList()
  const secret = useSecret(keys.selected?.id)
  const list = {
    ...keys,
    select: (id: number) => {
      if (id !== keys.selected?.id) secret.lock()
      keys.select(id)
    },
    created: (id?: number) => {
      secret.lock()
      keys.created(id)
    },
  }
  return (
    <GuideContent
      key={props.page + props.tool}
      {...props}
      list={list}
      secret={secret}
    />
  )
}

export function ConnectGuide(props: PageProps & { host: GuideHost }) {
  return (
    <HostContext.Provider value={props.host}>
      <GuideSession
        page={props.page}
        provider={props.provider}
        tool={props.tool}
      />
    </HostContext.Provider>
  )
}
