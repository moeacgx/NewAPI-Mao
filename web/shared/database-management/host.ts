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
import { createContext, useContext, type ComponentType, type ReactNode } from 'react'

import type { Request } from './api'

export type Tab = 'overview' | 'backup' | 'history' | 'cleanup'
export type FieldProps = {
  label: string
  type?: 'password' | 'number' | 'text'
  min?: number
  max?: number
  placeholder?: string
  value: string
  disabled?: boolean
  invalid?: boolean
  onChange: (value: string) => void
}
export type TableRow = { key: string; cells: ReactNode[] }

export type DatabaseHost = {
  request: Request
  success: (message: string) => void
  error: (message: string) => void
  Card: ComponentType<{ children: ReactNode }>
  Button: ComponentType<{
    kind?: 'primary' | 'danger'
    disabled?: boolean
    onClick: () => void
    children: ReactNode
  }>
  Field: ComponentType<FieldProps>
  Switch: ComponentType<{
    label: string
    checked: boolean
    disabled: boolean
    onChange: (checked: boolean) => void
  }>
  Tabs: ComponentType<{
    label: string
    value: Tab
    options: { value: Tab; label: string }[]
    onChange: (tab: Tab) => void
    children: ReactNode
  }>
  Table: ComponentType<{ headings: string[]; rows: TableRow[] }>
  Confirm: ComponentType<{
    title: string
    description: string
    confirmText: string
    onCancel: () => void
    onConfirm: () => void
  }>
}

export const HostContext = createContext<DatabaseHost | null>(null)

export function useDatabaseHost() {
  const host = useContext(HostContext)
  if (!host) throw new Error('DatabaseHost')
  return host
}
