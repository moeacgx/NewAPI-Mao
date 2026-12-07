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

import { ChevronDown, Menu, Moon, Search, Sun, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Brand } from './brand'
import { LanguageSwitcher } from './language-switcher'
import { languageOptions } from '../i18n'
import { getVendorName, type PricingModel, type PricingVendor } from '../lib/pricing'
import { useWaveTheme } from '../lib/theme'
import { useEscapeKey, useOutsideClick } from '../lib/use-popover'

export type SiteHeaderProps = {
  models: PricingModel[]
  vendors: PricingVendor[]
}

const NAV_LINKS = [
  { href: '#wave-workspace', key: 'Workspace' },
  { href: '#featured-models', key: 'Models' },
  { href: '#wave-benefits', key: 'Features' },
  { href: '#wave-faq', key: 'FAQ' },
] as const

export function SiteHeader(props: SiteHeaderProps) {
  const { t, i18n } = useTranslation()
  const { theme, toggle } = useWaveTheme()
  const [scrolled, setScrolled] = useState(false)
  const [modelsOpen, setModelsOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [query, setQuery] = useState('')
  const modelsRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useOutsideClick(modelsRef, modelsOpen, () => setModelsOpen(false))
  useOutsideClick(searchRef, searchOpen, () => setSearchOpen(false))
  useEscapeKey(modelsOpen, () => setModelsOpen(false))
  useEscapeKey(searchOpen, () => setSearchOpen(false))

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])

  const normalizedQuery = query.trim().toLowerCase()
  const results = normalizedQuery
    ? props.models
        .filter((model) => {
          const vendor = getVendorName(model, props.vendors).toLowerCase()
          return (
            model.model_name.toLowerCase().includes(normalizedQuery) ||
            vendor.includes(normalizedQuery)
          )
        })
        .slice(0, 6)
    : []

  return (
    <header className="wave-site-header" data-scrolled={scrolled}>
      <div className="wave-container wave-header-inner">
        <Brand />
        <nav className="wave-nav" aria-label={t('Features')}>
          <div className="wave-nav-menu" ref={modelsRef}>
            <button
              type="button"
              className="wave-nav-link"
              aria-expanded={modelsOpen}
              aria-controls="wave-models-menu"
              onClick={() => setModelsOpen((open) => !open)}
            >
              {t('Models')}
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            {modelsOpen && (
              <div className="wave-nav-panel" id="wave-models-menu">
                <a href="#featured-models" onClick={() => setModelsOpen(false)}>
                  <strong>{t('Featured models')}</strong>
                  <span>{t('Compare models')}</span>
                </a>
                <a href="#wave-selection" onClick={() => setModelsOpen(false)}>
                  <strong>{t('Model capabilities')}</strong>
                  <span>{t('Compare models by capability and pick the right endpoint for the job.')}</span>
                </a>
              </div>
            )}
          </div>
          {NAV_LINKS.filter((link) => link.key !== 'Models').map((link) => (
            <a key={link.href} className="wave-nav-link" href={link.href}>
              {t(link.key)}
            </a>
          ))}
        </nav>
        <div className="wave-header-actions">
          <div className="wave-search" ref={searchRef}>
            <button
              type="button"
              className="wave-icon-button"
              aria-label={t('Search models')}
              aria-expanded={searchOpen}
              onClick={() => setSearchOpen((open) => !open)}
            >
              <Search size={18} aria-hidden="true" />
            </button>
            {searchOpen && (
              <div className="wave-search-panel">
                <input
                  ref={searchInputRef}
                  className="wave-search-input"
                  type="search"
                  value={query}
                  placeholder={t('Search models')}
                  aria-label={t('Search models')}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {normalizedQuery &&
                  (results.length > 0 ? (
                    <ul className="wave-search-results">
                      {results.map((model) => (
                        <li key={model.model_name}>
                          <a href="#featured-models" onClick={() => setSearchOpen(false)}>
                            <span>{model.model_name}</span>
                            <span>{getVendorName(model, props.vendors)}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="wave-search-empty">{t('No models available yet.')}</p>
                  ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className="wave-icon-button"
            aria-label={t('Toggle theme')}
            onClick={toggle}
          >
            {theme === 'dark' ? (
              <Sun size={18} aria-hidden="true" />
            ) : (
              <Moon size={18} aria-hidden="true" />
            )}
          </button>
          <div className="wave-header-language">
            <LanguageSwitcher />
          </div>
          <a className="wave-button wave-button-gold" href="#featured-models">
            {t('Explore models')}
          </a>
          <button
            type="button"
            className="wave-icon-button wave-mobile-menu"
            aria-label={mobileOpen ? t('Close menu') : t('Open menu')}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((open) => !open)}
          >
            {mobileOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          </button>
        </div>
      </div>
      {mobileOpen && (
        <nav className="wave-container" aria-label={t('Open menu')}>
          <div className="wave-nav-panel" style={{ position: 'static', marginBottom: '1rem' }}>
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href} onClick={() => setMobileOpen(false)}>
                <strong>{t(link.key)}</strong>
              </a>
            ))}
            <div className="wave-mobile-languages">
              {languageOptions.map((option) => (
                <button
                  key={option.code}
                  type="button"
                  className="wave-filter-tab"
                  aria-pressed={i18n.resolvedLanguage === option.code}
                  onClick={() => {
                    void i18n.changeLanguage(option.code)
                    setMobileOpen(false)
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </nav>
      )}
    </header>
  )
}
