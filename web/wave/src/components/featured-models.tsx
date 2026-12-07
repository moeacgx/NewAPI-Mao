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

import { Check, ChevronLeft, ChevronRight, Copy } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { PricingState } from '../hooks/use-pricing'
import {
  getModelModalities,
  getModelPriceSummary,
  getVendorName,
  type ModelPriceSummary,
  type PricingModel,
  type PricingVendor,
} from '../lib/pricing'

type FeaturedModelsProps = {
  state: PricingState
  reload: () => void
  priceRate: number
  usdExchangeRate: number
}

const SCENES = [
  'wave-scene-1',
  'wave-scene-2',
  'wave-scene-3',
  'wave-scene-4',
]

function sceneFor(name: string): string {
  let hash = 0
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash + name.charCodeAt(index)) % SCENES.length
  }
  return SCENES[hash]
}

function PriceBlock(props: { summary: ModelPriceSummary | null }) {
  const { t } = useTranslation()
  const summary = props.summary
  if (!summary) return null

  if (summary.isSpecial) {
    return (
      <div className="wave-model-price wave-model-price-special">
        <strong>{t('Special billing expression')}</strong>
        <code>{summary.rawExpression}</code>
      </div>
    )
  }

  return (
    <div className="wave-model-price">
      <div className="wave-model-price-lines">
        {summary.lines.map((line) => (
          <span key={line.key} className="wave-model-price-line">
            {line.label ? `${t(line.label)} ` : null}
            <strong>{line.value}</strong>
          </span>
        ))}
        {summary.rechargeLines.length > 0 ? (
          <span className="wave-model-price-recharge">
            {t('Recharge')}{' '}
            {summary.rechargeLines.map((line) => (
              <strong key={line.key}>{line.value}</strong>
            ))}
          </span>
        ) : null}
      </div>
      <div className="wave-model-price-meta">
        {summary.unitLabel ? (
          <span>
            / {summary.unitLabel === 'request' || summary.unitLabel === 'second'
              ? t(summary.unitLabel)
              : summary.unitLabel}
          </span>
        ) : null}
        {summary.hasVariants ? <span>{t('from')}</span> : null}
        {summary.tierCount > 1 ? (
          <span>{t('{{count}} tiers', { count: summary.tierCount })}</span>
        ) : null}
        {Math.abs(summary.factor - 1) > 0.0005 ? (
          <span className="wave-chip">×{summary.factorLabel}</span>
        ) : null}
      </div>
    </div>
  )
}

function ModelCard(props: {
  model: PricingModel
  vendors: PricingVendor[]
  priceRate: number
  usdExchangeRate: number
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const summary = getModelPriceSummary(props.model, {
    priceRate: props.priceRate,
    usdExchangeRate: props.usdExchangeRate,
  })
  const modalities = getModelModalities(props.model)
  const vendor = getVendorName(props.model, props.vendors)

  const copyName = async () => {
    try {
      await navigator.clipboard.writeText(props.model.model_name)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <article className="wave-model-card">
      <div className="wave-model-art">
        <span className={sceneFor(props.model.model_name)} aria-hidden="true" />
        <span className="wave-model-mark" aria-hidden="true">
          {props.model.model_name.slice(0, 2)}
        </span>
      </div>
      <div className="wave-model-info">
        <h3>{props.model.model_name}</h3>
        {vendor ? <p className="wave-model-vendor">{vendor}</p> : null}
        {props.model.description ? (
          <p className="wave-model-description">{props.model.description}</p>
        ) : null}
      </div>
      {modalities.length > 0 || typeof props.model.context_length === 'number' ? (
        <div className="wave-model-meta">
          {modalities.map((modality) => (
            <span key={modality} className="wave-chip">
              {t(modalityLabelKey(modality))}
            </span>
          ))}
          {typeof props.model.context_length === 'number' ? (
            <span className="wave-chip">
              {t('Context')} {formatContext(props.model.context_length)}
            </span>
          ) : null}
        </div>
      ) : null}
      <PriceBlock summary={summary} />
      <div className="wave-model-actions">
        <button
          type="button"
          className="wave-button wave-button-outline"
          aria-label={`${t('Copy')} ${props.model.model_name}`}
          onClick={copyName}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? t('Copied') : t('Copy')}
        </button>
      </div>
    </article>
  )
}

function modalityLabelKey(modality: string): string {
  switch (modality) {
    case 'image':
      return 'Image'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Audio'
    case 'embedding':
      return 'Embedding'
    case 'rerank':
      return 'Rerank'
    default:
      return 'Text'
  }
}

function formatContext(value: number): string {
  if (value >= 1000) return `${Math.round(value / 1000)}K`
  return String(value)
}

export function FeaturedModels(props: FeaturedModelsProps) {
  const { t } = useTranslation()
  const trackRef = useRef<HTMLDivElement>(null)

  const scrollBy = (direction: 1 | -1) => {
    const track = trackRef.current
    if (!track) return
    track.scrollBy({ left: direction * track.clientWidth * 0.8, behavior: 'smooth' })
  }

  const ready = props.state.status === 'ready' ? props.state.data : null
  let body
  if (props.state.status === 'loading') {
    body = <div className="wave-state">{t('Loading models…')}</div>
  } else if (props.state.status === 'error' || ready === null) {
    body = (
      <div className="wave-state">
        <p>{t('Model data is unavailable right now.')}</p>
        <button type="button" className="wave-button wave-button-outline" onClick={props.reload}>
          {t('Try again')}
        </button>
      </div>
    )
  } else if (ready.data.length === 0) {
    body = <div className="wave-state">{t('No models available yet.')}</div>
  } else {
    const vendors = ready.vendors ?? []
    body = (
      <div className="wave-model-carousel">
        <div className="wave-model-track" ref={trackRef}>
          {ready.data.slice(0, 12).map((model) => (
            <ModelCard
              key={model.model_name}
              model={model}
              vendors={vendors}
              priceRate={props.priceRate}
              usdExchangeRate={props.usdExchangeRate}
            />
          ))}
        </div>
        <div className="wave-model-controls">
          <button
            type="button"
            className="wave-icon-button"
            aria-label={t('Previous')}
            onClick={() => scrollBy(-1)}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="wave-icon-button"
            aria-label={t('Next')}
            onClick={() => scrollBy(1)}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    )
  }

  return (
    <section className="wave-section" id="featured-models">
      <div className="wave-container">
        <div className="wave-section-intro">
          <div className="wave-section-heading">
            <p className="wave-eyebrow">{t('Models')}</p>
            <h2 className="wave-section-title">{t('Featured models')}</h2>
            <p className="wave-section-description">
              {t(
                'A live snapshot of models exposed by this site. Availability depends on the groups your account can use.'
              )}
            </p>
          </div>
        </div>
        {body}
      </div>
    </section>
  )
}
