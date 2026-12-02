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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))

import { SupplierApplicationManagement } from '../admin'
import { SupplierApplicationForm } from '../application-form'
import { MySupplierSubmissions } from '../my-submissions'
import type { SupplierApplicationAdmin } from '../types'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}))
// Only isolate third-party icon JSON assets; the page under test is real.
vi.mock('@lobehub/icons', () => ({}))
vi.mock('@hugeicons/core-free-icons', () => ({
  Cancel01Icon: [],
  UnfoldMoreIcon: [],
  Tick02Icon: [],
}))

function response<T>(data: T) {
  return { data: { success: true, message: '', data } }
}

function expectComposerDock(root: ParentNode) {
  const scroll = root.querySelector('[data-supplier-message-scroll]')
  const composer = root.querySelector('[data-supplier-composer]')
  expect(scroll).toBeInstanceOf(HTMLElement)
  expect(composer).toBeInstanceOf(HTMLElement)
  if (!(scroll instanceof HTMLElement) || !(composer instanceof HTMLElement)) {
    return
  }
  expect(scroll.contains(composer)).toBe(false)
  expect(scroll.parentElement).toBe(composer.parentElement)
  expect(scroll.parentElement?.style.display).toBe('flex')
  expect(scroll.parentElement?.style.flexDirection).toBe('column')
  expect(scroll.style.overflowY).toBe('auto')
  expect(scroll.style.flex).toMatch(/^1 1/)
  expect(scroll.style.minHeight).toBe('8rem')
  expect(parseFloat(scroll.style.paddingBottom)).toBeGreaterThan(0)
  expect(composer.style.flexShrink).toBe('0')
  expect(
    scroll.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  const facts = root.querySelector('[data-supplier-detail-facts]')
  if (facts) {
    expect(facts.contains(composer)).toBe(false)
    expect(
      facts.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  }
}

function Wrapper(props: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      })
  )
  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
}

const adminApplication: SupplierApplicationAdmin = {
  id: 9,
  user_id: 7,
  username: 'supplier-user',
  site_name: 'Long Supplier Site',
  site_url: 'https://supplier.example.com',
  contact_type: 'wechat',
  contact: 'wx-supplier-001',
  remark: 'Monthly settlement',
  status: 'pending',
  admin_note: 'Internal: price is high',
  handled_by: 0,
  handled_by_name: '',
  handled_at: 0,
  version: 3,
  created_at: 1792634400,
  updated_at: 1792634400,
  groups: [
    {
      id: 1,
      group_name: 'Official direct',
      platform: 'openai',
      ratio: 0.35,
      models: ['gpt-5'],
      description: 'concurrency 50',
    },
    {
      id: 2,
      group_name: 'Backup',
      platform: 'anthropic',
      ratio: 1.2,
      models: [],
      description: '',
    },
  ],
}

beforeEach(() => {
  window.localStorage.clear()
  navigate.mockReset()
  useAuthStore
    .getState()
    .auth.setBundle({
      access_token: 'test-access-token',
      token_type: 'Bearer',
      access_expires_at: 1_900_000_000,
      user: { id: 7, username: 'supplier-user', role: 1 },
      session: {
        sid: 'test-session',
        current: true,
        login_method: 'password',
        ip: '127.0.0.1',
        user_agent: 'test',
        created_at: 1_800_000_000,
        last_active_at: 1_800_000_000,
        expires_at: 1_900_000_000,
      },
    })
})
afterEach(() => {
  useAuthStore.getState().auth.reset()
  vi.resetAllMocks()
})

async function fillMinimalForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Site name'), '  My Site  ')
  await user.type(screen.getByLabelText('Contact'), 'wx-001')
  await user.type(screen.getByLabelText('Group name'), 'Direct')
}

