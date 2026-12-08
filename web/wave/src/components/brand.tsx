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

import { useSystemConfigStore } from '@/stores/system-config-store'

const FALLBACK_LOGO = '/logo.png'
const FALLBACK_NAME = 'NewAPI-Mao'

export function Brand() {
  const logo = useSystemConfigStore((state) => state.config.logo)
  const systemName = useSystemConfigStore((state) => state.config.systemName)
  const [failed, setFailed] = useState(false)

  return (
    <a className="wave-brand" href="/">
      <img
        src={failed || !logo ? FALLBACK_LOGO : logo}
        alt=""
        width={28}
        height={28}
        onError={() => setFailed(true)}
      />
      <span>{systemName || FALLBACK_NAME}</span>
    </a>
  )
}
