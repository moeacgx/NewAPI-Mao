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
import { Link } from '@tanstack/react-router'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { ComboboxInput } from '@/components/ui/combobox-input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { fetchTokenKey, getApiKey, searchApiKeys } from '@/features/keys/api'
import { ApiKeysMutateDrawer } from '@/features/keys/components/api-keys-mutate-drawer'
import { ApiKeysProvider } from '@/features/keys/components/api-keys-provider'
import { buildCCSwitchURL } from '@/features/keys/lib/cc-switch'
import { getTokenModels } from '@/features/playground/api'
import { copyToClipboard } from '@/lib/copy-to-clipboard'

import type { GuideHost } from '../../../shared/connect-guide/host'

export const guideHost: GuideHost = {
  keyPath: '/keys',
  logPath: '/usage-logs/common',
  async listKeys(page, signal) {
    const result = await searchApiKeys(
      { p: page, size: 100, status: 1 },
      signal,
      { skipErrorHandler: true, skipBusinessError: true }
    )
    if (!result.success || !result.data) throw new Error(result.message)
    return result.data
  },
  async getKey(id) {
    const result = await getApiKey(id)
    if (!result.success || !result.data) throw new Error(result.message)
    return result.data
  },
  async readKey(id) {
    const result = await fetchTokenKey(id)
    if (!result.success || !result.data?.key) throw new Error(result.message)
    return result.data.key
  },
  getModels(id, signal) {
    // 已失效的 API 密钥也会返回 401，由指南提示重试，避免注销控制台会话。
    return getTokenModels(id, {
      signal,
      skipAuthRefresh: true,
      skipErrorHandler: true,
      skipBusinessError: true,
    })
  },
  buildCCSwitchURL,
  copy: copyToClipboard,
  notify(message, error) {
    if (error) toast.error(message)
    else toast.success(message)
  },
  Link: (props) => (
    <Link
      to='/connect/$guide'
      params={{ guide: props.page }}
      search={{ tool: props.tool }}
      className={props.className}
    >
      {props.children}
    </Link>
  ),
  Button: (props) => (
    <Button
      type='button'
      disabled={props.disabled}
      onClick={props.onClick}
      variant={props.kind === 'primary' ? 'default' : props.kind || 'outline'}
      className={props.kind === 'link' ? 'h-auto px-0 py-1 text-[13px]' : 'h-9'}
    >
      {props.children}
    </Button>
  ),
  Picker: function GuidePicker(props) {
    const { t } = useTranslation()
    const id = useId()
    return (
      <>
        <label htmlFor={id} className='sr-only'>
          {props.label}
        </label>
        <ComboboxInput
          id={id}
          options={props.options}
          value={props.value}
          onValueChange={props.onChange}
          placeholder={props.label}
          emptyText={t('No results found')}
          className='h-9'
        />
      </>
    )
  },
  Tabs: (props) => (
    <Tabs
      value={props.value}
      onValueChange={(value) => props.onChange(String(value))}
      className='cg-tabs'
    >
      <TabsList
        variant={props.line ? 'line' : 'default'}
        aria-label={props.label}
        className='max-w-full'
      >
        {props.options.map((item) => (
          <TabsTrigger key={item.value} value={item.value}>
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={props.value} className='cg-stack'>
        {props.children}
      </TabsContent>
    </Tabs>
  ),
  Dialog: (props) => (
    <Dialog
      open
      title={props.title}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      contentClassName='sm:max-w-md'
      initialFocus={false}
      footer={props.footer}
    >
      {props.children}
    </Dialog>
  ),
  CreateKey: (props) => (
    <ApiKeysProvider>
      <ApiKeysMutateDrawer
        open
        onCreated={props.onCreated}
        onOpenChange={(open) => {
          if (!open) props.onClose()
        }}
      />
    </ApiKeysProvider>
  ),
}
