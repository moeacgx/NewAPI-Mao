import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const { api, readUser, showError, showSuccess } = vi.hoisted(() => ({
  api: { post: vi.fn(), get: vi.fn() },
  readUser: vi.fn(),
  showError: vi.fn(),
  showSuccess: vi.fn(),
}));

vi.mock('../../../helpers', async (importOriginal) => ({
  ...(await importOriginal()),
  API: api,
  readStoredUser: readUser,
  showError,
  showSuccess,
}));

import SupplierApplicationForm from '../SupplierApplicationForm';

const draftKey = 'supplier-application-draft:v1:guest';

beforeEach(() => {
  localStorage.clear();
  api.post.mockReset();
  api.get.mockReset();
  readUser.mockReset();
  showError.mockReset();
  showSuccess.mockReset();
  readUser.mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('guest submit saves all fields and group quotes before opening login', async () => {
  const user = userEvent.setup();
  render(<SupplierApplicationForm />);
  await user.type(screen.getByLabelText('Site name'), 'Guest site');
  await user.type(screen.getByLabelText('Site URL'), 'https://guest.example');
  await user.type(screen.getByLabelText('Contact'), 'guest-contact');
  await user.type(screen.getByLabelText('Remarks'), 'settlement terms');
  await user.type(screen.getByPlaceholderText('Enter a group name.'), 'Guest group');
  await user.clear(screen.getByPlaceholderText('1.0'));
  await user.type(screen.getByPlaceholderText('1.0'), '0.45');
  const modelInput = screen.getByPlaceholderText('Type a model name and press Enter');
  fireEvent.change(modelInput, { target: { value: 'guest-model' } });
  fireEvent.keyDown(modelInput, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 });
  await user.click(screen.getByRole('button', { name: 'Submit application' }));

  expect(api.post).not.toHaveBeenCalled();
  expect(api.get).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(draftKey))).toMatchObject({
    values: {
      site_name: 'Guest site',
      site_url: 'https://guest.example',
      contact: 'guest-contact',
      remark: 'settlement terms',
    },
    groups: [expect.objectContaining({
      group_name: 'Guest group',
      ratio: '0.45',
      models: ['guest-model'],
    })],
  });
});

test('authenticated submission restores drafts and clears only after success', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    values: {
      site_name: 'Draft site',
      site_url: '',
      contact_type: 'wechat',
      contact: 'draft-contact',
      remark: 'draft remark',
    },
    groups: [{
      group_name: 'Draft group',
      platform: 'openai',
      ratio: '0.5',
      models: ['draft-model'],
      description: 'draft group note',
    }],
  }));
  readUser.mockReturnValue({ id: 17, token: 'session-token' });
  api.post.mockResolvedValue({ data: { success: true } });
  const user = userEvent.setup();
  render(<SupplierApplicationForm />);

  expect(screen.getByLabelText('Site name').value).toBe('Draft site');
  expect(screen.getByLabelText('Contact').value).toBe('draft-contact');
  expect(screen.getByText('draft-model').isConnected).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Submit application' }));

  await waitFor(() => expect(api.post).toHaveBeenCalledWith(
    '/api/supplier-applications',
    expect.objectContaining({ site_name: 'Draft site' }),
  ));
  expect(localStorage.getItem(draftKey)).toBeNull();
});

test('obvious credentials are omitted from drafts while the form retains the original value', async () => {
  const user = userEvent.setup();
  render(<SupplierApplicationForm />);
  const syntheticCredential = 'sk-proj-' + 'B'.repeat(20);
  await user.type(screen.getByLabelText('Site name'), 'Normal supplier site');
  await user.type(screen.getByLabelText('Contact'), syntheticCredential);
  await user.type(screen.getByPlaceholderText('Enter a group name.'), 'Normal group');
  const modelInput = screen.getByPlaceholderText('Type a model name and press Enter');
  fireEvent.change(modelInput, { target: { value: 'normal-model' } });
  fireEvent.keyDown(modelInput, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 });

  const serialized = localStorage.getItem(draftKey);
  expect(serialized).not.toContain(syntheticCredential);
  expect(JSON.parse(serialized)).toMatchObject({
    values: { site_name: 'Normal supplier site', contact: '' },
    groups: [expect.objectContaining({ group_name: 'Normal group', models: ['normal-model'] })],
  });
  expect(screen.getByLabelText('Contact').value).toBe(syntheticCredential);
  expect(screen.getByText(/detection is limited/i).isConnected).toBe(true);
});

