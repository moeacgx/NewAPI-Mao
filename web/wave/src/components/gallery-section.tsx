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

const CARDS = [
  {
    key: 'Product copywriter',
    description:
      'Draft release notes and landing copy with a model you can swap at any time.',
    scene: 'wave-scene-1',
  },
  {
    key: 'Support assistant',
    description:
      'Answer customer questions with retrieval and a model routed by cost.',
    scene: 'wave-scene-2',
  },
  {
    key: 'Image pipeline',
    description:
      'Generate product shots and compare image models from one endpoint.',
    scene: 'wave-scene-3',
  },
  {
    key: 'Video prototype',
    description: 'Turn a storyboard into a short clip without switching vendors.',
    scene: 'wave-scene-4',
  },
  {
    key: 'Data extraction',
    description:
      'Parse invoices and forms with a text model and structured output.',
    scene: 'wave-scene-2',
  },
  {
    key: 'Voice notes',
    description:
      'Transcribe interviews and summarise them in the same request flow.',
    scene: 'wave-scene-1',
  },
] as const

export function GallerySection() {
  const { t } = useTranslation()

  return (
    <section className="wave-section wave-gallery" id="wave-gallery">
      <div className="wave-container">
        <div className="wave-section-intro">
          <div className="wave-section-heading">
            <p className="wave-eyebrow">{t('Inspiration')}</p>
            <h2 className="wave-section-title">
              {t('Ways teams put the gateway to work.')}
            </h2>
          </div>
        </div>
      </div>
      <div className="wave-container">
        <div className="wave-gallery-window">
          <div className="wave-gallery-track">
            {CARDS.map((card) => (
              <article key={card.key} className="wave-gallery-card">
                <span className={`wave-gallery-art ${card.scene}`} aria-hidden="true" />
                <h3>{t(card.key)}</h3>
                <p>{t(card.description)}</p>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