describe('supplier application form', { timeout: 60_000 }, () => {
  it('blocks an empty submission with field errors and sends nothing', async () => {
    const user = userEvent.setup()
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, {
      wrapper: Wrapper,
    })
    await user.click(screen.getByRole('button', { name: 'Submit application' }))
    expect(await screen.findByText('Enter a site name.')).toBeVisible()
    expect(screen.getByText('Enter your contact details.')).toBeVisible()
    expect(screen.getByText('Enter a group name.')).toBeVisible()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('lets guests open the form and redirects only after saving on submit', async () => {
    const user = userEvent.setup()
    useAuthStore.getState().auth.reset()
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, {
      wrapper: Wrapper,
    })
    await user.type(screen.getByLabelText('Site name'), 'Unfinished site')
    await user.type(screen.getByLabelText('Contact'), 'guest-contact')
    await user.type(screen.getByLabelText('Group name'), 'Guest group')
    await user.clear(screen.getByLabelText('Ratio'))
    await user.type(screen.getByLabelText('Ratio'), '0.45')
    await user.type(
      screen.getByPlaceholderText('Type a model name and press Enter'),
      'guest-model{Enter}'
    )
    await user.click(screen.getByRole('button', { name: 'Submit application' }))

    expect(navigate).toHaveBeenCalledWith({
      to: '/sign-in',
      search: { redirect: '/supplier-applications' },
    })
    expect(api.get).not.toHaveBeenCalled()
    expect(api.post).not.toHaveBeenCalled()
    expect(
      JSON.parse(
        window.localStorage.getItem('supplier-application-draft:v1:guest')!
      )
    ).toMatchObject({
      site_name: 'Unfinished site',
      contact: 'guest-contact',
      groups: [
        expect.objectContaining({
          group_name: 'Guest group',
          ratio: '0.45',
          models: ['guest-model'],
        }),
      ],
    })
  })

  it('omits obvious credentials from drafts without changing the current form', async () => {
    useAuthStore.getState().auth.reset()
    const user = userEvent.setup()
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, { wrapper: Wrapper })
    const syntheticCredential = 'sk-proj-' + 'A'.repeat(20)
    await user.type(screen.getByLabelText('Site name'), 'Normal supplier site')
    await user.type(screen.getByLabelText('Contact'), syntheticCredential)
    await user.type(screen.getByLabelText('Group name'), 'Normal group')
    await user.type(screen.getByPlaceholderText('Type a model name and press Enter'), 'normal-model{Enter}')

    const serialized = window.localStorage.getItem('supplier-application-draft:v1:guest')
    expect(serialized).not.toBeNull()
    if (serialized === null) throw new Error('Draft was not stored')
    expect(serialized).not.toContain(syntheticCredential)
    expect(JSON.parse(serialized)).toMatchObject({
      site_name: 'Normal supplier site',
      contact: '',
      groups: [{ group_name: 'Normal group', models: ['normal-model'] }],
    })
    expect(screen.getByLabelText('Contact')).toHaveValue(syntheticCredential)
    expect(screen.getByText(/detection is limited/i)).toBeVisible()
  })

  it('filters URL userinfo from autosaved drafts without changing the form', () => {
    useAuthStore.getState().auth.reset()
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, { wrapper: Wrapper })
    const urlWithUserInfo = 'https://user:password@example.com'
    const encodedUserInfoUrl = new URL(urlWithUserInfo).href.replace('user:', '%75ser:')
    const siteUrl = screen.getByLabelText(/Site URL/)
    for (const candidate of [urlWithUserInfo, encodedUserInfoUrl, `${urlWithUserInfo}:port`]) {
      fireEvent.change(siteUrl, { target: { value: candidate } })
      const stored = window.localStorage.getItem('supplier-application-draft:v1:guest')
      expect(stored).not.toBeNull()
      expect(stored).not.toContain(candidate)
      expect(JSON.parse(stored!).site_url).toBe('')
      expect(siteUrl).toHaveValue(candidate)
    }
    expect(screen.getByText(/detection is limited/i)).toBeVisible()

    const publicUrl = 'https://example.com/@supplier?contact=a@example.com#%40docs'
    fireEvent.change(siteUrl, { target: { value: publicUrl } })
    fireEvent.change(screen.getByLabelText('Contact'), { target: { value: 'a@example.com' } })
    fireEvent.change(screen.getByLabelText(/Remarks/), {
      target: { value: `Supplier portal: ${urlWithUserInfo}` },
    })
    expect(JSON.parse(window.localStorage.getItem('supplier-application-draft:v1:guest')!)).toMatchObject({
      site_url: publicUrl, contact: 'a@example.com', remark: '',
    })
  })

  it.each([false, true])('clears historical URL credentials on login (mounted: %s)', (mounted) => {
    useAuthStore.getState().auth.reset()
    const urlWithUserInfo = 'https://user:password@example.com'
    window.localStorage.setItem('supplier-application-draft:v1:guest', JSON.stringify({
      site_name: 'Recovered supplier', site_url: urlWithUserInfo, contact_type: 'wechat',
      contact: 'safe-contact', remark: 'Safe note',
      groups: [{ group_name: 'Recovered group', platform: 'openai', ratio: '0.35', models: ['model-alpha'], description: 'Safe quote' }],
    }))
    if (mounted) render(<SupplierApplicationForm onSubmitted={vi.fn()} />, { wrapper: Wrapper })
    const writeDraft = vi.spyOn(window.localStorage, 'setItem')
    act(() => { useAuthStore.getState().auth.setUser({ id: 37, username: 'test-user', role: 1 }) })
    if (!mounted) render(<SupplierApplicationForm onSubmitted={vi.fn()} />, { wrapper: Wrapper })

    expect(screen.getByLabelText(/Site name/)).toHaveValue('Recovered supplier')
    expect(screen.getByLabelText(/Site URL/)).toHaveValue('')
    expect(screen.getByLabelText('Contact')).toHaveValue('safe-contact')
    expect(screen.getByText('model-alpha')).toBeVisible()
    expect(screen.getByText(/detection is limited/i)).toBeVisible()
    expect(window.localStorage.getItem('supplier-application-draft:v1:guest')).toBeNull()
    expect(window.localStorage.getItem('supplier-application-draft:v1:37')).toBeNull()
    expect(writeDraft.mock.calls.filter(([key]) => key.startsWith('supplier-application-draft:'))).toEqual([])
  })

  it('cleans obvious credentials from historical drafts and restores safe fields', () => {
    const syntheticCredential = 'sk-proj-' + 'A'.repeat(20)
    window.localStorage.setItem('supplier-application-draft:v1:guest', JSON.stringify({
      site_name: 'Recovered supplier',
      site_url: 'https://supplier.example',
      contact_type: 'wechat',
      contact: syntheticCredential,
      remark: 'Normal note',
      groups: [{
        group_name: 'Recovered group', platform: 'openai', ratio: '0.35',
        models: ['model-alpha'], description: 'Normal quote',
      }],
    }))
    useAuthStore.getState().auth.reset()
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, { wrapper: Wrapper })

    expect(screen.getByLabelText('Site name')).toHaveValue('Recovered supplier')
    expect(screen.getByLabelText('Contact')).toHaveValue('')
    expect(screen.getByText('model-alpha')).toBeVisible()
    expect(window.localStorage.getItem('supplier-application-draft:v1:guest')).toBeNull()
    expect(screen.getByText(/detection is limited/i)).toBeVisible()
  })

  it('does not fail when browser storage is unavailable', async () => {
    useAuthStore.getState().auth.reset()
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled')
    })
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled')
    })
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, {
      wrapper: Wrapper,
    })

    expect(screen.getByLabelText('Site name')).toBeVisible()
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Site name'), 'Still usable')
    await user.click(screen.getByRole('button', { name: 'Submit application' }))
    expect(navigate).toHaveBeenCalledWith({
      to: '/sign-in',
      search: { redirect: '/supplier-applications' },
    })
    expect(api.post).not.toHaveBeenCalled()
  })

  it('restores incomplete fields, dynamic groups, and model tags from browser storage', async () => {
    const draft = {
      site_name: 'Draft site',
      site_url: 'not-yet-valid',
      contact_type: 'wechat',
      contact: '',
      remark: 'Draft note',
      groups: [
        {
          group_name: 'Draft group',
          platform: 'anthropic',
          ratio: 'still editing',
          models: ['model-alpha', 'model-beta'],
          description: 'Group note',
        },
        {
          group_name: '',
          platform: 'openai',
          ratio: '1',
          models: [],
          description: '',
        },
      ],
    }
    window.localStorage.setItem(
      'supplier-application-draft:v1:guest',
      JSON.stringify(draft)
    )
    useAuthStore.getState().auth.reset()
    const { unmount } = render(
      <SupplierApplicationForm onSubmitted={vi.fn()} />,
      { wrapper: Wrapper }
    )
    expect(screen.getByLabelText('Site name')).toHaveValue('Draft site')
    expect(screen.getByLabelText('Contact')).toHaveValue('')
    expect(screen.getAllByLabelText('Group name')).toHaveLength(2)
    expect(screen.getAllByLabelText('Ratio')[0]).toHaveValue('still editing')
    expect(screen.getByText('model-alpha')).toBeVisible()
    unmount()

    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, {
      wrapper: Wrapper,
    })
    expect(screen.getByRole('textbox', { name: /Site URL/ })).toHaveValue('not-yet-valid')
    expect(screen.getByText('model-beta')).toBeVisible()
    expect(api.get).not.toHaveBeenCalled()
  })

  it('validates URL scheme, URL credentials and ratio range/precision', async () => {
    const user = userEvent.setup()
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, {
      wrapper: Wrapper,
    })
    await fillMinimalForm(user)
    for (const bad of [
      'ftp://example.com',
      'javascript:alert(1)',
      'https://u:p@example.com',
      'not a url',
    ]) {
      await user.clear(screen.getByLabelText(/Site URL/))
      await user.type(screen.getByLabelText(/Site URL/), bad)
      await user.click(
        screen.getByRole('button', { name: 'Submit application' })
      )
      expect(
        await screen.findByText('Enter a valid http:// or https:// address.')
      ).toBeVisible()
    }
    await user.clear(screen.getByLabelText(/Site URL/))
    for (const bad of ['0', '-1', 'abc', '1000.01', '0.12345', '']) {
      await user.clear(screen.getByLabelText('Ratio'))
      if (bad) await user.type(screen.getByLabelText('Ratio'), bad)
      await user.click(
        screen.getByRole('button', { name: 'Submit application' })
      )
      await waitFor(() =>
        expect(
          screen.getByLabelText('Ratio').getAttribute('aria-invalid')
        ).toBe('true')
      )
    }
    expect(api.post).not.toHaveBeenCalled()
  })

  it('adds and removes groups within the 1-20 limit and shows the count', async () => {
    const user = userEvent.setup()
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, {
      wrapper: Wrapper,
    })
    expect(screen.getByText('1 / 20 groups')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Remove group 1' })
    ).toBeDisabled()
    const add = screen.getByRole('button', { name: 'Add group' })
    for (let index = 1; index < 20; index += 1) await user.click(add)
    expect(screen.getByText('20 / 20 groups')).toBeVisible()
    expect(add).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Remove group 20' }))
    expect(screen.getByText('19 / 20 groups')).toBeVisible()
    expect(add).toBeEnabled()
  })

  it('adds model tags with Enter without submitting, rejects duplicates, and removes tags', async () => {
    const user = userEvent.setup()
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, {
      wrapper: Wrapper,
    })
    const input = screen.getByPlaceholderText(
      'Type a model name and press Enter'
    )
    await user.type(input, 'gpt-5{Enter}')
    await user.type(input, 'claude-opus{Enter}')
    await user.type(input, 'gpt-5{Enter}')
    expect(screen.getByText('This model was already added.')).toBeVisible()
    const tags = screen.getByRole('list', { name: 'Main models' })
    expect(within(tags).getAllByRole('listitem')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Remove model gpt-5' }))
    expect(within(tags).getAllByRole('listitem')).toHaveLength(1)
    expect(api.post).not.toHaveBeenCalled()
  })

  it('posts a trimmed payload with numeric ratios, resets, and reports success once', async () => {
    const user = userEvent.setup()
    const onSubmitted = vi.fn()
    vi.mocked(api.post).mockResolvedValue(response({ id: 1 }))
    render(<SupplierApplicationForm onSubmitted={onSubmitted} />, {
      wrapper: Wrapper,
    })
    await fillMinimalForm(user)
    await user.clear(screen.getByLabelText('Ratio'))
    await user.type(screen.getByLabelText('Ratio'), '0.35')
    await user.type(
      screen.getByPlaceholderText('Type a model name and press Enter'),
      'gpt-5{Enter}'
    )
    await user.click(screen.getByRole('button', { name: 'Submit application' }))
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1))
    expect(api.post).toHaveBeenCalledTimes(1)
    const [path, payload] = vi.mocked(api.post).mock.calls[0]
    expect(path).toBe('/api/supplier-applications')
    expect(payload).toEqual({
      site_name: 'My Site',
      site_url: '',
      contact_type: 'wechat',
      contact: 'wx-001',
      remark: '',
      groups: [
        {
          group_name: 'Direct',
          platform: 'openai',
          ratio: 0.35,
          models: ['gpt-5'],
          description: '',
        },
      ],
    })
    expect(screen.getByLabelText('Site name')).toHaveValue('')
    expect(
      window.localStorage.getItem('supplier-application-draft:v1:7')
    ).toBeNull()
  })

  it('sends one request when the submit button is clicked repeatedly', async () => {
    const user = userEvent.setup()
    let resolvePost: (value: unknown) => void = () => undefined
    vi.mocked(api.post).mockImplementation(
      () => new Promise((resolve) => (resolvePost = resolve))
    )
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, {
      wrapper: Wrapper,
    })
    await fillMinimalForm(user)
    const submit = screen.getByRole('button', { name: 'Submit application' })
    await user.dblClick(submit)
    await user.click(screen.getByRole('button', { name: 'Submitting...' }))
    expect(api.post).toHaveBeenCalledTimes(1)
    resolvePost(response({ id: 1 }))
    await waitFor(() =>
      expect(screen.getByLabelText('Site name')).toHaveValue('')
    )
  })

  it('keeps the entered values and explains a duplicate or failed submission', async () => {
    const user = userEvent.setup()
    vi.mocked(api.post)
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 409,
          data: {
            success: false,
            message: 'The same supplier application was already submitted',
          },
        },
      })
    render(<SupplierApplicationForm onSubmitted={vi.fn()} />, {
      wrapper: Wrapper,
    })
    await fillMinimalForm(user)
    await user.click(screen.getByRole('button', { name: 'Submit application' }))
    expect(
      await screen.findByText('Could not submit the application.')
    ).toBeVisible()
    expect(screen.getByLabelText('Site name')).toHaveValue('  My Site  ')
    expect(
      JSON.parse(
        window.localStorage.getItem('supplier-application-draft:v1:7')!
      ).site_name
    ).toBe('  My Site  ')
    await user.click(screen.getByRole('button', { name: 'Submit application' }))
    expect(
      await screen.findByText(
        'The same supplier application was already submitted'
      )
    ).toBeVisible()
    expect(screen.getByLabelText('Contact')).toHaveValue('wx-001')
    expect(api.post).toHaveBeenCalledTimes(2)
  })
})

