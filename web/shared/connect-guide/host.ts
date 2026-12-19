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
import {
  createContext,
  useContext,
  type ComponentType,
  type ReactNode,
} from 'react'

import type { Guide, Tool } from './catalog'
import type { ccSwitchOptions } from './config'

export type APIKey = {
  id: number
  name: string
  key: string
  status: number
  expired_time: number
  unlimited_quota: boolean
  remain_quota: number
}

export type KeyPage = { items: APIKey[]; total: number; page_size: number }
export type Option = { label: string; value: string }
export type ButtonProps = {
  kind?: 'primary' | 'outline' | 'link'
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}
export type PickerProps = {
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
}
export type TabsProps = PickerProps & { children: ReactNode; line?: boolean }
export type DialogProps = {
  title: string
  children: ReactNode
  onClose: () => void
  footer: ReactNode
}
export type CreateProps = {
  onCreated: (id?: number) => void
  onClose: () => void
}
export type GuideLinkProps = {
  page: Guide
  tool?: Tool
  className?: string
  children: ReactNode
}

// 只在模板边界适配各自的组件和现有接口，页面状态和导入规则由两套控制台共用。
export interface GuideHost {
  keyPath: string
  logPath: string
  listKeys: (page: number, signal: AbortSignal) => Promise<KeyPage>
  getKey: (id: number) => Promise<APIKey>
  readKey: (id: number) => Promise<string>
  getModels: (id: number, signal: AbortSignal) => Promise<Option[]>
  buildCCSwitchURL: (options: ReturnType<typeof ccSwitchOptions>) => string
  copy: (value: string) => Promise<boolean>
  notify: (message: string, error?: boolean) => void
  Button: ComponentType<ButtonProps>
  Link: ComponentType<GuideLinkProps>
  Picker: ComponentType<PickerProps>
  Tabs: ComponentType<TabsProps>
  Dialog: ComponentType<DialogProps>
  CreateKey: ComponentType<CreateProps>
}

export const HostContext = createContext<GuideHost | null>(null)

export function useGuideHost() {
  const host = useContext(HostContext)
  if (!host) throw new Error('Missing HostContext')
  return host
}
