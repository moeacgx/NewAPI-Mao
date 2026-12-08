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

import { HomePage } from './pages/home'
import { ModelDetailPage } from './pages/model-detail'
import { NotFoundPage } from './pages/not-found'
import { PricingPage } from './pages/pricing'
import { usePricing } from './hooks/use-pricing'
import { useWaveStatus } from './hooks/use-wave-status'
import { matchModelRoute, useLocation } from './lib/navigation'

export default function App() {
  const status = useWaveStatus()
  const { state, reload } = usePricing()
  const { pathname } = useLocation()

  const modelName = matchModelRoute(pathname)

  if (pathname === '/pricing') {
    return (
      <PricingPage
        state={state}
        reload={reload}
        priceRate={status.priceRate}
        usdExchangeRate={status.usdExchangeRate}
      />
    )
  }

  if (modelName) {
    return (
      <ModelDetailPage
        modelName={modelName}
        state={state}
        reload={reload}
        priceRate={status.priceRate}
        usdExchangeRate={status.usdExchangeRate}
      />
    )
  }

  if (pathname !== '/') {
    return (
      <div className="wave-page">
        <NotFoundPage />
      </div>
    )
  }

  return (
    <HomePage
      state={state}
      reload={reload}
      priceRate={status.priceRate}
      usdExchangeRate={status.usdExchangeRate}
    />
  )
}