describe('my submissions', { timeout: 30_000 }, () => {
  it('shows the empty state', async () => {
    vi.mocked(api.get).mockResolvedValue(
      response({ page: 1, page_size: 10, total: 0, items: [] })
    )
    render(<MySupplierSubmissions />, { wrapper: Wrapper })
    expect(await screen.findByText('No submissions yet')).toBeVisible()
    expect(api.get).toHaveBeenCalledWith(
      '/api/supplier-applications',
      expect.objectContaining({ params: { p: 1, page_size: 10 } })
    )
  })

  it('lists quotes and never renders internal fields', async () => {
    const user = userEvent.setup()
    vi.mocked(api.get).mockResolvedValue(
      response({
        page: 1,
        page_size: 10,
        total: 1,
        // Even if a bad server leaked internal fields, the page must not show them.
        items: [adminApplication],
      })
    )
    render(<MySupplierSubmissions />, { wrapper: Wrapper })
    expect(await screen.findByText('#9 Long Supplier Site')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'View details' }))
    expect(screen.getByText('Official direct')).toBeVisible()
    expect(screen.getByText('gpt-5')).toBeVisible()
    expect(screen.getByText(/×0.35/)).toBeVisible()
    expect(screen.queryByText(/Internal: price is high/)).toBeNull()
    expect(screen.queryByText(/supplier-user/)).toBeNull()
    const card = screen.getByText('#9 Long Supplier Site').closest('li')
    if (!card) throw new Error('submission card not found')
    expect(card.querySelector('[data-supplier-conversation]')).toBeNull()
    expect(card.querySelector('[data-supplier-composer]')).toBeNull()
    expect(
      within(card).queryByRole('heading', { name: 'Processing' })
    ).toBeNull()
    await user.click(within(card).getByRole('button', { name: 'Conversation' }))
    const dialog = screen.getByRole('dialog', {
      name: 'Conversation with Long Supplier Site',
    })
    expect(card.contains(dialog)).toBe(false)
    expectComposerDock(dialog)
    expect(dialog.style.width).toBe('56rem')
    expect(dialog.style.maxWidth).toBe('100vw')
    expect(dialog.style.height).toBe('48rem')
    expect(dialog.style.maxHeight).toBe('100dvh')
    expect(dialog.style.overflow).toBe('hidden')
    expect(dialog.style.minHeight === '0' || dialog.style.minHeight === '0px').toBe(
      true
    )
    const slot = dialog.querySelector('[data-supplier-conversation-slot]')
    expect(slot).toBeInstanceOf(HTMLElement)
    if (slot instanceof HTMLElement) {
      expect(slot.style.flex).toMatch(/^1 1/)
      expect(slot.style.overflow).toBe('hidden')
      expect(slot.style.minHeight === '0' || slot.style.minHeight === '0px').toBe(
        true
      )
    }
  })

  it('records a negotiation in order and never shows the internal note', async () => {
    const user = userEvent.setup()
    vi.mocked(api.get).mockResolvedValue(
      response({
        page: 1,
        page_size: 10,
        total: 1,
        items: [
          {
            ...adminApplication,
            message_count: 1,
            unread_count: 1,
            messages: [
              {
                id: 4,
                author_id: 1,
                author_role: 'admin',
                author_name: 'reviewer',
                type: 'offer',
                body: 'Trial price for this month',
                created_at: 1792634500,
              },
            ],
          },
        ],
      })
    )
    vi.mocked(api.post).mockImplementation(async (url) => {
      if (String(url).endsWith('/read')) return response({ unread_count: 0 })
      return response({
        id: 5,
        author_id: 7,
        author_role: 'applicant',
        author_name: 'supplier-user',
        type: 'negotiation',
        body: 'Can do 0.8',
        group_name: 'Discount group',
        ratio: 0.8,
        created_at: 1792634600,
      })
    })
    render(<MySupplierSubmissions />, { wrapper: Wrapper })
    const unreadButton = await screen.findByRole('button', {
      name: 'Conversation, 1 unread',
    })
    expect(unreadButton.querySelector('svg')).toBeTruthy()
    expect(unreadButton).toHaveTextContent('1')
    await user.click(screen.getByRole('button', { name: 'View details' }))
    const card = screen.getByText('#9 Long Supplier Site').closest('li')
    if (!card) throw new Error('submission card not found')
    expect(within(card).queryByText('Trial price for this month')).toBeNull()
    expect(within(card).queryByLabelText('Message type')).toBeNull()
    expect(api.post).not.toHaveBeenCalled()
    await user.click(within(card).getByRole('button', { name: /Conversation/ }))
    expect(screen.getByText('Trial price for this month')).toBeVisible()
    expect(screen.queryByText('Internal: price is high')).toBeNull()
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Conversation, 1 unread' })
      ).toBeNull()
    )
    await user.selectOptions(
      screen.getByLabelText('Message type'),
      'negotiation'
    )
    await user.type(screen.getByLabelText('Group name'), 'Discount group')
    await user.type(screen.getByLabelText('Suggested ratio'), '0.8')
    await user.type(screen.getByLabelText('Negotiation notes'), 'Can do 0.8')
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() =>
      expect(
        vi.mocked(api.post).mock.calls.some((call) =>
          String(call[0]).endsWith('/messages')
        )
      ).toBe(true)
    )
    const messageCall = vi
      .mocked(api.post)
      .mock.calls.find((call) => String(call[0]).endsWith('/messages'))
    expect(messageCall?.[0]).toBe('/api/supplier-applications/9/messages')
    expect(messageCall?.[1]).toEqual({
      type: 'negotiation',
      body: 'Can do 0.8',
      group_name: 'Discount group',
      ratio: 0.8,
    })
    expect(screen.queryByRole('button', { name: /unread/ })).toBeNull()
    expect(
      screen.getByText(/Discount group · Suggested ratio ×0.8/)
    ).toBeVisible()
  })

  it('shows the message count from the list and hides it when there are none', async () => {
    const user = userEvent.setup()
    vi.mocked(api.get).mockResolvedValue(
      response({
        page: 1,
        page_size: 10,
        total: 2,
        items: [
          {
            ...adminApplication,
            id: 9,
            site_name: 'Quiet Site',
            message_count: 4,
            unread_count: 0,
            messages: [],
          },
          {
            ...adminApplication,
            id: 10,
            site_name: 'Busy Site',
            message_count: 2,
            unread_count: 2,
            messages: [],
          },
        ],
      })
    )
    vi.mocked(api.post).mockResolvedValue(response({ unread_count: 0 }))
    render(<MySupplierSubmissions />, { wrapper: Wrapper })
    const busyButton = await screen.findByRole('button', {
      name: 'Conversation, 2 unread',
    })
    expect(busyButton.querySelector('svg')).toBeTruthy()
    expect(busyButton).toHaveTextContent('2')
    expect(busyButton).not.toHaveTextContent('4')
    const quietButton = screen.getByRole('button', { name: 'Conversation' })
    expect(quietButton.querySelector('svg')).toBeTruthy()
    expect(quietButton.textContent ?? '').not.toMatch(/\d/)
    expect(screen.getByText('#10 Busy Site')).toBeVisible()
    expect(screen.getByText('#9 Quiet Site')).toBeVisible()
    expect(screen.queryByRole('button', { name: /0 unread/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /4 unread/ })).toBeNull()
    expect(screen.queryByText('Internal: price is high')).toBeNull()
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(String(vi.mocked(api.get).mock.calls[0]?.[0])).not.toContain(
      '/messages'
    )
    const quiet = screen.getByText('#9 Quiet Site').closest('li')
    if (!quiet) throw new Error('quiet submission not found')
    await user.click(
      within(quiet).getByRole('button', { name: 'View details' })
    )
    expect(within(quiet).queryByLabelText('Internal note')).toBeNull()
    expect(
      within(quiet).queryByRole('heading', { name: 'Processing' })
    ).toBeNull()
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(api.post).not.toHaveBeenCalled()
    const busy = screen.getByText('#10 Busy Site').closest('li')
    if (!busy) throw new Error('busy submission not found')
    await user.click(within(busy).getByRole('button', { name: 'View details' }))
    expect(api.post).not.toHaveBeenCalled()
    await user.click(within(busy).getByRole('button', { name: /Conversation/ }))
    await waitFor(() =>
      expect(vi.mocked(api.post).mock.calls.map((call) => String(call[0]))).toContain(
        '/api/supplier-applications/10/read'
      )
    )
    expect(screen.queryByRole('button', { name: /2 unread/ })).toBeNull()
  })

  it('opens the conversation from the list without expanding details', async () => {
    const user = userEvent.setup()
    vi.mocked(api.get).mockResolvedValue(
      response({
        page: 1,
        page_size: 10,
        total: 1,
        items: [
          {
            ...adminApplication,
            id: 10,
            site_name: 'Busy Site',
            unread_count: 2,
            messages: [
              {
                id: 4,
                author_id: 1,
                author_role: 'admin',
                author_name: 'reviewer',
                type: 'message',
                body: 'Please check the quote',
                created_at: 1792634500,
              },
            ],
          },
        ],
      })
    )
    vi.mocked(api.post).mockResolvedValue(response({ unread_count: 0 }))
    render(<MySupplierSubmissions />, { wrapper: Wrapper })
    const card = (await screen.findByText('#10 Busy Site')).closest('li')
    if (!card) throw new Error('busy submission not found')
    expect(within(card).queryByText('Official direct')).toBeNull()
    await user.click(
      within(card).getByRole('button', { name: 'Conversation, 2 unread' })
    )
    expect(within(card).queryByText('Official direct')).toBeNull()
    expect(screen.getByText('Please check the quote')).toBeVisible()
    expect(api.get).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(vi.mocked(api.post).mock.calls.map((call) => String(call[0]))).toContain(
        '/api/supplier-applications/10/read'
      )
    )
  })
})

