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

import { Globe } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { languageOptions } from '../i18n'
import { useEscapeKey, useOutsideClick } from '../lib/use-popover'

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useOutsideClick(ref, open, () => setOpen(false))
  useEscapeKey(open, () => setOpen(false))

  const current =
    languageOptions.find((option) => option.code === i18n.resolvedLanguage) ??
    languageOptions[0]

  return (
    <div className="wave-nav-menu" ref={ref}>
      <button
        type="button"
        className="wave-icon-button"
        aria-label={t('Switch language')}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Globe size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="wave-nav-panel" style={{ insetInlineStart: 'auto', insetInlineEnd: 0, minWidth: '10rem' }}>
          {languageOptions.map((option) => (
            <a
              key={option.code}
              href="#"
              aria-current={option.code === current.code ? 'true' : undefined}
              onClick={(event) => {
                event.preventDefault()
                void i18n.changeLanguage(option.code)
                setOpen(false)
              }}
            >
              <strong>{option.label}</strong>
            </a>
          ))}
        </div>
      )}
    </div>
  )
}
