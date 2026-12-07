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

import { Check, Copy, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import gallery1 from '../assets/gallery-1.svg'
import gallery2 from '../assets/gallery-2.svg'
import gallery3 from '../assets/gallery-3.svg'
import gallery4 from '../assets/gallery-4.svg'

const SAMPLE_REQUEST = `curl https://your-site.example/v1/chat/completions \\
  -H "Authorization: Bearer $API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "your-model",
    "messages": [{ "role": "user", "content": "Hello" }]
  }'`

const SAMPLE_RESPONSE = `{
  "id": "chatcmpl-…",
  "object": "chat.completion",
  "choices": [
    { "message": { "role": "assistant", "content": "Hello!" } }
  ],
  "usage": { "prompt_tokens": 8, "completion_tokens": 3 }
}`

type TabKey = 'studio' | 'api'

const TILES = [
  { image: gallery1, captionKey: 'Product shot' },
  { image: gallery2, captionKey: 'Editorial' },
  { image: gallery3, captionKey: 'Poster' },
  { image: gallery4, captionKey: 'Concept' },
]

function ProductSidebar() {
  const { t } = useTranslation()
  return (
    <div className="wave-product-sidebar">
      <strong>
        <Sparkles size={14} aria-hidden="true" />
        {t('NewAPI-Mao')}
      </strong>
      <span data-active="true">{t('Studio')}</span>
      <span>{t('Models')}</span>
      <span>{t('API keys')}</span>
      <span>{t('Usage')}</span>
    </div>
  )
}

function StudioProduct() {
  const { t } = useTranslation()
  return (
    <div className="wave-product">
      <ProductSidebar />
      <div className="wave-product-main">
        <div className="wave-product-toolbar">
          <span>{t('Creation suite')}</span>
          <span>{t('4 images')}</span>
        </div>
        <div className="wave-product-grid">
          {TILES.map((tile) => (
            <figure className="wave-product-tile" key={tile.captionKey}>
              <img src={tile.image} alt="" />
              <figcaption>{t(tile.captionKey)}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    </div>
  )
}

function ApiProduct() {
  const { t } = useTranslation()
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
    <div className="wave-product">
      <ProductSidebar />
      <div className="wave-product-main">
        <div className="wave-product-toolbar">
          <span>{t('Developer API')}</span>
          <span>POST /v1/chat/completions</span>
        </div>
        <pre className="wave-code-preview" aria-label={t('Request')}>
          <code>{SAMPLE_REQUEST}</code>
        </pre>
        <pre className="wave-code-preview" aria-label={t('Response')}>
          <code>{SAMPLE_RESPONSE}</code>
        </pre>
        <div className="wave-preview-actions">
          <button type="button" className="wave-button wave-button-outline-light" onClick={copySample}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? t('Copied') : t('Copy')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function WorkspaceSection() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<TabKey>('studio')

  return (
    <section className="wave-section wave-workspace-section" id="wave-workspace">
      <div className="wave-container">
        <div className="wave-section-intro">
          <p className="wave-eyebrow">{t('Two ways to bring ideas to life')}</p>
          <h2 className="wave-section-title">
            {t('A creative workspace. A developer API.')}
          </h2>
          <p className="wave-section-description">
            {t(
              'Create in your browser or build against the API. Start where you are, and switch whenever you need.'
            )}
          </p>
        </div>
        <div style={{ textAlign: 'center' }}>
          <div className="wave-segmented" role="tablist" aria-label={t('Workspace')}>
            <button
              type="button"
              role="tab"
              id="wave-tab-studio"
              aria-selected={tab === 'studio'}
              aria-controls="wave-panel-studio"
              onClick={() => setTab('studio')}
            >
              <Sparkles size={15} aria-hidden="true" />
              {t('Creation suite')}
            </button>
            <button
              type="button"
              role="tab"
              id="wave-tab-api"
              aria-selected={tab === 'api'}
              aria-controls="wave-panel-api"
              onClick={() => setTab('api')}
            >
              {t('Developer API')}
            </button>
          </div>
        </div>
        <div
          className="wave-workspace-panel"
          id={tab === 'studio' ? 'wave-panel-studio' : 'wave-panel-api'}
          role="tabpanel"
          aria-labelledby={tab === 'studio' ? 'wave-tab-studio' : 'wave-tab-api'}
        >
          <div className="wave-workspace-copy">
            <p className="wave-eyebrow">
              {tab === 'studio' ? t('Creation suite') : t('Developer API')}
            </p>
            <h3>
              {tab === 'studio'
                ? t('Let your ideas grow into creations.')
                : t('Ship the same request to every provider.')}
            </h3>
            <p>
              {tab === 'studio'
                ? t(
                    'From a first prompt to a production asset, keep models, keys and usage in one place.'
                  )
                : t(
                    'One request shape, one key, and a stable integration while you compare upstream providers.'
                  )}
            </p>
            <ul className="wave-feature-checks">
              {[
                tab === 'studio' ? 'Image creation' : 'One request format',
                tab === 'studio' ? 'Video generation' : 'Model routing and fallback',
                'Model routing and fallback',
                'Usage and quota in one place',
              ].map((item) => (
                <li key={item}>
                  <Check size={16} aria-hidden="true" />
                  {t(item)}
                </li>
              ))}
            </ul>
            <a className="wave-button wave-button-gold" href="#featured-models">
              {tab === 'studio' ? t('Open creation studio') : t('Compare models')}
            </a>
          </div>
          {tab === 'studio' ? <StudioProduct /> : <ApiProduct />}
        </div>
      </div>
    </section>
  )
}
