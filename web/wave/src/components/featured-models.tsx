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
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import modelPlaceholder from '../assets/model-placeholder.svg'
import type { PricingState } from '../hooks/use-pricing'
import {
  getModelModalities,
  getModelPriceSummary,
  getVendorName,
  type ModelPriceSummary,
  type PricingModel,
  type PricingVendor,
} from '../lib/pricing'
import { WaveLink as Link } from './wave-link'

type FeaturedModelsProps = {
  state: PricingState
  reload: () => void
  priceRate: number
  usdExchangeRate: number
}

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'text', label: 'Text' },
  { key: 'image', label: 'Image' },
  { key: 'video', label: 'Video' },
  { key: 'audio', label: 'Audio' },
] as const

type FilterKey = (typeof FILTERS)[number]['key']

function PriceBlock(props: { summary: ModelPriceSummary | null; discount: string }) {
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
        {props.discount ? <span className="wave-chip">{props.discount}</span> : null}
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
  const factor = summary?.factor ?? 1
  const discount = factor < 0.9995 ? `-${Math.round((1 - factor) * 100)}%` : ''
  const mark = (vendor || props.model.model_name).slice(0, 2)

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
        <img src={modelPlaceholder} alt="" />
        <span className="wave-model-mark" aria-hidden="true">
          {mark}
        </span>
        {discount ? <span className="wave-model-discount">{discount}</span> : null}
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
      <PriceBlock summary={summary} discount="" />
      <div className="wave-model-actions">
        <button
          type="button"
          className="wave-button wave-button-outline-light"
          aria-label={`${t('Copy')} ${props.model.model_name}`}
          onClick={copyName}
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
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
  const [filter, setFilter] = useState<FilterKey>('all')

  const ready = props.state.status === 'ready' ? props.state.data : null
  const vendors = ready?.vendors ?? []
  const models = useMemo(() => {
    const list = ready?.data ?? []
    if (filter === 'all') return list
    return list.filter((model) => getModelModalities(model).includes(filter))
  }, [ready, filter])

  let body
  if (props.state.status === 'loading') {
    body = <div className="wave-state">{t('Loading models…')}</div>
  } else if (props.state.status === 'error' || ready === null) {
    body = (
      <div className="wave-state">
        <p>{t('Model data is unavailable right now.')}</p>
        <button type="button" className="wave-button wave-button-outline-light" onClick={props.reload}>
          {t('Try again')}
        </button>
      </div>
    )
  } else if (models.length === 0) {
    body = <div className="wave-state">{t('No models available yet.')}</div>
  } else {
    body = (
      <div className="wave-model-grid">
        {models.slice(0, 12).map((model) => (
          <ModelCard
            key={model.model_name}
            model={model}
            vendors={vendors}
            priceRate={props.priceRate}
            usdExchangeRate={props.usdExchangeRate}
          />
        ))}
      </div>
    )
  }

  return (
    <section className="wave-section wave-models-section" id="featured-models">
      <div className="wave-container">
        <div className="wave-section-heading">
          <div>
            <p className="wave-eyebrow">{t('Model catalog')}</p>
            <h2>{t('Find the right model for your next idea')}</h2>
            <p className="wave-section-description" style={{ marginInline: 0, textAlign: 'start' }}>
              {t(
                'Browse available models and API access, all in one place. Availability depends on the groups your account can use.'
              )}
            </p>
          </div>
          <Link className="wave-button wave-button-outline-light" to="/pricing">
            {t('Open the model square')}
          </Link>
        </div>
        {props.state.status === 'ready' && ready ? (
          <div className="wave-filter-tabs" role="group" aria-label={t('Modality')}>
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                className="wave-filter-tab"
                aria-pressed={filter === item.key}
                onClick={() => setFilter(item.key)}
              >
                {t(item.label)}
              </button>
            ))}
          </div>
        ) : null}
        {body}
      </div>
    </section>
  )
}