test('filters URL userinfo from autosaved drafts without changing the form', () => {
  render(<SupplierApplicationForm />);
  const urlWithUserInfo = 'https://user:password@example.com';
  const encodedUserInfoUrl = new URL(urlWithUserInfo).href.replace('user:', '%75ser:');
  const siteUrl = screen.getByLabelText('Site URL');
  for (const candidate of [urlWithUserInfo, encodedUserInfoUrl, `${urlWithUserInfo}:port`]) {
    fireEvent.change(siteUrl, { target: { value: candidate } });
    const stored = localStorage.getItem(draftKey);
    expect(stored).not.toBeNull();
    expect(stored).not.toContain(candidate);
    expect(JSON.parse(stored).values.site_url).toBe('');
    expect(siteUrl.value).toBe(candidate);
  }
  expect(screen.getByText(/detection is limited/i).isConnected).toBe(true);

  const publicUrl = 'https://example.com/@supplier?contact=a@example.com#%40docs';
  fireEvent.change(siteUrl, { target: { value: publicUrl } });
  fireEvent.change(screen.getByLabelText('Contact'), { target: { value: 'a@example.com' } });
  fireEvent.change(screen.getByLabelText('Remarks'), {
    target: { value: `Supplier portal: ${urlWithUserInfo}` },
  });
  expect(JSON.parse(localStorage.getItem(draftKey)).values).toMatchObject({
    site_url: publicUrl, contact: 'a@example.com', remark: '',
  });
});

test.each([false, true])('clears historical URL credentials on login (mounted: %s)', (mounted) => {
  const urlWithUserInfo = 'https://user:password@example.com';
  localStorage.setItem(draftKey, JSON.stringify({
    values: { site_name: 'Recovered supplier', site_url: urlWithUserInfo, contact_type: 'wechat', contact: 'safe-contact', remark: 'Safe note' },
    groups: [{ group_name: 'Recovered group', platform: 'openai', ratio: '0.35', models: ['model-alpha'], description: 'Safe quote' }],
  }));
  const view = mounted ? render(<SupplierApplicationForm />) : null;
  const writeDraft = vi.spyOn(localStorage, 'setItem');
  readUser.mockReturnValue({ id: 19, token: 'session-token' });
  if (view) view.rerender(<SupplierApplicationForm />);
  else render(<SupplierApplicationForm />);

  expect(screen.getByLabelText('Site name').value).toBe('Recovered supplier');
  expect(screen.getByLabelText('Site URL').value).toBe('');
  expect(screen.getByLabelText('Contact').value).toBe('safe-contact');
  expect(screen.getByText('model-alpha').isConnected).toBe(true);
  expect(screen.getByText(/detection is limited/i).isConnected).toBe(true);
  expect(localStorage.getItem(draftKey)).toBeNull();
  expect(localStorage.getItem('supplier-application-draft:v1:19')).toBeNull();
  expect(writeDraft.mock.calls.filter(([key]) => key.startsWith('supplier-application-draft:'))).toEqual([]);
});

