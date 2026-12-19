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
import { Check, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { Target } from './catalog'
import { useGuideHost } from './host'

export function CopyButton(props: { value: string; label?: string }) {
  const { t } = useTranslation()
  const { Button, copy, notify } = useGuideHost()
  const [copied, setCopied] = useState(false)
  const pending = useRef<{ sequence: number; timeout?: number }>({
    sequence: 0,
  })
  useEffect(() => {
    const state = pending.current
    setCopied(false)
    return () => {
      state.sequence++
      window.clearTimeout(state.timeout)
    }
  }, [props.value])

  async function copyValue() {
    const state = pending.current
    const ticket = ++state.sequence
    window.clearTimeout(state.timeout)
    const ok = await copy(props.value).catch(() => false)
    if (ticket !== state.sequence) return
    setCopied(ok)
    if (!ok) {
      notify(t('Copy failed'), true)
      return
    }
    state.timeout = window.setTimeout(() => setCopied(false), 1600)
  }
  return (
    <Button kind='link' onClick={copyValue}>
      {copied ? (
        <Check size={15} aria-hidden />
      ) : (
        <Copy size={15} aria-hidden />
      )}
      <span aria-live='polite'>{copied ? t('Copied') : t('Copy')}</span>
      {props.label && <span className='cg-sr'>{props.label}</span>}
    </Button>
  )
}

function pathOf(target: Target, name: string) {
  if (target === 'codex') return `~/.codex/${name}`
  if (target === 'pi') return `~/.pi/agent/${name}`
  if (name === 'settings.json') return `~/.claude/${name}`
  return name
}

export function CodeSample(props: { value: string; title?: string }) {
  const { t } = useTranslation()
  const copy = <CopyButton value={props.value} label={props.title} />
  return (
    <div className={props.title ? 'cg-code cg-file' : 'cg-code'}>
      {props.title && (
        <div className='cg-between cg-code-title'>
          <span>{props.title}</span>
          {copy}
        </div>
      )}
      <pre tabIndex={0} aria-label={props.title || t('Command')}>
        <code>{props.value}</code>
      </pre>
      {!props.title && copy}
    </div>
  )
}

export function CodeSamples(props: {
  label: string
  samples: Record<string, string>
  target?: Target
}) {
  const { Tabs } = useGuideHost()
  const names = Object.keys(props.samples)
  const [file, setFile] = useState(names[0])
  const active = names.includes(file) ? file : names[0]
  const sample = (
    <CodeSample
      key={active}
      value={props.samples[active]}
      title={props.target && pathOf(props.target, active)}
    />
  )
  if (names.length === 1) return sample
  return (
    <Tabs
      label={props.label}
      value={active}
      onChange={setFile}
      options={names.map((name) => ({ label: name, value: name }))}
    >
      {sample}
    </Tabs>
  )
}
