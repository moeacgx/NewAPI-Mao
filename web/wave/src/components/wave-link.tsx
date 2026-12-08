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

import type { MouseEvent, ReactNode } from 'react'

import { navigate } from '../lib/navigation'

export type WaveLinkProps = {
  to: string
  className?: string
  children?: ReactNode
  onNavigate?: () => void
  replace?: boolean
  'aria-label'?: string
  'aria-current'?: 'page' | undefined
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void
}

/** Same-document link that keeps modifier clicks behaving like a real anchor. */
export function WaveLink(props: WaveLinkProps) {
  const { to, onNavigate, replace, ...rest } = props
  return (
    <a
      href={to}
      {...rest}
      onClick={(event) => {
        props.onClick?.(event)
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return
        }
        event.preventDefault()
        navigate(to, { replace })
        onNavigate?.()
      }}
    >
      {props.children}
    </a>
  )
}
