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

import { ArrowUpRight, Pause, Play } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import hero1 from '../assets/hero-1.svg'
import hero2 from '../assets/hero-2.svg'
import hero3 from '../assets/hero-3.svg'
import hero4 from '../assets/hero-4.svg'

type HeroSlide = {
  index: string
  announcementKey: string
  titleKey: string
  descriptionKey: string
  primaryKey: string
  secondaryKey: string
  primaryHref: string
  secondaryHref: string
  image: string
}

const SLIDES: HeroSlide[] = [
  {
    index: '01',
    announcementKey: 'Build with AI. Ship with confidence.',
    titleKey: 'All your models. One gateway.',
    descriptionKey:
      'Discover, compare and call text, image, video and audio models through a single endpoint.',
    primaryKey: 'Start building',
    secondaryKey: 'Read the API guide',
    primaryHref: '#featured-models',
    secondaryHref: '#wave-workspace',
    image: hero1,
  },
  {
    index: '02',
    announcementKey: 'Compare before you commit.',
    titleKey: 'Pick the model that fits your budget and latency.',
    descriptionKey:
      'See the ratio and price for every model before you send a request.',
    primaryKey: 'Compare models',
    secondaryKey: 'Model capabilities',
    primaryHref: '#featured-models',
    secondaryHref: '#wave-selection',
    image: hero2,
  },
  {
    index: '03',
    announcementKey: 'One key. Every provider.',
    titleKey: 'Create a key once and switch models without rewriting your integration.',
    descriptionKey:
      'Send the same request shape to every supported provider and keep your client code stable.',
    primaryKey: 'Open the workspace',
    secondaryKey: 'Read the API guide',
    primaryHref: '#wave-workspace',
    secondaryHref: '#wave-workspace',
    image: hero3,
  },
  {
    index: '04',
    announcementKey: 'Transparent pricing.',
    titleKey: 'Know what every request costs.',
    descriptionKey:
      'Each request is charged from the model ratio and group ratio configured for your account.',
    primaryKey: 'Compare models',
    secondaryKey: 'Model capabilities',
    primaryHref: '#featured-models',
    secondaryHref: '#wave-selection',
    image: hero4,
  },
]

export function Hero() {
  const { t } = useTranslation()
  const [active, setActive] = useState(0)
  const [playing, setPlaying] = useState(true)
  const timerRef = useRef<number | null>(null)

  const reducedMotion = useMemo(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }, [])

  useEffect(() => {
    if (!playing || reducedMotion) return
    timerRef.current = window.setInterval(() => {
      setActive((current) => (current + 1) % SLIDES.length)
    }, 6500)
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current)
    }
  }, [playing, reducedMotion])

  return (
    <section className="wave-hero" aria-label={t('Features')}>
      <div className="wave-hero-images" aria-hidden="true">
        {SLIDES.map((item, index) => (
          <div
            key={item.index}
            className="wave-hero-media"
            data-active={index === active}
          >
            <img src={item.image} alt="" />
          </div>
        ))}
      </div>
      <div className="wave-hero-shade" aria-hidden="true" />
      <div className="wave-container wave-hero-stage">
        <div className="wave-hero-copy">
          <h1 className="wave-hero-headline">
            {t('AI model APIs, pricing and access.')}
          </h1>
          <div aria-live={playing ? 'off' : 'polite'}>
            {SLIDES.map((item, index) => (
              <div
                key={item.index}
                className="wave-hero-message"
                data-active={index === active}
                aria-hidden={index !== active}
              >
                <div className="wave-hero-announcement">
                  <span>{item.index}</span>
                  {t(item.announcementKey)}
                </div>
                <h2 className="wave-hero-title">{t(item.titleKey)}</h2>
                <p>{t(item.descriptionKey)}</p>
                <div className="wave-button-row">
                  <a className="wave-button wave-button-gold" href={item.primaryHref}>
                    {t(item.primaryKey)}
                    <ArrowUpRight aria-hidden="true" />
                  </a>
                  <a className="wave-button wave-button-outline" href={item.secondaryHref}>
                    {t(item.secondaryKey)}
                    <ArrowUpRight aria-hidden="true" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="wave-hero-side">
          <div className="wave-hero-thumbs">
            {SLIDES.map((item, index) => (
              <button
                key={item.index}
                type="button"
                className="wave-hero-thumb"
                data-active={index === active}
                aria-label={t(item.titleKey)}
                aria-pressed={index === active}
                onClick={() => setActive(index)}
              >
                <img src={item.image} alt="" />
              </button>
            ))}
          </div>
          <button
            type="button"
            className="wave-hero-autoplay"
            aria-label={playing ? t('Pause slideshow') : t('Play slideshow')}
            onClick={() => setPlaying((value) => !value)}
          >
            {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </section>
  )
}
