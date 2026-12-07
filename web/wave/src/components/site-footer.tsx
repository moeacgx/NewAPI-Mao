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

import { Brand } from './brand'

const COLUMNS = [
  {
    title: 'Product',
    links: [
      { label: 'Home', href: '/' },
      { label: 'Featured models', href: '#featured-models' },
      { label: 'Model capabilities', href: '#wave-selection' },
      { label: 'Workspace', href: '#wave-workspace' },
    ],
  },
  {
    title: 'Models',
    links: [
      { label: 'Text', href: '#featured-models' },
      { label: 'Image', href: '#featured-models' },
      { label: 'Video', href: '#featured-models' },
      { label: 'Audio', href: '#featured-models' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'API reference', href: '#wave-workspace' },
      { label: 'Pricing', href: '/pricing' },
      { label: 'FAQ', href: '#wave-faq' },
    ],
  },
  {
    title: 'Account',
    links: [
      { label: 'Sign in', href: '/sign-in' },
      { label: 'Console', href: '/console' },
      { label: 'Status', href: '/pricing' },
    ],
  },
] as const

export function SiteFooter() {
  const { t } = useTranslation()

  return (
    <footer className="wave-footer">
      <div className="wave-container">
        <div className="wave-footer-grid">
          <div className="wave-footer-intro">
            <Brand />
            <p>{t('Unified access to leading AI models through one API.')}</p>
            <a className="wave-button wave-button-outline" href="/sign-in">
              {t('Get started')}
            </a>
          </div>
          {COLUMNS.map((column) => (
            <div key={column.title} className="wave-footer-column">
              <h3>{t(column.title)}</h3>
              <ul className="wave-footer-links">
                {column.links.map((link) => (
                  <li key={`${column.title}-${link.label}`}>
                    <a href={link.href}>{t(link.label)}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="wave-footer-bottom">
          <span>
            © {new Date().getFullYear()} NewAPI-Mao. {t('All rights reserved.')}
          </span>
          <nav aria-label={t('Resources')}>
            <a href="/privacy-policy">{t('Privacy Policy')}</a>
            <a href="/user-agreement">{t('User Agreement')}</a>
          </nav>
        </div>
      </div>
    </footer>
  )
}
