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

import { useEffect, useState } from 'react'

import { mapStatusDataToConfig } from '@/hooks/use-system-config'
import { useSystemConfigStore } from '@/stores/system-config-store'

export type WaveStatus = {
  /** Recharge rate: how much display currency buys 1 USD of credit. */
  priceRate: number
  /** Real USD exchange rate used by the pricing display. */
  usdExchangeRate: number
  loaded: boolean
}

function toPositive(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * Load the public site status once and hydrate the shared system config store.
 * Returns the two rates the dashboard price helpers expect.
 */
export function useWaveStatus(): WaveStatus {
  const [status, setStatus] = useState<WaveStatus>({
    priceRate: 1,
    usdExchangeRate: 1,
    loaded: false,
  })

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/status', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Failed to load status')
        return response.json()
      })
      .then((payload: { success?: boolean; data?: Record<string, unknown> }) => {
        if (!payload.success || !payload.data) return
        useSystemConfigStore
          .getState()
          .setConfig(mapStatusDataToConfig(payload.data as never))
        const priceRate = toPositive(payload.data.price, 1)
        setStatus({
          priceRate: Math.max(priceRate, 0.001),
          usdExchangeRate: Math.max(
            toPositive(payload.data.usd_exchange_rate, priceRate),
            0.001
          ),
          loaded: true,
        })
      })
      .catch(() => {
        // Keep the bundled defaults; the page still renders.
      })
    return () => controller.abort()
  }, [])

  return status
}
