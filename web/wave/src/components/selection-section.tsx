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

import { ChevronRight, Compass } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export function SelectionSection() {
  const { t } = useTranslation()

  return (
    <section className="wave-section wave-selection" id="wave-selection">
      <div className="wave-container">
        <a className="wave-selection-panel" href="#featured-models">
          <Compass size={23} aria-hidden="true" />
          <div>
            <h3>
              {t('Model Capabilities')}
              <ChevronRight size={15} aria-hidden="true" />
            </h3>
            <p>
              {t(
                'Compare models by capability and choose the endpoint that fits the job.'
              )}
            </p>
          </div>
          <ChevronRight size={18} aria-hidden="true" />
        </a>
      </div>
    </section>
  )
}
