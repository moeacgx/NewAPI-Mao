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

import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { RichContent } from '@/components/rich-content'
import { isLikelyHtml } from '@/lib/content-format'

import { BenefitsSection } from '../components/benefits-section'
import { CategoryCards } from '../components/category-cards'
import { CtaSection } from '../components/cta-section'
import { FaqSection } from '../components/faq-section'
import { FeaturedModels } from '../components/featured-models'
import { GallerySection } from '../components/gallery-section'
import { Hero } from '../components/hero'
import { ProviderRail } from '../components/provider-rail'
import { SelectionSection } from '../components/selection-section'
import { SiteAnnouncement } from '../components/site-announcement'
import { SiteFooter } from '../components/site-footer'
import { SiteHeader } from '../components/site-header'
import { WorkspaceSection } from '../components/workspace-section'
import { useAnnouncement } from '../hooks/use-announcement'
import { useHomePageContent } from '../hooks/use-home-page-content'
import type { PricingState } from '../hooks/use-pricing'
import type { PricingModel, PricingVendor } from '../lib/pricing'
import { useWaveTheme } from '../lib/theme'

type HomePageProps = {
  state: PricingState
  reload: () => void
  priceRate: number
  usdExchangeRate: number
}

export function HomePage(props: HomePageProps) {
  const { t, i18n } = useTranslation()
  const { theme } = useWaveTheme()
  const announcement = useAnnouncement()
  const homeContent = useHomePageContent()
  const iframeRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    if (!homeContent.isUrl) return
    try {
      iframeRef.current?.contentWindow?.postMessage({ themeMode: theme }, '*')
      iframeRef.current?.contentWindow?.postMessage({ lang: i18n.language }, '*')
    } catch {
      // Cross-origin frames may reject access while navigating.
    }
  }, [homeContent.isUrl, theme, i18n.language])

  let models: PricingModel[] = []
  let vendors: PricingVendor[] = []
  if (props.state.status === 'ready') {
    models = props.state.data.data
    vendors = props.state.data.vendors ?? []
  }

  const showCustomContent = homeContent.isLoaded && homeContent.content !== ''

  let main
  if (showCustomContent) {
    if (homeContent.isUrl) {
      main = (
        <iframe
          ref={iframeRef}
          src={homeContent.content}
          className="wave-custom-frame"
          title={t('Custom Home Page')}
          sandbox="allow-forms allow-popups allow-popups-to-escape-sandbox allow-scripts allow-top-navigation-by-user-activation"
          onLoad={() => {
            try {
              iframeRef.current?.contentWindow?.postMessage({ themeMode: theme }, '*')
              iframeRef.current?.contentWindow?.postMessage({ lang: i18n.language }, '*')
            } catch {
              // Ignore cross-origin rejections.
            }
          }}
        />
      )
    } else {
      main = (
        <div className="wave-container wave-custom-content">
          <RichContent
            mode={isLikelyHtml(homeContent.content) ? 'html' : 'markdown'}
            htmlVariant="isolated"
            content={homeContent.content}
            className="custom-home-content"
          />
        </div>
      )
    }
  } else {
    main = (
      <>
        <Hero />
        <ProviderRail vendors={vendors} />
        <WorkspaceSection />
        <div className="wave-container">
          <CategoryCards />
        </div>
        <FeaturedModels
          state={props.state}
          reload={props.reload}
          priceRate={props.priceRate}
          usdExchangeRate={props.usdExchangeRate}
        />
        <BenefitsSection />
        <GallerySection />
        <SelectionSection />
        <FaqSection />
        <CtaSection />
      </>
    )
  }

  return (
    <div className="wave-page" data-announcement={!announcement.dismissed}>
      <a className="wave-skip-link" href="#home-content">
        {t('Skip to content')}
      </a>
      {announcement.dismissed ? null : (
        <SiteAnnouncement onDismiss={announcement.dismiss} />
      )}
      <SiteHeader models={models} vendors={vendors} />
      <main id="home-content">{main}</main>
      <SiteFooter models={models} />
    </div>
  )
}
