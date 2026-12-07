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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

const SAMPLE_REQUEST = `curl https://your-site.example/v1/chat/completions \\
  -H "Authorization: Bearer $API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "your-model",
    "messages": [{ "role": "user", "content": "Hello" }]
  }'`

type TabKey = 'studio' | 'api'

export function WorkspaceSection() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<TabKey>('studio')
  const [copied, setCopied] = useState(false)

  const copySample = async () => {
    try {
      await navigator.clipboard.writeText(SAMPLE_REQUEST)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section className="wave-section" id="wave-workspace">
      <div className="wave-container">
        <div className="wave-section-intro">
          <div className="wave-section-heading">
            <p className="wave-eyebrow">{t('Workspace')}</p>
            <h2 className="wave-section-title">
              {t('Create in the studio, or build against the API.')}
            </h2>
          </div>
          <div className="wave-pill-tabs" role="tablist" aria-label={t('Workspace')}>
            <button
              type="button"
              role="tab"
              id="wave-tab-studio"
              className="wave-pill-tab"
              aria-selected={tab === 'studio'}
              aria-controls="wave-panel-studio"
              onClick={() => setTab('studio')}
            >
              {t('Creation suite')}
            </button>
            <button
              type="button"
              role="tab"
              id="wave-tab-api"
              className="wave-pill-tab"
              aria-selected={tab === 'api'}
              aria-controls="wave-panel-api"
              onClick={() => setTab('api')}
            >
              {t('Developer API')}
            </button>
          </div>
        </div>
        <div className="wave-workspace" id="developer-api">
          {tab === 'studio' ? (
            <div
              className="wave-workspace-layout"
              role="tabpanel"
              id="wave-panel-studio"
              aria-labelledby="wave-tab-studio"
            >
              <div className="wave-workspace-copy">
                <h3>{t('Creation suite')}</h3>
                <p>
                  {t(
                    'Write a prompt, pick a model and iterate on the result without leaving the browser.'
                  )}
                </p>
                <ul className="wave-feature-checks">
                  <li>
                    <Check size={18} aria-hidden="true" />
                    {t('One request format')}
                  </li>
                  <li>
                    <Check size={18} aria-hidden="true" />
                    {t('Model routing and fallback')}
                  </li>
                  <li>
                    <Check size={18} aria-hidden="true" />
                    {t('Usage and quota in one place')}
                  </li>
                </ul>
                <a className="wave-button wave-button-outline" href="#featured-models">
                  {t('Compare models')}
                </a>
              </div>
              <div className="wave-workspace-panel">
                <div className="wave-studio">
                  <div className="wave-studio-prompt">{t('Sample prompt')}</div>
                  <div className="wave-studio-canvas">
                    <span className="wave-scene-1" aria-hidden="true" />
                    <div className="wave-studio-caption">{t('Preview')}</div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div
              className="wave-workspace-layout"
              role="tabpanel"
              id="wave-panel-api"
              aria-labelledby="wave-tab-api"
            >
              <div className="wave-workspace-copy">
                <h3>{t('Developer API')}</h3>
                <p>
                  {t(
                    'Send the same request shape to every supported provider and keep your client code stable.'
                  )}
                </p>
                <ul className="wave-feature-checks">
                  <li>
                    <Check size={18} aria-hidden="true" />
                    {t('One request format')}
                  </li>
                  <li>
                    <Check size={18} aria-hidden="true" />
                    {t('Keys and quotas')}
                  </li>
                  <li>
                    <Check size={18} aria-hidden="true" />
                    {t('Observability')}
                  </li>
                </ul>
                <a className="wave-button wave-button-outline" href="#featured-models">
                  {t('Compare models')}
                </a>
              </div>
              <div className="wave-workspace-panel">
                <pre className="wave-code-preview" aria-label={t('Response preview')}>
                  <code>{SAMPLE_REQUEST}</code>
                </pre>
                <div className="wave-button-row" style={{ marginTop: '1rem' }}>
                  <button type="button" className="wave-button wave-button-outline" onClick={copySample}>
                    {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                    {copied ? t('Copied') : t('Copy')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
