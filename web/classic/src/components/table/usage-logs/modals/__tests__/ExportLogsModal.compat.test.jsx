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

import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Toast } from '@douyinfe/semi-ui';
import { API } from '../../../../../helpers';
import ExportLogsModal from '../ExportLogsModal';

vi.mock('../../../../../helpers/export', async (importOriginal) => ({
  ...(await importOriginal()),
  downloadCsv: vi.fn(),
}));

const fetchExport = vi.fn();

function statusResponse(enabled) {
  return {
    data: {
      success: true,
      data: { user_log_export_enabled: enabled, log_max_range_days: 7 },
    },
  };
}

function translate(key, options = {}) {
  return key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options[name]));
}

function renderModal(admin) {
  const onClose = vi.fn();
  render(
    <ExportLogsModal
      showExportModal
      setShowExportModal={onClose}
      filters={{
        model_name: 'export-model',
        group: 'group-code',
        skill: 'used',
        ...(admin ? { user_id: '42' } : {}),
        start_timestamp: 1,
        end_timestamp: 2,
      }}
      isAdminUser={admin}
      t={translate}
    />,
  );
  return onClose;
}

beforeEach(() => {
  fetchExport
    .mockReset()
    .mockImplementation(
      async () => new Response('{"success":true,"data":{"count":0}}\n'),
    );
  vi.stubGlobal('fetch', fetchExport);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('状态在挂载后关闭普通用户导出，移除确认按钮且不产生请求', async () => {
  const error = vi.spyOn(console, 'error');
  let resolveStatus;
  vi.spyOn(API, 'get').mockReturnValue(
    new Promise((resolve) => {
      resolveStatus = resolve;
    }),
  );

  renderModal(false);
  const dialog = within(await screen.findByRole('dialog'));
  const submit = dialog.getByRole('button', { name: '导出' });
  expect(submit.disabled).toBe(false);
  expect(API.get).toHaveBeenCalledWith('/api/status');

  await act(async () => resolveStatus(statusResponse(false)));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '导出' })).toBeNull(),
  );
  expect(document.body.contains(submit)).toBe(false);
  fireEvent.click(submit);
  expect(fetchExport).not.toHaveBeenCalled();
  expect(error.mock.calls.flat().join(' ')).not.toMatch(
    /order of Hooks|Rendered (?:fewer|more) hooks/i,
  );
});

test.each([
  { admin: false, endpoint: '/api/log/self/export' },
  { admin: true, endpoint: '/api/log/export' },
])(
  '在 $endpoint 拒绝八天，合法范围保留当前筛选',
  async ({ admin, endpoint }) => {
    vi.spyOn(API, 'get').mockResolvedValue(statusResponse(!admin));
    const showError = vi.spyOn(Toast, 'error');
    const onClose = renderModal(admin);
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText(/最多 7 天/);

    const [start, end] = dialog.getAllByRole('textbox');
    const submit = dialog.getByRole('button', { name: '导出' });
    fireEvent.change(start, { target: { value: '2026-01-10' } });
    fireEvent.change(end, { target: { value: '2026-01-18' } });
    fireEvent.click(submit);
    expect(showError).toHaveBeenCalledTimes(1);
    expect(showError).toHaveBeenCalledWith('时间范围不能超过 7 天');
    expect(fetchExport).not.toHaveBeenCalled();

    fireEvent.change(end, { target: { value: '2026-01-16' } });
    fireEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(false));
    expect(fetchExport).toHaveBeenCalledTimes(1);
    const url = new URL(fetchExport.mock.calls[0][0], 'http://localhost');
    expect(url.pathname).toBe(endpoint);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      model_name: 'export-model',
      group: 'group-code',
      skill: 'used',
      ...(admin ? { user_id: '42' } : {}),
      start_timestamp: String(new Date(2026, 0, 10).getTime() / 1000),
      end_timestamp: String(new Date(2026, 0, 16).getTime() / 1000),
    });
  },
);
