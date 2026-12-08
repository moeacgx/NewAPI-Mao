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

import { ArrowLeft, Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ModelCard } from '../components/pricing/model-card'
import { SiteAnnouncement } from '../components/site-announcement'
import { SiteFooter } from '../components/site-footer'
import { SiteHeader } from '../components/site-header'
import { useAnnouncement } from '../hooks/use-announcement'
import type { PricingState } from '../hooks/use-pricing'
import {
  formatContextLength,
  getBillingKind,
  getBillingLabelKey,
  getCategoryLabelKey,
  getModelCategory,
  getModalityLabelKey,
} from '../lib/catalog'
import {
  getModelModalities,
  getVendorName,
  type PricingModel,
  type PricingVendor,
} from '../lib/pricing'
import { WaveLink as Link } from '../components/wave-link'

type ModelDetailPageProps = {
  modelName: string
  state: PricingState
  reload: () => void
  priceRate: number
  usdExchangeRate: number
  onNavigate?: () => void
}

/**
 * Detail route placeholder. The route, data lookup and summary exist now; the
 * capability/performance sections arrive in the next phase.
 */
export function ModelDetailPage(props: ModelDetailPageProps) {
  const { t } = useTranslation()
  const announcement = useAnnouncement()
  const models: PricingModel[] =
    props.state.status === 'ready' ? props.state.data.data : []
  const vendors: PricingVendor[] =
    props.state.status === 'ready' ? (props.state.data.vendors ?? []) : []
  const model = models.find((item) => item.model_name === props.modelName)

  let body
  if (props.state.status === 'loading') {
    body = <div className="wave-state">{t('Loading models…')}</div>
  } else if (props.state.status === 'error') {
    body = (
      <div className="wave-state">
        <p>{t('Model data is unavailable right now.')}</p>
        <button
          type="button"
          className="wave-button wave-button-outline-light"
          onClick={props.reload}
        >
          {t('Try again')}
        </button>
      </div>
    )
  } else if (model) {
    body = (
      <ModelDetailBody
        model={model}
        vendors={vendors}
        priceRate={props.priceRate}
        usdExchangeRate={props.usdExchangeRate}
      />
    )
  } else {
    body = (
      <div className="wave-state">
        <p>{t('This model is not available.')}</p>
        <Link className="wave-button wave-button-outline-light" to="/pricing">
          {t('Back to model square')}
        </Link>
      </div>
    )
  }

  return (
    <div className="wave-page" data-announcement={!announcement.dismissed}>
      <a className="wave-skip-link" href="#model-content">
        {t('Skip to content')}
      </a>
      {announcement.dismissed ? null : <SiteAnnouncement onDismiss={announcement.dismiss} />}
      <SiteHeader
        models={models}
        vendors={vendors}
        variant="solid"
        onNavigate={props.onNavigate}
      />
      <main id="model-content" className="wave-section wave-square-detail">
        <div className="wave-container">
          <Link className="wave-square-back" to="/pricing">
            <ArrowLeft size={14} aria-hidden="true" />
            {t('Back to model square')}
          </Link>

          {body}
        </div>
      </main>
      <SiteFooter models={models} />
    </div>
  )
}

function ModelDetailBody(props: {
  model: PricingModel
  vendors: PricingVendor[]
  priceRate: number
  usdExchangeRate: number
}) {
  const { t } = useTranslation()
  const model = props.model
  const [copied, setCopied] = useState(false)
  const vendor = getVendorName(model, props.vendors)
  const modalities = getModelModalities(model)
  const category = getModelCategory(model)
  const billing = getBillingKind(model)

  const copyName = async () => {
    try {
      await navigator.clipboard.writeText(model.model_name)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="wave-square-detail-layout">
      <div className="wave-square-detail-main">
        <p className="wave-eyebrow">{t(getCategoryLabelKey(category))}</p>
        <div className="wave-square-detail-title">
          <h1>{model.model_name}</h1>
          <button
            type="button"
            className="wave-square-copy"
            aria-label={`${t('Copy')} ${model.model_name}`}
            onClick={copyName}
          >
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          </button>
        </div>
        <p className="wave-square-detail-vendor">
          {vendor || t('Vendor not provided')}
        </p>
        {model.description ? (
          <p className="wave-square-detail-description">{model.description}</p>
        ) : (
          <p className="wave-square-detail-description wave-square-missing">
            {t('No description provided')}
          </p>
        )}

        <dl className="wave-square-detail-facts">
          <div>
            <dt>{t('Modality')}</dt>
            <dd>
              {modalities.length > 0
                ? modalities.map((modality) => t(getModalityLabelKey(modality))).join(' → ')
                : t('Not provided')}
            </dd>
          </div>
          <div>
            <dt>{t('Context')}</dt>
            <dd>
              {typeof model.context_length === 'number'
                ? formatContextLength(model.context_length)
                : t('Not provided')}
            </dd>
          </div>
          <div>
            <dt>{t('Pricing type')}</dt>
            <dd>{t(getBillingLabelKey(billing))}</dd>
          </div>
          <div>
            <dt>{t('Endpoint type')}</dt>
            <dd>
              {model.supported_endpoint_types?.length
                ? model.supported_endpoint_types.join(', ')
                : t('Not provided')}
            </dd>
          </div>
        </dl>

        <p className="wave-square-detail-note">
          {t(
            'Detailed benchmarks and performance data for this model are not available yet.'
          )}
        </p>
      </div>
      <aside className="wave-square-detail-card">
        <ModelCard
          model={model}
          vendors={props.vendors}
          priceRate={props.priceRate}
          usdExchangeRate={props.usdExchangeRate}
          tokenUnit="M"
        />
      </aside>
    </div>
  )
}