test.each(['sensitive', 'ordinary', 'missing'])(
  'restores drafts when the mounted guest form logs into an account with a %s draft',
  (accountDraftKind) => {
    const accountDraftKey = 'supplier-application-draft:v1:19';
    const guestDraft = {
      values: { site_name: 'Guest supplier', site_url: 'https://guest.example', contact_type: 'wechat', contact: 'guest-contact', remark: 'Guest note' },
      groups: [{ group_name: 'Guest group', platform: 'openai', ratio: '0.45', models: ['guest-model'], description: 'Guest quote' }],
    };
    const accountDraft = {
      values: { site_name: 'Account supplier', site_url: 'https://account.example', contact_type: 'wechat', contact: 'account-contact', remark: 'Account note' },
      groups: [{ group_name: 'Account group', platform: 'openai', ratio: '0.35', models: ['account-model'], description: 'Account quote' }],
    };
    const hasAccountDraft = accountDraftKind !== 'missing';
    const hasCredential = accountDraftKind === 'sensitive';
    const syntheticUrl = 'https://draft-user:synthetic-test-password@example.com';
    localStorage.setItem(draftKey, JSON.stringify(guestDraft));
    if (hasAccountDraft) {
      localStorage.setItem(accountDraftKey, JSON.stringify({
        ...accountDraft,
        values: { ...accountDraft.values, site_url: hasCredential ? syntheticUrl : accountDraft.values.site_url },
      }));
    }

    const view = render(<SupplierApplicationForm />);
    const siteName = screen.getByLabelText('Site name');
    expect(siteName.value).toBe('Guest supplier');
    expect(screen.queryByText(/detection is limited/i)).toBeNull();
    const writeDraft = vi.spyOn(localStorage, 'setItem');

    readUser.mockReturnValue({ id: 19, token: 'test-session-token' });
    view.rerender(<SupplierApplicationForm />);

    const { values, groups: [group] } = hasAccountDraft ? accountDraft : guestDraft;
    expect(screen.getByLabelText('Site name')).toBe(siteName);
    expect(siteName.value).toBe(values.site_name);
    expect(screen.getByLabelText('Site URL').value).toBe(hasCredential ? '' : values.site_url);
    expect(screen.getByLabelText('Contact').value).toBe(values.contact);
    expect(screen.getByLabelText('Remarks').value).toBe(values.remark);
    expect(screen.getByPlaceholderText('Enter a group name.').value).toBe(group.group_name);
    expect(screen.getByPlaceholderText('1.0').value).toBe(group.ratio);
    expect(screen.getByText(group.models[0]).isConnected).toBe(true);
    expect(screen.getByPlaceholderText(/for example: genuine upstream/i).value).toBe(group.description);
    expect(Boolean(screen.queryByText(/detection is limited/i))).toBe(hasCredential);
    expect(localStorage.getItem(draftKey)).toBe(hasAccountDraft ? JSON.stringify(guestDraft) : null);
    if (hasCredential) {
      expect(localStorage.getItem(accountDraftKey)).toBeNull();
      expect(writeDraft.mock.calls.filter(([key]) => key === accountDraftKey)).toEqual([]);
    } else {
      expect(JSON.parse(localStorage.getItem(accountDraftKey))).toEqual(hasAccountDraft ? accountDraft : guestDraft);
    }
    expect(api.post).not.toHaveBeenCalled();
  },
);

test('historical drafts are cleaned and safe site details and quotes are restored', () => {
  const syntheticCredential = 'sk-proj-' + 'B'.repeat(20);
  localStorage.setItem(draftKey, JSON.stringify({
    values: {
      site_name: 'Recovered supplier', site_url: 'https://supplier.example',
      contact_type: 'wechat', contact: syntheticCredential, remark: 'Normal note',
    },
    groups: [{
      group_name: 'Recovered group', platform: 'openai', ratio: '0.35',
      models: ['model-alpha'], description: 'Normal quote',
    }],
  }));
  render(<SupplierApplicationForm />);

  expect(screen.getByLabelText('Site name').value).toBe('Recovered supplier');
  expect(screen.getByLabelText('Contact').value).toBe('');
  expect(screen.getByText('model-alpha').isConnected).toBe(true);
  expect(localStorage.getItem(draftKey)).toBeNull();
  expect(screen.getByText(/detection is limited/i).isConnected).toBe(true);
});

test('failed authenticated submission retains its browser draft', async () => {
  readUser.mockReturnValue({ id: 17, token: 'session-token' });
  api.post.mockRejectedValue(new Error('offline'));
  const user = userEvent.setup();
  render(<SupplierApplicationForm />);
  await user.type(screen.getByLabelText('Site name'), 'Retry later');
  await user.type(screen.getByLabelText('Contact'), 'contact');
  await user.type(screen.getByPlaceholderText('Enter a group name.'), 'Group');
  await user.click(screen.getByRole('button', { name: 'Submit application' }));

  await waitFor(() => expect(showError).toHaveBeenCalled());
  expect(JSON.parse(localStorage.getItem('supplier-application-draft:v1:17')).values.site_name).toBe('Retry later');
});

