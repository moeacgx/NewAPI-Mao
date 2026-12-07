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

import { useTranslation } from 'react-i18next'

export function NotFoundPage() {
  const { t } = useTranslation()

  return (
    <main className="wave-section">
      <div className="wave-container">
        <div className="wave-state" style={{ minHeight: '24rem' }}>
          <p className="wave-eyebrow">{t('Page not found')}</p>
          <h1 className="wave-section-title">
            {t('This page is not available in the Wave template yet.')}
          </h1>
          <a className="wave-button wave-button-accent" href="/">
            {t('Return to the home page')}
          </a>
        </div>
      </div>
    </main>
  )
}
