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

import { NotFoundPage } from './pages/not-found'
import { HomePage } from './pages/home'
import { usePricing } from './hooks/use-pricing'
import { useWaveStatus } from './hooks/use-wave-status'

export default function App() {
  const status = useWaveStatus()
  const { state, reload } = usePricing()

  const path = window.location.pathname
  const isHome = path === '/' || path === '/index.html'

  if (!isHome) {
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
