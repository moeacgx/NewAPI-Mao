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

import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import gallery1 from '../assets/gallery-1.svg'
import gallery2 from '../assets/gallery-2.svg'
import gallery3 from '../assets/gallery-3.svg'
import gallery4 from '../assets/gallery-4.svg'
import gallery5 from '../assets/gallery-5.svg'

const CARDS = [
  { image: gallery1, key: 'Product copywriter', category: 'text' },
  { image: gallery2, key: 'Image pipeline', category: 'image' },
  { image: gallery3, key: 'Video prototype', category: 'video' },
  { image: gallery4, key: 'Support assistant', category: 'audio' },
  { image: gallery5, key: 'Data extraction', category: 'text' },
] as const

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Image' },
  { key: 'video', label: 'Video' },
  { key: 'audio', label: 'Audio' },
] as const

type FilterKey = (typeof FILTERS)[number]['key']

export function GallerySection() {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<FilterKey>('all')
  const cards = CARDS.filter((card) => filter === 'all' || card.category === filter)

  return (
    <section className="wave-section wave-gallery" id="wave-gallery">
      <div className="wave-container">
        <div className="wave-section-intro">
          <p className="wave-eyebrow">{t('Visual inspiration')}</p>
          <h2 className="wave-section-title">
            {t('Start with a spark.')}
            <br />
            {t('See where it takes you.')}
          </h2>
          <p className="wave-section-description">
            {t(
              'Explore a world of creative possibilities, from still images to motion and sound.'
            )}
          </p>
        </div>
        <div className="wave-filter-tabs" role="group" aria-label={t('Visual inspiration')}>
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              className="wave-filter-tab"
              aria-pressed={filter === item.key}
              onClick={() => setFilter(item.key)}
            >
              {t(item.label)}
            </button>
          ))}
        </div>
      </div>
      <div className="wave-gallery-window">
        <div className="wave-gallery-track">
          {[0, 1].map((copy) => (
            <div className="wave-gallery-row" key={copy}>
              {cards.map((card) => (
                <figure className="wave-gallery-card" key={`${copy}-${card.key}`}>
                  <img src={card.image} alt="" />
                  <figcaption>{t(card.key)}</figcaption>
                </figure>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
