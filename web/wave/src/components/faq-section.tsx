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

import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const FAQ_ITEMS = [
  {
    question: 'How do I get an API key?',
    answer:
      'Create an account, open the console and issue a key for the project that needs it.',
  },
  {
    question: 'Which models are available?',
    answer:
      'The featured section lists models currently exposed by this site. Your group determines what your key can call.',
  },
  {
    question: 'How is usage billed?',
    answer:
      'Each request is charged from the model ratio and group ratio configured by the site administrator.',
  },
  {
    question: 'Can I use the same key with different providers?',
    answer: 'Yes. The gateway maps one key to the providers enabled for your group.',
  },
] as const

export function FaqSection() {
  const { t } = useTranslation()

  return (
    <section className="wave-section" id="wave-faq">
      <div className="wave-container">
        <div className="wave-faq-layout">
          <div className="wave-faq-intro">
            <p className="wave-eyebrow">{t('FAQ')}</p>
            <h2 className="wave-section-title">
              {t('A little clarity, before you begin.')}
            </h2>
            <p>
              {t(
                'Everything you need to start building, from keys and models to billing and support.'
              )}
            </p>
          </div>
          <div className="wave-faq-list">
            {FAQ_ITEMS.map((item) => (
              <details key={item.question} className="wave-faq-item">
                <summary>
                  {t(item.question)}
                  <Plus size={18} aria-hidden="true" />
                </summary>
                <p>{t(item.answer)}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
