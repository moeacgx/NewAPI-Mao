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

export function CtaSection() {
  const { t } = useTranslation()

  return (
    <section className="wave-section" id="wave-cta">
      <div className="wave-container">
        <div className="wave-cta">
          <span className="wave-cta-image wave-scene-4" aria-hidden="true" />
          <h2>{t('Start with one API key.')}</h2>
          <p>
            {t(
              'Create an account, generate a key and make your first request in minutes.'
            )}
          </p>
          <div className="wave-button-row">
            <a className="wave-button wave-button-accent" href="#featured-models">
              {t('Compare models')}
              <ArrowUpRight size={18} aria-hidden="true" />
            </a>
            <a className="wave-button wave-button-glass" href="#featured-models">
              {t('Compare models')}
            </a>
          </div>
        </div>
      </div>
    </section>
  )
}
