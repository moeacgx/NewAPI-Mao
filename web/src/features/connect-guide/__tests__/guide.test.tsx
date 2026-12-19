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
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

import { ConnectGuide } from '../../../../shared/connect-guide'
import type { Guide, Tool } from '../../../../shared/connect-guide/catalog'
import type { GuideHost, Option } from '../../../../shared/connect-guide/host'
import { guideHost } from '../host'

const first = {
  id: 71,
  status: 1,
  name: 'One',
  key: 'aaa****0001',
  expired_time: -1,
  unlimited_quota: true,
  remain_quota: 0,
}
const second = { ...first, id: 72, name: 'Two', key: 'bbb****0002' }
const provider = {
  name: '示例',
  base: 'https://api.example.test',
  homepage: 'https://example.test',
}

function renderGuide(
  page: Guide,
  overrides: Partial<GuideHost> = {},
  tool: Tool = 'cc-switch'
) {
  const host: GuideHost = {
    ...guideHost,
    listKeys: async () => ({
      items: [first, second],
      page_size: 100,
      total: 2,
    }),
    readKey: vi.fn(async () => 'example-only'),
    getModels: async () => [{ value: 'model-a', label: 'model-a' }],
    ...overrides,
  }
  const routeTree = createRootRoute({
    component: () => (
      <ConnectGuide page={page} tool={tool} provider={provider} host={host} />
    ),
  })
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(<RouterProvider router={router} />)
  return host
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((accept) => {
    resolve = accept
  })
  return { promise, resolve }
}

async function selectSecond() {
  const box = await screen.findByRole('combobox', { name: 'Connection key' })
  fireEvent.focus(box)
  fireEvent.mouseDown(await screen.findByRole('option', { name: /Two/ }))
}

