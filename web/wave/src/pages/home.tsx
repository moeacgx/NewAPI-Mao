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

import { BenefitsSection } from '../components/benefits-section'
import { CtaSection } from '../components/cta-section'
import { FaqSection } from '../components/faq-section'
import { FeaturedModels } from '../components/featured-models'
import { GallerySection } from '../components/gallery-section'
import { Hero } from '../components/hero'
import { SelectionSection } from '../components/selection-section'
import { SiteFooter } from '../components/site-footer'
import { SiteHeader } from '../components/site-header'
import { WorkspaceSection } from '../components/workspace-section'
import type { PricingState } from '../hooks/use-pricing'
import type { PricingModel, PricingVendor } from '../lib/pricing'

type HomePageProps = {
  state: PricingState
  reload: () => void
}

export function HomePage(props: HomePageProps) {
  const { t } = useTranslation()
  let models: PricingModel[] = []
  let vendors: PricingVendor[] = []
  if (props.state.status === 'ready') {
    models = props.state.data.data
    vendors = props.state.data.vendors ?? []
  }

  return (
    <div className="wave-page">
      <a className="wave-skip-link" href="#home-content">
        {t('Skip to content')}
      </a>
      <SiteHeader models={models} vendors={vendors} />
      <main id="home-content">
        <Hero />
        <WorkspaceSection />
        <FeaturedModels state={props.state} reload={props.reload} />
        <BenefitsSection />
        <GallerySection />
        <SelectionSection />
        <FaqSection />
        <CtaSection />
      </main>
      <SiteFooter />
    </div>
  )
}