test('successful submission clears the guest source when account draft migration cannot be written', async () => {
  const guestDraft = {
    values: {
      site_name: 'Guest source draft', site_url: 'https://supplier.example',
      contact_type: 'wechat', contact: 'guest-contact', remark: 'guest note',
    },
    groups: [{ group_name: 'Guest group', platform: 'openai', ratio: '0.4', models: ['guest-model'], description: 'guest quote' }],
  };
  const accountDraftKey = 'supplier-application-draft:v1:19';
  localStorage.setItem(draftKey, JSON.stringify(guestDraft));
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === accountDraftKey) throw new Error('storage quota exceeded');
    Storage.prototype.setItem.call(localStorage, key, value);
  });
  const removeDraft = vi.spyOn(localStorage, 'removeItem');
  const view = render(<SupplierApplicationForm />);
  await waitFor(() => expect(screen.getByLabelText('Site name').value).toBe('Guest source draft'));

  readUser.mockReturnValue({ id: 19, token: 'session-token' });
  api.post.mockResolvedValue({ data: { success: true } });
  view.rerender(<SupplierApplicationForm />);
  await waitFor(() => expect(screen.getByLabelText('Site name').value).toBe('Guest source draft'));
  await userEvent.setup().click(screen.getByRole('button', { name: 'Submit application' }));

  await waitFor(() => expect(showSuccess).toHaveBeenCalled());
  expect(localStorage.getItem(draftKey)).toBeNull();
  expect(localStorage.getItem(accountDraftKey)).toBeNull();
});


const makeAccountDraft = (name) => ({
  values: { site_name: name, site_url: '', contact_type: 'wechat', contact: name + ' contact', remark: name + ' note' },
  groups: [{ group_name: name + ' group', platform: 'openai', ratio: '0.4', models: [name + '-model'], description: name + ' quote' }],
});

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise; });
  return { promise, resolve, reject };
};