describe('接入指南的密钥和模型', () => {
  test('手动配置默认隐藏密钥，锁定后恢复占位符', async () => {
    const user = userEvent.setup()
    const copy = vi.fn(async (_value: string) => true)
    const host = renderGuide('codex', { copy })
    await user.click(
      await screen.findByRole('tab', { name: 'Manual configuration' })
    )
    await user.click(await screen.findByRole('tab', { name: 'auth.json' }))
    expect(screen.getByText(/"YOUR_API_KEY"/)).toBeVisible()
    expect(host.readKey).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Unlock key' }))
    expect(await screen.findByText(/sk-example-only/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: /Copy.*auth.json/ }))
    expect(JSON.parse(copy.mock.calls[0][0])).toEqual({
      OPENAI_API_KEY: 'sk-example-only',
    })
    await user.click(screen.getByRole('button', { name: 'Lock key' }))
    expect(screen.queryByText(/sk-example-only/)).toBeNull()
    expect(screen.getByText(/"YOUR_API_KEY"/)).toBeVisible()
    expect(
      screen.getByRole('button', { name: /Copy.*auth.json/ })
    ).toBeVisible()
  })

  test('切换接入方式后，迟到的解锁响应不能打开旧导入框或填入明文', async () => {
    const response = deferred<string>()
    const user = userEvent.setup()
    renderGuide('pi', { readKey: () => response.promise })
    await user.click(
      await screen.findByRole('button', { name: 'Unlock and import' })
    )
    await user.click(screen.getByRole('tab', { name: 'Manual configuration' }))
    await act(async () => response.resolve('stale-key'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(/"apiKey"/)).toHaveTextContent('YOUR_API_KEY')
  })

  test('重新打开导入框时，等待本次模型查询完成后才能导入', async () => {
    const response = deferred<Option[]>()
    const user = userEvent.setup()
    const load = vi
      .fn()
      .mockResolvedValueOnce([{ label: 'old', value: 'old' }])
      .mockReturnValueOnce(response.promise)
    renderGuide('cc-switch', { getModels: load })
    await user.click(
      await screen.findByRole('button', { name: 'Unlock and import' })
    )
    await screen.findByDisplayValue('old')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Preview import' }))
    const open = await screen.findByRole('button', { name: 'Open CC Switch' })
    expect(open).toBeDisabled()
    await act(async () => response.resolve([{ label: 'new', value: 'new' }]))
    expect(screen.getByDisplayValue('new')).toBeVisible()
    expect(open).toBeEnabled()
  })

  test('新建的同名令牌已离开第一页时，按返回的 ID 选中并重新锁定', async () => {
    const user = userEvent.setup()
    const created = { ...first, id: 85, key: 'ccc****0085' }
    const getKey = vi.fn(async () => created)
    renderGuide('cc-switch', {
      getKey,
      CreateKey: ({ onCreated, onClose }) => (
        <button
          type='button'
          onClick={() => {
            onCreated(created.id)
            onClose()
          }}
        >
          Save
        </button>
      ),
    })
    await user.click(await screen.findByRole('button', { name: 'Unlock key' }))
    await user.click(screen.getByRole('button', { name: 'Create API Key' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByDisplayValue(/0085/)).toBeVisible()
    expect(getKey).toHaveBeenCalledWith(created.id)
    expect(screen.getByRole('button', { name: 'Unlock key' })).toBeEnabled()
  })

  test('更换令牌后丢弃上一个令牌迟到的模型及明文', async () => {
    const modelResponse = deferred<Option[]>()
    const keyResponse = deferred<string>()
    const user = userEvent.setup()
    renderGuide('pi', {
      getModels: async (id) =>
        id === first.id
          ? modelResponse.promise
          : [{ label: 'new-model', value: 'new-model' }],
      readKey: () => keyResponse.promise,
    })
    await user.click(
      await screen.findByRole('tab', { name: 'Manual configuration' })
    )
    await user.click(await screen.findByRole('button', { name: 'Unlock key' }))
    await selectSecond()
    await screen.findByText(/"new-model"/)
    await act(async () => {
      modelResponse.resolve([{ label: 'outdated', value: 'outdated' }])
      keyResponse.resolve('outdated')
    })
    expect(screen.queryByText(/outdated/)).toBeNull()
    expect(screen.getByText(/"new-model"/)).toHaveTextContent('YOUR_API_KEY')
  })

  test('加载更多时跳过禁用、过期和额度耗尽的令牌', async () => {
    const user = userEvent.setup()
    renderGuide('cc-switch', {
      listKeys: async (page) => ({
        total: 4,
        page_size: 3,
        items:
          page === 1
            ? [
                { ...first, status: 2 },
                { ...first, expired_time: 10 },
                { ...first, unlimited_quota: false },
              ]
            : [second],
      }),
    })
    await user.click(await screen.findByRole('button', { name: 'Load more' }))
    expect(
      await screen.findByRole('combobox', { name: 'Connection key' })
    ).toHaveDisplayValue(/Two/)
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  test('magpie 允许没有密钥时预览导入，打开前不读取明文', async () => {
    const user = userEvent.setup()
    const host = renderGuide(
      'magpie',
      { listKeys: async () => ({ items: [], total: 0, page_size: 100 }) },
      'magpie'
    )
    await user.click(
      await screen.findByRole('button', { name: 'Enter later in magpie' })
    )
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'https://api.example.test'
    )
    expect(host.readKey).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  test('模型加载失败可重试，空模型时禁用 CC Switch 导入', async () => {
    const user = userEvent.setup()
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce([])
    renderGuide('cc-switch', { getModels: load })
    await user.click(
      await screen.findByRole('button', { name: 'Unlock and import' })
    )
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(
      screen.getByRole('button', { name: 'Open CC Switch' })
    ).toBeDisabled()
    await user.click(retry)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No models found'
    )
    expect(
      screen.getByRole('button', { name: 'Open CC Switch' })
    ).toBeDisabled()
  })
})
