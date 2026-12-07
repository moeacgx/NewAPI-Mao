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

import { AudioLines, Image, MessageSquare, Video } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const CATEGORIES = [
  {
    key: 'Text generation',
    description: 'Chat, completion, reasoning and structured output.',
    icon: MessageSquare,
  },
  {
    key: 'Image generation',
    description: 'Text to image and image editing endpoints.',
    icon: Image,
  },
  {
    key: 'Video generation',
    description: 'Text to video and image to video tasks.',
    icon: Video,
  },
  {
    key: 'Audio and speech',
    description: 'Speech synthesis and transcription.',
    icon: AudioLines,
  },
] as const

export function SelectionSection() {
  const { t } = useTranslation()

  return (
    <section className="wave-section" id="wave-selection" data-tone="surface">
      <div className="wave-container">
        <div className="wave-section-intro">
          <div className="wave-section-heading">
            <p className="wave-eyebrow">{t('Model capabilities')}</p>
            <h2 className="wave-section-title">
              {t('Compare models by capability and pick the right endpoint for the job.')}
            </h2>
          </div>
          <a className="wave-section-link" href="#featured-models">
            {t('Featured models')}
          </a>
        </div>
        <div className="wave-category-grid">
          {CATEGORIES.map((category) => {
            const Icon = category.icon
            return (
              <a key={category.key} className="wave-category-card" href="#featured-models">
                <span className="wave-category-icon" aria-hidden="true">
                  <Icon size={20} />
                </span>
                <h3>{t(category.key)}</h3>
                <p>{t(category.description)}</p>
              </a>
            )
          })}
        </div>
      </div>
    </section>
  )
}
