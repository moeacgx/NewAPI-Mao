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

import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

// The Wave template reuses the dashboard translation catalog so a string is
// translated once for the whole product. Only the two languages exposed by the
// template are bundled; unsupported browser languages fall back to English.
import en from '../../src/i18n/locales/en.json'
import zhCN from '../../src/i18n/locales/zh.json'

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: en as { translation: Record<string, string> },
      zhCN: zhCN as { translation: Record<string, string> },
    },
    fallbackLng: 'en',
    supportedLngs: ['en', 'zhCN'],
    load: 'currentOnly',
    nsSeparator: false,
    interpolation: {
      escapeValue: false,
    },
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      convertDetectedLanguage: (language: string) => {
        const normalized = language.toLowerCase()
        if (normalized.startsWith('zh')) return 'zhCN'
        return 'en'
      },
    },
  })

export const languageOptions = [
  { code: 'en', label: 'English' },
  { code: 'zhCN', label: '简体中文' },
] as const

export default i18n
