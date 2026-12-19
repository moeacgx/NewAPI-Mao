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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'

const { createInstance } = await import('i18next')
const { I18nextProvider, initReactI18next } = await import('react-i18next')
const { QueryClient, QueryClientProvider } =
  await import('@tanstack/react-query')
const { api } = await import('@/lib/api')
const { ApiKeysProvider } = await import('../api-keys-provider')
const { ApiKeysMutateDrawer } = await import('../api-keys-mutate-drawer')
const { useAuthStore } = await import('@/stores/auth-store')

const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
})

type ApiMethod = (url: string, data?: unknown) => Promise<{ data: unknown }>
type MockableApi = {
  get: ApiMethod
  post: ApiMethod
}
type RenderedDrawer = {
  queryClient: InstanceType<typeof QueryClient>
}

const apiClient = api as unknown as MockableApi
const originalGet = apiClient.get
const originalPost = apiClient.post
let renderedDrawer: RenderedDrawer | null = null

const extraGroups = {
  team: { id: 33, name: '团队模型', desc: 'Team access', ratio: 1 },
  edu: { id: 44, name: '教育模型', desc: 'Education access', ratio: 1 },
  pro: { id: 55, name: '专业模型', desc: 'Professional access', ratio: 1 },
  ultra: { id: 66, name: '旗舰模型', desc: 'Ultimate access', ratio: 1 },
}

function installApiFixtures(
  createdPayloads: Array<Record<string, unknown>>,
  maxCount = 3
) {
  apiClient.get = async (url) => {
    switch (url) {
      case '/api/status':
        return { data: { data: { default_use_auto_group: true } } }
      case '/api/user/models':
        return { data: { success: true, data: [] } }
      case '/api/user/self/groups':
        return {
          data: {
            success: true,
            data: {
              auto: { desc: 'Automatic routing', ratio: 'auto' },
              ...extraGroups,
              default: {
                id: 11,
                name: 'Standard models',
                desc: 'Standard access',
                ratio: 1,
              },
              vip: {
                id: 22,
                name: 'Priority models',
                desc: 'Priority access',
                ratio: 2,
              },
            },
          },
        }
      case '/api/token/auto-groups':
        return {
          data: {
            success: true,
            data: { groups: ['vip', 'default'], max_count: maxCount },
          },
        }
      default:
        throw new Error(`Unexpected GET ${url}`)
    }
  }
  apiClient.post = async (url, data) => {
    expect(url).toBe('/api/token/')
    expect(data && typeof data === 'object').toBeTruthy()
    createdPayloads.push(data as Record<string, unknown>)
    return {
      data: { success: true, data: { id: 80 + createdPayloads.length } },
    }
  }
}

async function renderCreateDrawer(
  maxCount = 3,
  onCreated?: (id?: number) => void
): Promise<void> {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const freshAt = Date.now() + 60_000
  queryClient.setQueryData(
    ['status'],
    { default_use_auto_group: true },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['user-models'],
    { success: true, data: [] },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['user-groups'],
    {
      success: true,
      data: {
        auto: { desc: 'Automatic routing', ratio: 'auto' },
        ...extraGroups,
        default: {
          id: 11,
          name: 'Standard models',
          desc: 'Standard access',
          ratio: 1,
        },
        vip: {
          id: 22,
          name: 'Priority models',
          desc: 'Priority access',
          ratio: 2,
        },
      },
    },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['token-auto-groups'],
    {
      success: true,
      data: { groups: ['vip', 'default'], max_count: maxCount },
    },
    { updatedAt: freshAt }
  )
  renderedDrawer = { queryClient }

  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ApiKeysProvider>
          <ApiKeysMutateDrawer
            open
            onOpenChange={() => undefined}
            onCreated={onCreated}
          />
        </ApiKeysProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  await waitFor(
    () => {
      const saveButton = findButton('Save changes', false)
      expect(saveButton).toBeEnabled()
    },
    { timeout: 1500 }
  )
}

function findButton(text: string, required: true): HTMLButtonElement
function findButton(text: string, required: false): HTMLButtonElement | null
function findButton(text: string, required = true): HTMLButtonElement | null {
  const button = screen
    .queryAllByRole<HTMLButtonElement>('button')
    .find((candidate) => candidate.textContent?.includes(text))
  if (required && !button) {
    throw new Error(`Expected button containing "${text}"`)
  }
  return button ?? null
}

