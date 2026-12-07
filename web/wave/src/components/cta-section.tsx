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

import { ArrowUpRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import ctaBackground from '../assets/cta-bg.svg'

export function CtaSection() {
  const { t } = useTranslation()

  return (
    <section className="wave-cta" id="wave-cta">
      <img src={ctaBackground} alt="" />
      <div className="wave-container">
        <h2>{t('Your next idea starts here.')}</h2>
        <p>
          {t(
            'Create with the models you need, connected through one gateway.'
          )}
        </p>
        <div className="wave-button-row">
          <a className="wave-button wave-button-gold" href="#featured-models">
            {t('Compare models')}
            <ArrowUpRight aria-hidden="true" />
          </a>
          <a className="wave-button wave-button-outline" href="#wave-workspace">
            {t('Read the API guide')}
          </a>
        </div>
      </div>
    </section>
  )
}
