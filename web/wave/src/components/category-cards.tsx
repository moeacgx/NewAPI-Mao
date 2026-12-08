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

import { AudioLines, Image, Type, Video } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import categoryAudio from '../assets/category-audio.svg'
import categoryImage from '../assets/category-image.svg'
import categoryText from '../assets/category-text.svg'
import categoryVideo from '../assets/category-video.svg'
import { WaveLink as Link } from './wave-link'

const CATEGORIES = [
  { key: 'Image', description: 'Text to image and image editing', image: categoryImage, icon: Image },
  { key: 'Video', description: 'Text and image to video tasks', image: categoryVideo, icon: Video },
  { key: 'Audio', description: 'Speech synthesis and transcription', image: categoryAudio, icon: AudioLines },
  { key: 'Text', description: 'Chat, reasoning and structured output', image: categoryText, icon: Type },
] as const

export function CategoryCards() {
  const { t } = useTranslation()

  return (
    <div className="wave-category-grid">
      {CATEGORIES.map((category) => {
        const Icon = category.icon
        return (
          <Link
            key={category.key}
            className="wave-category-card"
            to={`/pricing?type=${category.key.toLowerCase()}`}
          >
            <img src={category.image} alt="" />
            <Icon size={20} aria-hidden="true" />
            <h3>{t(category.key)}</h3>
            <p>{t(category.description)}</p>
          </Link>
        )
      })}
    </div>
  )
}