function getControlByLabel(labelText: 'Name' | 'Quantity'): HTMLInputElement
function getControlByLabel(labelText: 'Group'): HTMLButtonElement
function getControlByLabel(labelText: 'Auto group order'): HTMLElement
function getControlByLabel(labelText: string): HTMLElement {
  const label = [...document.querySelectorAll<HTMLLabelElement>('label')].find(
    (candidate) => candidate.textContent?.trim() === labelText
  )
  if (!label) {
    throw new Error(`Expected label "${labelText}"`)
  }

  const control =
    label.control ??
    label
      .closest('[data-slot="form-item"]')
      ?.querySelector<HTMLElement>(
        '[data-slot="form-control"], input, textarea, button[role="combobox"], [role="group"]'
      )
  if (!control) {
    throw new Error(`Expected control for label "${labelText}"`)
  }
  return control
}

function changeInput(input: HTMLInputElement, value: string): void {
  fireEvent.input(input, { target: { value } })
}

function selectComboboxOption(
  trigger: HTMLButtonElement,
  optionDescription: string
): void {
  fireEvent.click(trigger)
  const option = [
    ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
  ].find((candidate) => candidate.textContent?.includes(optionDescription))
  if (!option) {
    throw new Error(`Expected option containing "${optionDescription}"`)
  }
  fireEvent.click(option)
}

afterEach(() => {
  useAuthStore.getState().auth.setUser(null)
  apiClient.get = originalGet
  apiClient.post = originalPost
  localStorage.clear()
  if (renderedDrawer) {
    renderedDrawer.queryClient.clear()
    renderedDrawer = null
  }
})

