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

import { useEffect, useRef, useState } from 'react'
import { Moon, Sun, X } from 'lucide-react'
import { FaDiscord, FaGithub, FaXTwitter } from 'react-icons/fa6'
import { useTranslation } from 'react-i18next'

import { Brand } from './brand'
import type { PricingModel } from '../lib/pricing'
import { useWaveTheme } from '../lib/theme'

const REPO_URL = 'https://github.com/moeacgx/NewAPI-Mao'

type LegalKey = 'user-agreement' | 'privacy-policy'

type LegalDialogState = {
  key: LegalKey
  loading: boolean
  body: string
}

type SiteFooterProps = {
  models: PricingModel[]
}

export function SiteFooter(props: SiteFooterProps) {
  const { t } = useTranslation()
  const { theme, toggle } = useWaveTheme()
  const featured = props.models.slice(0, 6)
  const [legal, setLegal] = useState<LegalDialogState | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  const closeLegal = () => {
    setLegal(null)
    triggerRef.current?.focus()
    triggerRef.current = null
  }

  const openLegal = (key: LegalKey) => {
    triggerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    setLegal({ key, loading: true, body: '' })
    fetch(`/api/${key}`)
      .then((response) => {
        if (!response.ok) throw new Error('Failed to load document')
        return response.json()
      })
      .then((payload: { success?: boolean; data?: string }) => {
        setLegal({
          key,
          loading: false,
          body: payload.success && payload.data ? payload.data : '',
        })
      })
      .catch(() => {
        setLegal({ key, loading: false, body: '' })
      })
  }

  useEffect(() => {
    if (!legal) return
    closeButtonRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeLegal()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [legal])

  const columns: {
    title: string
    links: {
      label: string
      href?: string
      onClick?: () => void
    }[]
  }[] = [
    {
      title: 'Learn more',
      links: [
        { label: 'Home', href: '/' },
        { label: 'Featured models', href: '#featured-models' },
        { label: 'Workflow', href: '#wave-benefits' },
        { label: 'FAQ', href: '#wave-faq' },
      ],
    },
    {
      title: 'Legal',
      links: [
        {
          label: 'User agreement',
          onClick: () => openLegal('user-agreement'),
        },
        {
          label: 'Privacy policy',
          onClick: () => openLegal('privacy-policy'),
        },
        { label: 'Licensing', href: `${REPO_URL}/blob/main/LICENSE` },
      ],
    },
    {
      title: 'Resources',
      links: [
        { label: 'API reference', href: '#wave-workspace' },
        { label: 'Visual inspiration', href: '#wave-gallery' },
        { label: 'Model capabilities', href: '#wave-selection' },
        { label: 'Report an issue', href: `${REPO_URL}/issues` },
      ],
    },
    {
      title: 'Featured model APIs',
      links:
        featured.length > 0
          ? featured.map((model) => ({
              label: model.model_name,
              href: '#featured-models',
            }))
          : [{ label: 'Featured models', href: '#featured-models' }],
    },
    {
      title: 'Model categories',
      links: [
        { label: 'Text', href: '#featured-models' },
        { label: 'Image', href: '#featured-models' },
        { label: 'Video', href: '#featured-models' },
        { label: 'Audio', href: '#featured-models' },
      ],
    },
  ]

  let legalTitle = ''
  if (legal) {
    legalTitle =
      legal.key === 'user-agreement' ? t('User agreement') : t('Privacy policy')
  }

  let legalBody = t('The administrator has not configured this document yet.')
  if (legal?.loading) {
    legalBody = t('Loading…')
  } else if (legal?.body) {
    legalBody = legal.body
  }

  const socials = [
    { label: 'GitHub', href: REPO_URL, icon: FaGithub },
    {
      label: 'X',
      href: 'https://x.com',
      icon: FaXTwitter,
    },
    {
      label: 'Discord',
      href: 'https://discord.com',
      icon: FaDiscord,
    },
  ]

  return (
    <footer className="wave-footer">
      <div className="wave-container">
        <div className="wave-footer-top">
          <div className="wave-footer-brand">
            <Brand />
            <p>{t('One gateway for every model.')}</p>
          </div>
          <div className="wave-footer-actions">
            <a href="#featured-models">{t('Explore all models')}</a>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              {t('Contact')}
            </a>
          </div>
        </div>
        <div className="wave-footer-grid">
          {columns.map((column) => (
            <div key={column.title} className="wave-footer-column">
              <h3>{t(column.title)}</h3>
              <ul className="wave-footer-links">
                {column.links.map((link) => (
                  <li key={`${column.title}-${link.label}`}>
                    {link.href ? (
                      <a
                        href={link.href}
                        {...(link.href.startsWith('http')
                          ? { target: '_blank', rel: 'noreferrer' }
                          : {})}
                      >
                        {t(link.label)}
                      </a>
                    ) : (
                      <button
                        type="button"
                        className="wave-footer-link-button"
                        onClick={link.onClick}
                      >
                        {t(link.label)}
                      </button>
                    )}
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
          <div className="wave-footer-legal">
            <button
              type="button"
              className="wave-footer-link-button"
              onClick={() => openLegal('user-agreement')}
            >
              {t('User agreement')}
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              className="wave-footer-link-button"
              onClick={() => openLegal('privacy-policy')}
            >
              {t('Privacy policy')}
            </button>
          </div>
          <div className="wave-footer-end">
            <div className="wave-footer-social">
              {socials.map((social) => (
                <a
                  key={social.label}
                  href={social.href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={social.label}
                >
                  <social.icon size={15} aria-hidden="true" />
                </a>
              ))}
            </div>
            <button
              type="button"
              className="wave-icon-button"
              aria-label={t('Toggle theme')}
              onClick={toggle}
            >
              {theme === 'dark' ? (
                <Sun size={16} aria-hidden="true" />
              ) : (
                <Moon size={16} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
      {legal && (
        <div
          className="wave-legal-backdrop"
          role="presentation"
          onClick={closeLegal}
        >
          <div
            ref={dialogRef}
            className="wave-legal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wave-legal-title"
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="wave-legal-head">
              <h2 id="wave-legal-title">{legalTitle}</h2>
              <button
                ref={closeButtonRef}
                type="button"
                className="wave-icon-button"
                aria-label={t('Close')}
                onClick={closeLegal}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="wave-legal-body">
              <p>{legalBody}</p>
            </div>
          </div>
        </div>
      )}
    </footer>
  )
}