test('stale success after switching accounts preserves active form and draft', async () => {
  const aKey = 'supplier-application-draft:v1:17';
  const bKey = 'supplier-application-draft:v1:18';
  localStorage.setItem(aKey, JSON.stringify(makeAccountDraft('A')));
  localStorage.setItem(bKey, JSON.stringify(makeAccountDraft('B')));
  const request = deferred();
  const requestB = deferred();
  api.post.mockImplementationOnce(() => request.promise).mockImplementationOnce(() => requestB.promise);
  readUser.mockReturnValue({ id: 17, token: 'session-a' });
  const user = userEvent.setup();
  const view = render(<SupplierApplicationForm />);
  await user.click(screen.getByRole('button', { name: 'Submit application' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  readUser.mockReturnValue({ id: 18, token: 'session-b' });
  view.rerender(<SupplierApplicationForm />);
  await waitFor(() => expect(screen.getByLabelText('Site name').value).toBe('B'));
  await user.click(screen.getByRole('button', { name: 'Submit application' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  request.resolve({ data: { success: true } });
  await waitFor(() => expect(localStorage.getItem(aKey)).toBeNull());
  expect(screen.getByLabelText('Site name').value).toBe('B');
  expect(screen.getByLabelText('Contact').value).toBe('B contact');
  expect(screen.getByText('B-model').isConnected).toBe(true);
  expect(localStorage.getItem(bKey)).not.toBeNull();
  await user.click(screen.getByRole('button', { name: 'Submitting...' }));
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(showSuccess).not.toHaveBeenCalled();
  requestB.resolve({ data: { success: true } });
  await waitFor(() => expect(localStorage.getItem(bKey)).toBeNull());
});

test('stale failure after switching accounts preserves active form and drafts', async () => {
  const aKey = 'supplier-application-draft:v1:17';
  const bKey = 'supplier-application-draft:v1:18';
  localStorage.setItem(aKey, JSON.stringify(makeAccountDraft('A')));
  localStorage.setItem(bKey, JSON.stringify(makeAccountDraft('B')));
  const request = deferred();
  api.post.mockReturnValue(request.promise);
  readUser.mockReturnValue({ id: 17, token: 'session-a' });
  const user = userEvent.setup();
  const view = render(<SupplierApplicationForm />);
  await user.click(screen.getByRole('button', { name: 'Submit application' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  readUser.mockReturnValue({ id: 18, token: 'session-b' });
  view.rerender(<SupplierApplicationForm />);
  await waitFor(() => expect(screen.getByLabelText('Site name').value).toBe('B'));
  request.reject(new Error('synthetic failure'));
  await waitFor(() => expect(showError).not.toHaveBeenCalled());
  expect(screen.getByLabelText('Site name').value).toBe('B');
  expect(localStorage.getItem(aKey)).not.toBeNull();
  expect(localStorage.getItem(bKey)).not.toBeNull();
});

test('old success after switching away and back preserves edited form and draft', async () => {
  const aKey = 'supplier-application-draft:v1:17';
  localStorage.setItem(aKey, JSON.stringify(makeAccountDraft('A')));
  const request = deferred();
  api.post.mockReturnValue(request.promise);
  readUser.mockReturnValue({ id: 17, token: 'session-a' });
  const user = userEvent.setup();
  const view = render(<SupplierApplicationForm />);
  await user.click(screen.getByRole('button', { name: 'Submit application' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  readUser.mockReturnValue({ id: 18, token: 'session-b' });
  view.rerender(<SupplierApplicationForm />);
  await waitFor(() => expect(screen.getByLabelText('Site name').value).not.toBe('A'));
  readUser.mockReturnValue({ id: 17, token: 'session-a' });
  view.rerender(<SupplierApplicationForm />);
  await waitFor(() => expect(screen.getByLabelText('Site name').value).toBe('A'));
  await user.clear(screen.getByLabelText('Site name'));
  await user.type(screen.getByLabelText('Site name'), 'Edited A');
  const editedDraft = localStorage.getItem(aKey);
  request.resolve({ data: { success: true } });
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  expect(screen.getByLabelText('Site name').value).toBe('Edited A');
  expect(localStorage.getItem(aKey)).toBe(editedDraft);
  expect(showSuccess).not.toHaveBeenCalled();
});

test('malformed drafts are discarded without blocking the public form', () => {
  localStorage.setItem(draftKey, '{broken json');
  render(<SupplierApplicationForm />);
  expect(screen.getByLabelText('Site name').isConnected).toBe(true);
  expect(localStorage.getItem(draftKey)).toBeNull();
});

test('drafts stay scoped to the active account', () => {
  localStorage.setItem('supplier-application-draft:v1:17', JSON.stringify({
    values: { site_name: 'Account 17' },
    groups: [{ group_name: 'Group 17', platform: 'openai', ratio: '1', models: [], description: '' }],
  }));
  localStorage.setItem('supplier-application-draft:v1:18', JSON.stringify({
    values: { site_name: 'Account 18' },
    groups: [{ group_name: 'Group 18', platform: 'openai', ratio: '1', models: [], description: '' }],
  }));
  localStorage.setItem(draftKey, JSON.stringify({
    values: { site_name: 'Guest draft' },
    groups: [{ group_name: 'Guest group', platform: 'openai', ratio: '1', models: [], description: '' }],
  }));
  readUser.mockReturnValue({ id: 18, token: 'session-token' });

  render(<SupplierApplicationForm />);

  expect(screen.getByLabelText('Site name').value).toBe('Account 18');
  expect(localStorage.getItem('supplier-application-draft:v1:17')).not.toBeNull();
  expect(localStorage.getItem(draftKey)).not.toBeNull();
  expect(api.get).not.toHaveBeenCalled();
});

test('browser storage failures do not block editing the public form', async () => {
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('storage disabled'); });
  const user = userEvent.setup();
  render(<SupplierApplicationForm />);

  await user.type(screen.getByLabelText('Site name'), 'Still editable');

  expect(screen.getByLabelText('Site name').value).toBe('Still editable');
});
