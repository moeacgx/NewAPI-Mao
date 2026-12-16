import type { ComponentType, ReactNode } from 'react'

export const TokenCount: {
  (props: { value: number | null | undefined }): ReactNode
  format(value: number | null | undefined): string
}

export function CacheBadge(props: {
  row: { cache_ratio: number | null | undefined }
  t: (key: string) => string
}): ReactNode

export function ImpactExplorer(props: {
  tab: string
  params: URLSearchParams
  range: string
  options?: {
    groups: Array<{ code: string; name: string }>
    channels: Array<{ channel_id: number; channel_name: string }>
  }
  health?: {
    level: string
    scope?: string
    window: {
      current_start_timestamp: number
      current_end_timestamp: number
      baseline_start_timestamp: number
      baseline_end_timestamp: number
    }
  }
  refreshKey?: number
  Button: ComponentType<{
    children?: ReactNode
    onClick?: () => void
    disabled?: boolean
  }>
  load: (url: string, signal: AbortSignal) => Promise<unknown>
}): ReactNode
