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

import {
  formatContextLength,
  getBillingKind,
  getBillingLabelKey,
  getDiscountLabel,
  getModalityLabelKey,
  isNewModel,
} from '../../lib/catalog'
import {
  getModelModalities,
  getModelPriceSummary,
  getVendorName,
  type ModelPriceSummary,
  type PricingModel,
  type PricingVendor,
  type TokenUnit,
} from '../../lib/pricing'
import { WaveLink as Link } from '../wave-link'

export type ModelPriceInput = {
  model: PricingModel
  vendors: PricingVendor[]
  priceRate: number
  usdExchangeRate: number
  tokenUnit: TokenUnit
}

export function PriceCells(props: {
  summary: ModelPriceSummary | null
  discount: string
  limit?: number
}) {
  const { t } = useTranslation()
  const summary = props.summary
  if (!summary) {
    return (
      <div className="wave-square-price">
        <span className="wave-square-missing">{t('Pricing not configured')}</span>
      </div>
    )
  }
  if (summary.isSpecial) {
    return (
      <div className="wave-square-price">
        <span className="wave-square-missing">{t('Special billing expression')}</span>
        <code>{summary.rawExpression}</code>
      </div>
    )
  }
  const lines = summary.lines.slice(0, props.limit ?? 4)
  return (
    <div className="wave-square-price">
      <div className="wave-square-price-grid">
        {lines.map((line) => (
          <div key={line.key} className="wave-square-price-cell">
            <span className="wave-square-price-label">
              {line.label ? t(line.label) : t('Price')}
            </span>
            <span className="wave-square-price-value">
              <strong>{line.value}</strong>
              {summary.unitLabel ? (
                <small>
                  /
                  {summary.unitLabel === 'request' || summary.unitLabel === 'second'
                    ? t(summary.unitLabel)
                    : summary.unitLabel}
                </small>
              ) : null}
            </span>
          </div>
        ))}
      </div>
      <div className="wave-square-price-meta">
        {summary.lines.length > lines.length ? (
          <span>{t('More price lines on the detail page')}</span>
        ) : null}
        {summary.hasVariants ? <span>{t('from')}</span> : null}
        {summary.tierCount > 1 ? (
          <span>{t('{{count}} tiers', { count: summary.tierCount })}</span>
        ) : null}
        {props.discount ? (
          <span className="wave-square-discount">{props.discount}</span>
        ) : null}
      </div>
    </div>
  )
}

export function ModelCard(props: ModelPriceInput) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const summary = getModelPriceSummary(props.model, {
    priceRate: props.priceRate,
    usdExchangeRate: props.usdExchangeRate,
    tokenUnit: props.tokenUnit,
  })
  const vendor = getVendorName(props.model, props.vendors)
  const modalities = getModelModalities(props.model)
  const billing = getBillingKind(props.model)
  const discount = getDiscountLabel(summary?.factor ?? 1)
  const href = `/pricing/${encodeURIComponent(props.model.model_name)}`
  const mark = (vendor || props.model.model_name).trim().slice(0, 2).toUpperCase()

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
    <article className="wave-square-card">
      <Link
        to={href}
        className="wave-square-card-link"
        aria-label={props.model.model_name}
      />
      <div className="wave-square-card-head">
        <div className="wave-square-mark" aria-hidden="true">
          {props.model.icon ? (
            <img src={props.model.icon} alt="" loading="lazy" />
          ) : (
            mark
          )}
        </div>
        <div className="wave-square-ident">
          <span className="wave-square-vendor">
            {vendor || t('Vendor not provided')}
          </span>
          <h3>
            <span className="wave-square-name">{props.model.model_name}</span>
            <button
              type="button"
              className="wave-square-copy"
              aria-label={`${t('Copy')} ${props.model.model_name}`}
              onClick={copyName}
            >
              {copied ? (
                <Check size={13} aria-hidden="true" />
              ) : (
                <Copy size={13} aria-hidden="true" />
              )}
            </button>
          </h3>
        </div>
        {isNewModel(props.model) ? (
          <span className="wave-square-new">
            <Sparkles size={11} aria-hidden="true" />
            {t('New')}
          </span>
        ) : null}
      </div>
      {props.model.description ? (
        <p className="wave-square-description">{props.model.description}</p>
      ) : (
        <p className="wave-square-description wave-square-missing">
          {t('No description provided')}
        </p>
      )}
      <div className="wave-square-facts">
        <span className="wave-square-modalities" aria-label={t('Modality')}>
          {modalities.length > 0 ? (
            modalities.map((modality) => (
              <span key={modality} className="wave-square-chip">
                {t(getModalityLabelKey(modality))}
              </span>
            ))
          ) : (
            <span className="wave-square-missing">{t('Not provided')}</span>
          )}
        </span>
        <span className="wave-square-context">
          <span className="wave-square-fact-label">{t('Context')}</span>
          {typeof props.model.context_length === 'number' ? (
            formatContextLength(props.model.context_length)
          ) : (
            <span className="wave-square-missing">{t('Not provided')}</span>
          )}
        </span>
      </div>
      <div className="wave-square-facts wave-square-facts-sub">
        <span className="wave-square-billing">
          <span className="wave-square-fact-label">
            {t(getBillingLabelKey(billing))}
          </span>
        </span>
        <span className="wave-square-context">
          <span className="wave-square-fact-label">{t('Suppliers')}</span>
          <span className="wave-square-missing">—</span>
        </span>
      </div>
      <PriceCells summary={summary} discount={discount} />
    </article>
  )
}