describe('supplier application management', { timeout: 30_000 }, () => {
  function grant(write: boolean, read = true) {
    useAuthStore.getState().auth.setUser({
      id: 1,
      username: 'admin',
      role: 10,
      permissions: {
        admin_permissions: { supplier_applications: { read, write } },
      },
    } as never)
  }

  it('does not request data without the read permission', () => {
    grant(false, false)
    render(<SupplierApplicationManagement />, { wrapper: Wrapper })
    expect(
      screen.getByText(
        'You do not have permission to view supplier applications.'
      )
    ).toBeVisible()
    expect(api.get).not.toHaveBeenCalled()
  })

  it('shows a safe, clickable website URL column beside the site', async () => {
    grant(true)
    const user = userEvent.setup()
    const longUrl = `https://supplier.example.com/${'a'.repeat(160)}?ref=1`
    const withUrl = (id: number, site_url: string) => ({
      ...adminApplication,
      id,
      site_name: `Site ${id}`,
      site_url,
    })
    vi.mocked(api.get).mockResolvedValue(
      response({
        page: 1,
        page_size: 20,
        total: 6,
        items: [
          withUrl(1, longUrl),
          withUrl(2, '  https://padded.example.com  '),
          withUrl(3, 'javascript:alert(1)'),
          withUrl(4, 'ftp://files.example.com'),
          withUrl(5, ''),
          withUrl(6, 'https://user@creds.example.com'),
        ],
      })
    )
    render(<SupplierApplicationManagement />, { wrapper: Wrapper })
    await screen.findByRole('button', { name: '#1 Site 1' })

    const headers = screen
      .getAllByRole('columnheader')
      .map((header) => header.textContent)
    expect(headers.indexOf('Website URL')).toBe(headers.indexOf('Site') + 1)

    const longLink = screen.getByRole('link', { name: longUrl })
    expect(longLink).toHaveAttribute('href', longUrl)
    expect(longLink).toHaveAttribute('target', '_blank')
    expect(longLink).toHaveAttribute('rel', 'noopener noreferrer')
    expect(longLink).toHaveAttribute('title', longUrl)
    expect(longLink.querySelector('.truncate')).toHaveTextContent(longUrl)

    expect(
      screen.getByRole('link', { name: 'https://padded.example.com' })
    ).toHaveAttribute('href', 'https://padded.example.com')

    expect(screen.getAllByRole('link')).toHaveLength(2)
    for (const id of [3, 4, 5, 6]) {
      const row = screen.getByText(`#${id} Site ${id}`).closest('tr')
      if (!row) throw new Error('row not found')
      expect(within(row).queryByRole('link')).toBeNull()
      expect(
        within(row).getAllByRole('cell')[headers.indexOf('Website URL')]
      ).toHaveTextContent(/^-$/)
    }

    // Clicking the URL must not open the detail sheet or the conversation.
    await user.click(longLink)
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()

    // Site name still opens details; the conversation entry is still in the site cell.
    const siteRow = screen
      .getByRole('button', { name: '#1 Site 1' })
      .closest('tr')
    if (!siteRow) throw new Error('site row not found')
    expect(
      within(siteRow).getByRole('button', { name: 'Conversation' })
    ).toBeVisible()
  })

  it('never links malformed website URLs and keeps well-formed ones', async () => {
    grant(true)
    const malformed = [
      'https:host.example',
      'https:///host.example',
      'https://@host.example',
      'https://host.example\\@other.example',
      '\u0000https://host.example',
      'https://host.example/ab\u0000cd',
    ]
    const wellFormed = [
      'https://host.example/path',
      'http://example.com:8443/a?b=1#c',
    ]
    const withUrl = (id: number, site_url: string) => ({
      ...adminApplication,
      id,
      site_name: `Site ${id}`,
      site_url,
    })
    const urls = [...wellFormed, ...malformed]
    vi.mocked(api.get).mockResolvedValue(
      response({
        page: 1,
        page_size: 20,
        total: urls.length,
        items: urls.map((url, index) => withUrl(index + 1, url)),
      })
    )
    render(<SupplierApplicationManagement />, { wrapper: Wrapper })
    await screen.findByRole('button', { name: '#1 Site 1' })
    const headers = screen
      .getAllByRole('columnheader')
      .map((header) => header.textContent)
    const urlIndex = headers.indexOf('Website URL')

    for (const url of wellFormed) {
      const link = screen.getByRole('link', { name: url })
      expect(link).toHaveAttribute('href', url)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
    expect(screen.getAllByRole('link')).toHaveLength(wellFormed.length)
    for (let id = wellFormed.length + 1; id <= urls.length; id++) {
      const row = screen.getByText(`#${id} Site ${id}`).closest('tr')
      if (!row) throw new Error('row not found')
      expect(within(row).queryByRole('link')).toBeNull()
      expect(within(row).getAllByRole('cell')[urlIndex]).toHaveTextContent(
        /^-$/
      )
    }
  })

  it('rejects raw control characters before trimming the website URL', async () => {
    grant(true)
    const malformed = [
      '\thttps://host.example/path',
      'https://host.example/path\n',
      '\r\nhttps://host.example/path\r\n',
      'https://host.example/pa\u0085th',
      'https://host.example/\u007fa',
      'https://host.example/\u0080a',
      'https://host.example/\u009fa',
    ]
    const padded = [
      [
        '  https://padded.example.com/path  ',
        'https://padded.example.com/path',
      ],
      [' http://plain.example.com ', 'http://plain.example.com'],
    ]
    const withUrl = (id: number, site_url: string) => ({
      ...adminApplication,
      id,
      site_name: `Site ${id}`,
      site_url,
    })
    vi.mocked(api.get).mockResolvedValue(
      response({
        page: 1,
        page_size: 50,
        total: padded.length + malformed.length,
        items: [
          ...padded.map(([site_url], index) => withUrl(index + 1, site_url)),
          ...malformed.map((site_url, index) =>
            withUrl(padded.length + index + 1, site_url)
          ),
        ],
      })
    )
    render(<SupplierApplicationManagement />, { wrapper: Wrapper })
    await screen.findByRole('button', { name: '#1 Site 1' })
    const headers = screen
      .getAllByRole('columnheader')
      .map((header) => header.textContent)
    const urlIndex = headers.indexOf('Website URL')

    for (const [raw, href] of padded) {
      const link = screen.getByRole('link', { name: href })
      expect(link).toHaveAttribute('href', href)
      expect(link).toHaveAttribute('title', href)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      expect(raw.trim()).toBe(href)
    }
    expect(screen.getAllByRole('link')).toHaveLength(padded.length)
    for (
      let id = padded.length + 1;
      id <= padded.length + malformed.length;
      id++
    ) {
      const row = screen.getByText(`#${id} Site ${id}`).closest('tr')
      if (!row) throw new Error('row not found')
      expect(within(row).queryByRole('link')).toBeNull()
      expect(within(row).getAllByRole('cell')[urlIndex]).toHaveTextContent(
        /^-$/
      )
    }
  })

  it('searches, opens details and saves status and note with the version', async () => {
    grant(true)
    const user = userEvent.setup()
    vi.mocked(api.get).mockImplementation(async (url) =>
      String(url).endsWith('/9')
        ? response(adminApplication)
        : response({
            page: 1,
            page_size: 20,
            total: 1,
            items: [adminApplication],
          })
    )
    vi.mocked(api.put).mockResolvedValue(
      response({ ...adminApplication, status: 'contacted', version: 4 })
    )
    render(<SupplierApplicationManagement />, { wrapper: Wrapper })
    await user.click(
      await screen.findByRole('button', { name: '#9 Long Supplier Site' })
    )
    expect(await screen.findByText('Official direct')).toBeVisible()
    const processing = screen
      .getByRole('heading', { name: 'Processing' })
      .closest('[data-supplier-processing]')
    if (!(processing instanceof HTMLElement)) {
      throw new Error('processing block not found')
    }
    expect(within(processing).queryByLabelText('Internal note')).toBeNull()
    expect(within(processing).getByText('Pending')).toBeVisible()
    await user.click(within(processing).getByRole('button', { name: 'Edit' }))
    expect(screen.getByDisplayValue('Internal: price is high')).toBeVisible()
    // The sheet's status select is the last "Status" control (the filter comes first).
    const statusSelect = screen.getAllByLabelText('Status').at(-1)
    if (!statusSelect) throw new Error('status select not found')
    await user.selectOptions(statusSelect, 'contacted')
    const note = screen.getByLabelText('Internal note')
    await user.clear(note)
    await user.type(note, 'Called, waiting for quote')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.put).mock.calls[0][0]).toBe(
      '/api/supplier-application-admin/9'
    )
    expect(vi.mocked(api.put).mock.calls[0][1]).toEqual({
      status: 'contacted',
      admin_note: 'Called, waiting for quote',
      version: 3,
    })
  })

  it('hides the save control without the write permission', async () => {
    grant(false)
    const user = userEvent.setup()
    vi.mocked(api.get).mockImplementation(async (url) =>
      String(url).endsWith('/9')
        ? response(adminApplication)
        : response({
            page: 1,
            page_size: 20,
            total: 1,
            items: [adminApplication],
          })
    )
    render(<SupplierApplicationManagement />, { wrapper: Wrapper })
    await user.click(
      await screen.findByRole('button', { name: '#9 Long Supplier Site' })
    )
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Official direct')).toBeVisible()
    expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(within(dialog).queryByLabelText('Internal note')).toBeNull()
    expect(
      within(dialog).getByText('Pending', {
        selector: '[data-supplier-processing-status]',
      })
    ).toBeVisible()
    expect(within(dialog).queryByRole('heading', { name: 'Conversation' })).toBeNull()
    expect(within(dialog).queryByText('No messages yet')).toBeNull()
    expect(dialog.querySelector('[data-supplier-composer]')).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Conversation' }))
    const conversation = screen.getByRole('dialog', {
      name: 'Conversation with Long Supplier Site',
    })
    expect(within(conversation).getByText('No messages yet')).toBeVisible()
    expect(
      within(conversation).queryByRole('button', { name: 'Send message' })
    ).toBeNull()
    expect(screen.queryByLabelText('Message type')).toBeNull()
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
  })

  it('shows a conversation button beside the site name and keeps it by the detail title', async () => {
    grant(true)
    const user = userEvent.setup()
    const quiet = {
      ...adminApplication,
      id: 9,
      site_name: 'Quiet Site',
      message_count: 5,
      unread_count: 0,
    }
    const busy = {
      ...adminApplication,
      id: 11,
      site_name: 'Busy Site',
      message_count: 1,
      unread_count: 3,
    }
    vi.mocked(api.get).mockImplementation(async (url) =>
      String(url).endsWith('/11')
        ? response(busy)
        : response({
            page: 1,
            page_size: 20,
            total: 2,
            items: [quiet, busy],
          })
    )
    render(<SupplierApplicationManagement />, { wrapper: Wrapper })
    vi.mocked(api.post).mockResolvedValue(response({ unread_count: 0 }))
    const busyListButton = await screen.findByRole('button', {
      name: 'Conversation, 3 unread',
    })
    expect(busyListButton.querySelector('svg')).toBeTruthy()
    expect(busyListButton).toHaveTextContent('3')
    expect(busyListButton).not.toHaveTextContent('1')
    const quietListButton = screen.getByRole('button', { name: 'Conversation' })
    expect(quietListButton.querySelector('svg')).toBeTruthy()
    expect(quietListButton.textContent ?? '').not.toMatch(/\d/)
    expect(
      screen.getByRole('button', { name: '#9 Quiet Site' }).closest('td')
    ).toContainElement(quietListButton)
    expect(screen.queryByRole('button', { name: /0 unread/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /5 unread/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /1 unread/ })).toBeNull()
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(String(vi.mocked(api.get).mock.calls[0]?.[0])).not.toContain(
      '/messages'
    )
    await user.click(screen.getByRole('button', { name: '#11 Busy Site' }))
    const dialog = await screen.findByRole('dialog')
    const processing = within(dialog).getByRole('heading', {
      name: 'Processing',
    })
    expect(within(dialog).queryByRole('heading', { name: 'Conversation' })).toBeNull()
    expect(dialog.querySelector('[data-supplier-conversation]')).toBeNull()
    expect(api.post).not.toHaveBeenCalled()
    const before = (earlier: HTMLElement, later: HTMLElement) => {
      expect(
        earlier.compareDocumentPosition(later) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    }
    before(processing, within(dialog).getByText('Applicant'))
    before(processing, within(dialog).getByText('Site URL'))
    before(
      processing,
      within(dialog).getByRole('heading', { name: /Group quotes/ })
    )
    const openConversation = within(dialog).getByRole('button', {
      name: /Conversation/,
    })
    expect(openConversation.querySelector('svg')).toBeTruthy()
    expect(
      dialog.querySelector('[data-supplier-detail-facts]')?.contains(openConversation)
    ).toBe(false)
    before(openConversation, processing)
    expect(within(dialog).queryByLabelText('Internal note')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Edit' })).toBeVisible()
    expect(
      within(dialog).getByText('Pending', {
        selector: '[data-supplier-processing-status]',
      })
    ).toBeVisible()
    await user.click(openConversation)
    const conversation = screen.getByRole('dialog', {
      name: 'Conversation with Busy Site',
    })
    expect(screen.getByText('No messages yet')).toBeVisible()
    expectComposerDock(conversation)
    expect(conversation.style.width).toBe('56rem')
    expect(conversation.style.maxWidth).toBe('100vw')
    expect(conversation.style.height).toBe('48rem')
    expect(conversation.style.maxHeight).toBe('100dvh')
    expect(conversation.style.overflow).toBe('hidden')
    expect(
      conversation.style.minHeight === '0' ||
        conversation.style.minHeight === '0px'
    ).toBe(true)
    const conversationSlot = conversation.querySelector(
      '[data-supplier-conversation-slot]'
    )
    expect(conversationSlot).toBeInstanceOf(HTMLElement)
    if (conversationSlot instanceof HTMLElement) {
      expect(conversationSlot.style.flex).toMatch(/^1 1/)
      expect(
        conversationSlot.style.minHeight === '0' ||
          conversationSlot.style.minHeight === '0px'
      ).toBe(true)
      expect(conversationSlot.style.overflow).toBe('hidden')
    }
    expect(dialog.contains(conversation)).toBe(false)
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /3 unread/ })).toBeNull()
    )
    expect(
      vi.mocked(api.post).mock.calls.map((call) => String(call[0]))
    ).toContain('/api/supplier-application-admin/11/read')
    const sheet = dialog.querySelector('[data-slot="sheet-content"]') ?? dialog
    expect(sheet.className).not.toContain('overflow-y-auto')
    expect(sheet.className).toContain('overflow-hidden')
    const detail = dialog.querySelector('[data-supplier-detail]')
    expect(detail).toHaveStyle({
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
    })
    expect(
      dialog.querySelector('[data-supplier-detail-facts]')?.contains(processing)
    ).toBe(true)
    const messageFetches = vi
      .mocked(api.get)
      .mock.calls.filter((call) => String(call[0]).includes('/messages'))
    expect(messageFetches).toEqual([])
  })

  it('opens the conversation from the list without loading the detail', async () => {
    grant(true)
    const user = userEvent.setup()
    vi.mocked(api.get).mockImplementation(async (url) => {
      const path = String(url)
      if (path.includes('/messages') || path.endsWith('/11')) {
        throw new Error(`unexpected ${path}`)
      }
      return response({
        page: 1,
        page_size: 20,
        total: 1,
        items: [
          {
            ...adminApplication,
            id: 11,
            site_name: 'Busy Site',
            message_count: 4,
            unread_count: 1,
            messages: [
              {
                id: 8,
                author_id: 7,
                author_role: 'applicant',
                author_name: 'supplier-user',
                type: 'message',
                body: 'Can you review this quote?',
                created_at: 1792634500,
              },
            ],
          },
        ],
      })
    })
    vi.mocked(api.post).mockResolvedValue(response({ unread_count: 0 }))
    render(<SupplierApplicationManagement />, { wrapper: Wrapper })
    const button = await screen.findByRole('button', {
      name: 'Conversation, 1 unread',
    })
    expect(button).toHaveTextContent('1')
    expect(button).not.toHaveTextContent('4')
    await user.click(button)
    const conversation = await screen.findByRole('dialog', {
      name: 'Conversation with Busy Site',
    })
    expect(within(conversation).getByText('Can you review this quote?')).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Processing' })).toBeNull()
    expect(api.get).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(vi.mocked(api.post).mock.calls.map((call) => String(call[0]))).toContain(
        '/api/supplier-application-admin/11/read'
      )
    )
  })
})
