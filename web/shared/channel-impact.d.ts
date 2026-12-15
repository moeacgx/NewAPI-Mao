import type { ComponentType, ReactNode } from 'react'

export function ImpactExplorer(props: {
  tab: string
  params: URLSearchParams
  range: string
  Button: ComponentType<{
    children?: ReactNode
    onClick?: () => void
    disabled?: boolean
  }>
  load: (url: string, signal: AbortSignal) => Promise<unknown>
}): ReactNode
