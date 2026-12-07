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

import { Activity, KeyRound, Route, ShieldCheck, Users, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const ITEMS = [
  {
    key: 'One API, many providers',
    description:
      'Keep one client integration while you compare and switch upstream providers.',
    icon: Route,
    span: '3',
  },
  {
    key: 'Transparent pricing',
    description: 'See the ratio and price for every model before you send a request.',
    icon: Wallet,
    span: '3',
  },
  {
    key: 'Keys and quotas',
    description: 'Issue scoped keys, cap spend and track usage per member.',
    icon: KeyRound,
    span: '2',
  },
  {
    key: 'Reliability',
    description: 'Route around unhealthy channels without changing your application code.',
    icon: ShieldCheck,
    span: '2',
  },
  {
    key: 'Observability',
    description: 'Inspect requests, token usage and billing records from one console.',
    icon: Activity,
    span: '2',
  },
] as const

export function BenefitsSection() {
  const { t } = useTranslation()

  return (
    <section className="wave-section" id="wave-benefits" data-tone="surface">
      <div className="wave-container">
        <div className="wave-section-intro">
          <div className="wave-section-heading">
            <p className="wave-eyebrow">{t('Features')}</p>
            <h2 className="wave-section-title">{t('Why this gateway')}</h2>
          </div>
        </div>
        <div className="wave-benefit-layout">
          {ITEMS.map((item) => {
            const Icon = item.icon
            return (
              <div key={item.key} className="wave-benefit-item" data-span={item.span}>
                <div>
                  <span className="wave-category-icon" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <h3>{t(item.key)}</h3>
                  <p>{t(item.description)}</p>
                </div>
                {item.span === '3' ? (
                  <div className="wave-benefit-art" aria-hidden="true">
                    <span className="wave-scene-2" />
                  </div>
                ) : null}
              </div>
            )
          })}
          <div className="wave-benefit-brand">
            <Users size={22} aria-hidden="true" />
            <h3>{t('Team access')}</h3>
            <p>{t('Share one gateway across projects with per-member limits.')}</p>
          </div>
        </div>
      </div>
    </section>
  )
}
