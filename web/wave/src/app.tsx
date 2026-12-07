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

import { useEffect } from 'react'

import { mapStatusDataToConfig } from '@/hooks/use-system-config'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { NotFoundPage } from './pages/not-found'
import { HomePage } from './pages/home'
import { usePricing } from './hooks/use-pricing'

function useSystemConfigBootstrap() {
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/status', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Failed to load status')
        return response.json()
      })
      .then((payload: { success?: boolean; data?: Record<string, unknown> }) => {
        if (!payload.success) return
        useSystemConfigStore
          .getState()
          .setConfig(mapStatusDataToConfig(payload.data as never))
      })
      .catch(() => {
        // The page still renders with the bundled defaults.
      })
    return () => controller.abort()
  }, [])
}

export default function App() {
  useSystemConfigBootstrap()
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

  return <HomePage state={state} reload={reload} />
}