describe('API keys mutate drawer Auto group integration', () => {
  test('接口返回零上限时六个显式分组可完整提交稳定身份', async () => {
    const payloads: Array<Record<string, unknown>> = []
    installApiFixtures(payloads, 0)
    await renderCreateDrawer(0)
    for (const description of [
      'Standard access',
      'Priority access',
      'Team access',
      'Education access',
      'Professional access',
      'Ultimate access',
    ]) {
      selectComboboxOption(getControlByLabel('Group'), description)
    }
    expect(screen.getByText('6 groups selected (unlimited)')).toBeVisible()
    expect(getControlByLabel('Group')).not.toHaveTextContent('旗舰模型')
    changeInput(getControlByLabel('Name'), 'unlimited-explicit')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(payloads).toHaveLength(1))
    expect(payloads[0]?.group_ids).toEqual([11, 22, 33, 44, 55, 66])
    expect(payloads[0]?.group).toBe('default,vip,team,edu,pro,ultra')
  })

  test('接口返回零上限时六组 Auto 快照不会被截断', async () => {
    const payloads: Array<Record<string, unknown>> = []
    installApiFixtures(payloads, 0)
    await renderCreateDrawer(0)
    for (const description of [
      'Priority access',
      'Standard access',
      'Team access',
      'Education access',
      'Professional access',
      'Ultimate access',
    ]) {
      const add = getControlByLabel(
        'Auto group order'
      ).querySelector<HTMLButtonElement>('button[role="combobox"]')
      if (!add) throw new Error('Expected Auto group order combobox')
      selectComboboxOption(add, description)
    }
    expect(screen.getByText('6 groups selected (unlimited)')).toBeVisible()
    changeInput(getControlByLabel('Name'), 'unlimited-auto')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(payloads).toHaveLength(1))
    expect(payloads[0]?.auto_groups).toEqual([
      'vip',
      'default',
      'team',
      'edu',
      'pro',
      'ultra',
    ])
    expect(payloads[0]?.group).toBe('auto')
  })

  test('管理员分别指定已选分组的渠道并提交稳定分组 ID', async () => {
    useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role: 10 })
    const payloads: Array<Record<string, unknown>> = []
    installApiFixtures(payloads)
    await renderCreateDrawer()
    selectComboboxOption(getControlByLabel('Group'), 'Standard access')
    selectComboboxOption(getControlByLabel('Group'), 'Priority access')
    fireEvent.change(
      await screen.findByRole('spinbutton', {
        name: 'Channel ID for Standard models',
      }),
      { target: { value: '952' } }
    )
    fireEvent.change(
      screen.getByRole('spinbutton', {
        name: 'Channel ID for Priority models',
      }),
      { target: { value: '958' } }
    )
    changeInput(getControlByLabel('Name'), 'channel-testing')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(payloads).toHaveLength(1))
    expect(payloads[0]?.group_channel_ids).toEqual({ '11': 952, '22': 958 })
    expect(payloads[0]?.group_ids).toEqual([11, 22])
  })

  test('普通用户选组后不显示限定渠道输入且不提交管理员字段', async () => {
    useAuthStore.getState().auth.setUser({ id: 2, username: 'user', role: 1 })
    const payloads: Array<Record<string, unknown>> = []
    installApiFixtures(payloads)
    await renderCreateDrawer()
    selectComboboxOption(getControlByLabel('Group'), 'Standard access')
    expect(
      screen.queryByRole('spinbutton', { name: /Channel ID for/ })
    ).not.toBeInTheDocument()
    changeInput(getControlByLabel('Name'), 'normal')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(payloads).toHaveLength(1))
    expect(payloads[0]).not.toHaveProperty('group_channel_ids')
  })

  test('管理员清空一个渠道并移除另一组后提交空限定', async () => {
    useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role: 10 })
    const payloads: Array<Record<string, unknown>> = []
    installApiFixtures(payloads)
    await renderCreateDrawer()
    selectComboboxOption(getControlByLabel('Group'), 'Standard access')
    selectComboboxOption(getControlByLabel('Group'), 'Priority access')
    const standard = await screen.findByRole('spinbutton', {
      name: 'Channel ID for Standard models',
    })
    fireEvent.change(standard, { target: { value: '952' } })
    fireEvent.change(
      screen.getByRole('spinbutton', {
        name: 'Channel ID for Priority models',
      }),
      { target: { value: '958' } }
    )
    fireEvent.change(standard, { target: { value: '' } })
    selectComboboxOption(getControlByLabel('Group'), 'Priority access')
    expect(
      screen.queryByRole('spinbutton', {
        name: 'Channel ID for Priority models',
      })
    ).not.toBeInTheDocument()
    changeInput(getControlByLabel('Name'), 'clear-pins')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(payloads).toHaveLength(1))
    expect(payloads[0]?.group_channel_ids).toEqual({})
    expect(payloads[0]?.group_ids).toEqual([11])
  })
  test('inherits the root Auto order and sends an empty override for every batch-created key', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    const onCreated = vi.fn()
    await renderCreateDrawer(3, onCreated)

    const groupTrigger = getControlByLabel('Group')
    expect(groupTrigger.textContent?.includes('auto')).toBe(true)
    expect(
      document.body.textContent?.includes(
        'Using the complete global Auto order (2 groups)'
      )
    ).toBe(true)
    expect(
      [
        ...document.querySelectorAll('[data-slot="global-auto-order-name"]'),
      ].map((item) => item.textContent)
    ).toEqual(['Priority models', 'Standard models'])
    expect(findButton('Restore global Auto', true).disabled).toBe(true)

    changeInput(getControlByLabel('Name'), 'batch')
    changeInput(getControlByLabel('Quantity'), '2')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(2))

    expect(onCreated).toHaveBeenCalledExactlyOnceWith(81)
    expect(createdPayloads.length).toBe(2)
    expect(createdPayloads[0]?.name).toBe('batch')
    for (const payload of createdPayloads) {
      expect(payload.group).toBe('auto')
      expect(payload.auto_groups).toEqual([])
      expect(payload.cross_group_retry).toBe(true)
      expect(payload.quota_period).toBe('none')
      expect(payload.quota_period_limit).toBe(0)
    }
  })

  test('批量创建中途网络中断时仍返回首个成功的令牌 ID', async () => {
    installApiFixtures([])
    apiClient.post = vi
      .fn<ApiMethod>()
      .mockResolvedValueOnce({ data: { success: true, data: { id: 97 } } })
      .mockRejectedValueOnce(new Error('offline'))
    const onCreated = vi.fn()
    await renderCreateDrawer(3, onCreated)
    changeInput(getControlByLabel('Name'), 'batch')
    changeInput(getControlByLabel('Quantity'), '2')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(onCreated).toHaveBeenCalledExactlyOnceWith(97))
  })

  test('preserves an unsaved custom order and mode after Auto to ordinary to Auto changes', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const autoOrderControl = getControlByLabel('Auto group order')
    const addGroupTrigger = autoOrderControl.querySelector<HTMLButtonElement>(
      'button[role="combobox"]'
    )
    if (!addGroupTrigger) {
      throw new Error('Expected Auto group order combobox')
    }
    selectComboboxOption(addGroupTrigger, 'Priority access')

    expect(
      document.querySelector('button[aria-label="Remove Priority models"]')
    ).toBeTruthy()
    expect(document.body.textContent?.includes('1 / 3 groups selected')).toBe(
      true
    )
    expect(findButton('Restore global Auto', true).disabled).toBe(false)

    const groupTrigger = getControlByLabel('Group')
    selectComboboxOption(groupTrigger, 'Standard access')
    expect(
      document.querySelector('button[aria-label="Remove Priority models"]')
    ).toBe(null)
    selectComboboxOption(groupTrigger, 'Automatic routing')

    expect(
      document.querySelector('button[aria-label="Remove Priority models"]')
    ).toBeTruthy()
    expect(document.body.textContent?.includes('1 / 3 groups selected')).toBe(
      true
    )
    expect(findButton('Restore global Auto', true).disabled).toBe(false)

    changeInput(getControlByLabel('Name'), 'custom')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.auto_groups).toEqual(['vip'])
  })

  test('disables another explicit group once the token reaches the configured limit', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads, 1)
    await renderCreateDrawer(1)

    const groupTrigger = getControlByLabel('Group')
    selectComboboxOption(groupTrigger, 'Standard access')
    expect(document.body.textContent?.includes('1 / 1 groups selected')).toBe(
      true
    )

    fireEvent.click(groupTrigger)
    const blocked = [
      ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
    ].find((candidate) => candidate.textContent?.includes('Priority access'))
    expect(blocked?.getAttribute('data-disabled')).toBe('true')
    if (!blocked) throw new Error('Expected the extra group option')
    fireEvent.click(blocked)
    expect(groupTrigger.textContent?.includes('Priority')).toBe(false)
    expect(
      document.body.textContent?.includes(
        'A token can select at most {{max}} groups'
      )
    ).toBe(false)

    changeInput(getControlByLabel('Name'), 'limited')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.group).toBe('default')
    expect(createdPayloads[0]?.group_ids).toEqual([11])
  })

  test('普通多选显示优先级列表并按调整后的顺序提交显式分组', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const groupTrigger = getControlByLabel('Group')
    selectComboboxOption(groupTrigger, 'Standard access')
    expect(
      screen.queryByRole('list', { name: 'Group priority order', hidden: true })
    ).not.toBeInTheDocument()
    selectComboboxOption(groupTrigger, 'Priority access')

    expect(
      screen.getByRole('list', { name: 'Group priority order', hidden: true })
    ).toBeInTheDocument()
    expect(screen.getByText('Custom Auto')).toBeVisible()
    expect(
      [...document.querySelectorAll('[data-slot="group-priority-index"]')].map(
        (item) => item.textContent
      )
    ).toEqual(['1', '2'])

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Move Priority models up',
        hidden: true,
      })
    )
    expect(
      screen.getByRole('button', {
        name: 'Move Priority models up',
        hidden: true,
      })
    ).toBeDisabled()

    changeInput(getControlByLabel('Name'), 'ordered-multi')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.group).toBe('vip,default')
    expect(createdPayloads[0]?.group_ids).toEqual([22, 11])
    expect(createdPayloads[0]?.group_mode).toBe('explicit')
    expect(createdPayloads[0]?.auto_groups).toEqual([])
  })

  test('从优先级列表移除到只剩一个分组时回到直接路由', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const groupTrigger = getControlByLabel('Group')
    selectComboboxOption(groupTrigger, 'Standard access')
    selectComboboxOption(groupTrigger, 'Priority access')
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Remove Priority models',
        hidden: true,
      })
    )

    expect(
      screen.queryByRole('list', { name: 'Group priority order', hidden: true })
    ).not.toBeInTheDocument()
    changeInput(getControlByLabel('Name'), 'collapsed')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.group).toBe('default')
    expect(createdPayloads[0]?.group_ids).toEqual([11])
    expect(createdPayloads[0]?.cross_group_retry).toBe(false)
  })
})
