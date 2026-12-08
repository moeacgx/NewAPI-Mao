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

import { Activity, KeyRound, Layers, Sparkles, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const ITEMS = [
  {
    key: 'A world of models',
    description: 'Access text, image, video and audio models through one API.',
    icon: Layers,
  },
  {
    key: 'API keys',
    description: 'Issue scoped keys, rotate them and set limits per member.',
    icon: KeyRound,
  },
  {
    key: 'Know your costs',
    description: 'Check model ratios and prices before sending a request.',
    icon: Wallet,
  },
  {
    key: 'Usage overview',
    description: 'Review requests and spending per key, model and member.',
    icon: Activity,
  },
] as const

export function BenefitsSection() {
  const { t } = useTranslation()

  return (
    <section className="wave-section wave-benefits" id="wave-benefits">
      <div className="wave-container">
        <div className="wave-section-intro">
          <p className="wave-eyebrow">{t('Workflow')}</p>
          <h2 className="wave-section-title">
            {t('More possibilities. Less complexity.')}
          </h2>
          <p className="wave-section-description">
            {t(
              'The models you need, the tools to create, and the controls to keep building.'
            )}
          </p>
        </div>
        <div className="wave-benefit-layout">
          {ITEMS.slice(0, 2).map((item) => {
            const Icon = item.icon
            return (
              <div className="wave-benefit-item" key={item.key}>
                <Icon size={23} aria-hidden="true" />
                <h3>{t(item.key)}</h3>
                <p>{t(item.description)}</p>
              </div>
            )
          })}
          <div className="wave-benefit-product">
            <span className="wave-benefit-logo" aria-hidden="true">
              <Sparkles size={22} />
            </span>
            <strong>{t('NewAPI-Mao')}</strong>
            <p>{t('One gateway for every model.')}</p>
            <a className="wave-button wave-button-gold" href="#featured-models">
              {t('Start building')}
            </a>
          </div>
          {ITEMS.slice(2).map((item) => {
            const Icon = item.icon
            return (
              <div className="wave-benefit-item" key={item.key}>
                <Icon size={23} aria-hidden="true" />
                <h3>{t(item.key)}</h3>
                <p>{t(item.description)}</p>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
