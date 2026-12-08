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

import { useCallback, useEffect, useState } from 'react'

import { fetchPricing, type PricingData } from '../lib/pricing'

export type PricingState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: PricingData }

export function usePricing() {
  const [state, setState] = useState<PricingState>({ status: 'loading' })
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setState({ status: 'loading' })
    fetchPricing(controller.signal)
      .then((data) => setState({ status: 'ready', data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        void error
        setState({ status: 'error' })
      })
    return () => controller.abort()
  }, [reloadToken])

  const reload = useCallback(() => setReloadToken((value) => value + 1), [])

  return { state, reload }
}
