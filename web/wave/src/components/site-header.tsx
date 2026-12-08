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
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Brand } from './brand'
import { LanguageSwitcher } from './language-switcher'
import { languageOptions } from '../i18n'
import {
  CATEGORY_ORDER,
  getCategoryLabelKey,
  getModelCategory,
} from '../lib/catalog'
import { getVendorName, type PricingModel, type PricingVendor } from '../lib/pricing'
import { navigate, useLocation } from '../lib/navigation'
import { WaveLink as Link } from './wave-link'
import { useWaveTheme } from '../lib/theme'
import { useEscapeKey, useOutsideClick } from '../lib/use-popover'

/** Jump to a home-page section from any route without a full page load. */
function useSectionJump() {
  const location = useLocation()
  return (event: MouseEvent<HTMLAnchorElement>, hash: string) => {
    event.preventDefault()
    if (location.pathname === '/') {
      document.querySelector(hash)?.scrollIntoView({ behavior: 'smooth' })
      window.history.replaceState(null, '', hash)
      return
    }
    navigate('/')
    window.setTimeout(() => {
      document.querySelector(hash)?.scrollIntoView({ behavior: 'smooth' })
    }, 60)
  }
}

export type SiteHeaderProps = {
  models: PricingModel[]
  vendors: PricingVendor[]
  /** "hero" floats over the home hero; "solid" is used on content pages. */
  variant?: 'hero' | 'solid'
  onNavigate?: () => void
}

export function SiteHeader(props: SiteHeaderProps) {
  const { t, i18n } = useTranslation()
  const { theme, toggle } = useWaveTheme()
  const location = useLocation()
  const jump = useSectionJump()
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

  useEffect(() => {
    setModelsOpen(false)
    setMobileOpen(false)
    setSearchOpen(false)
  }, [location.pathname])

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

  const categoryCounts = new Map<string, number>()
  for (const model of props.models) {
    const category = getModelCategory(model)
    categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1)
  }

  const onPricing = location.pathname.startsWith('/pricing')

  return (
    <header
      className="wave-site-header"
      data-scrolled={props.variant === 'solid' ? 'true' : scrolled}
      data-variant={props.variant ?? 'hero'}
    >
      <div className="wave-container wave-header-inner">
        <Brand />
        <nav className="wave-nav" aria-label={t('Models')}>
          <Link
            className="wave-nav-link"
            to="/"
            aria-current={location.pathname === '/' ? 'page' : undefined}
          >
            {t('Workspace')}
          </Link>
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
                <Link to="/pricing" onNavigate={() => setModelsOpen(false)}>
                  <strong>{t('All models')}</strong>
                  <span>
                    {t('Browse the model square with live availability and pricing.')}
                  </span>
                </Link>
                <div className="wave-nav-panel-grid">
                  {CATEGORY_ORDER.map((category) => {
                    const count = categoryCounts.get(category) ?? 0
                    return (
                      <Link
                        key={category}
                        to={`/pricing?type=${category}`}
                        onNavigate={() => setModelsOpen(false)}
                      >
                        <span>{t(getCategoryLabelKey(category))}</span>
                        <small>{count}</small>
                      </Link>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
          <Link
            className="wave-nav-link"
            to="/pricing"
            aria-current={onPricing ? 'page' : undefined}
          >
            {t('Pricing')}
          </Link>
          <a
            className="wave-nav-link"
            href="/#wave-benefits"
            onClick={(event) => jump(event, '#wave-benefits')}
          >
            {t('Features')}
          </a>
          <a
            className="wave-nav-link"
            href="/#wave-faq"
            onClick={(event) => jump(event, '#wave-faq')}
          >
            {t('FAQ')}
          </a>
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
                          <Link
                            to={`/pricing/${encodeURIComponent(model.model_name)}`}
                            onNavigate={() => setSearchOpen(false)}
                          >
                            <span>{model.model_name}</span>
                            <span>{getVendorName(model, props.vendors)}</span>
                          </Link>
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
          <Link className="wave-button wave-button-gold" to="/pricing">
            {t('Explore models')}
          </Link>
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
        <nav className="wave-container wave-mobile-nav" aria-label={t('Open menu')}>
          <div className="wave-nav-panel">
            <Link to="/" onNavigate={() => setMobileOpen(false)}>
              <strong>{t('Workspace')}</strong>
            </Link>
            <Link to="/pricing" onNavigate={() => setMobileOpen(false)}>
              <strong>{t('All models')}</strong>
            </Link>
            <div className="wave-nav-panel-grid">
              {CATEGORY_ORDER.map((category) => (
                <Link
                  key={category}
                  to={`/pricing?type=${category}`}
                  onNavigate={() => setMobileOpen(false)}
                >
                  <span>{t(getCategoryLabelKey(category))}</span>
                  <small>{categoryCounts.get(category) ?? 0}</small>
                </Link>
              ))}
            </div>
            <a
              href="/#wave-benefits"
              onClick={(event) => {
                jump(event, '#wave-benefits')
                setMobileOpen(false)
              }}
            >
              <strong>{t('Features')}</strong>
            </a>
            <a
              href="/#wave-faq"
              onClick={(event) => {
                jump(event, '#wave-faq')
                setMobileOpen(false)
              }}
            >
              <strong>{t('FAQ')}</strong>
            </a>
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
