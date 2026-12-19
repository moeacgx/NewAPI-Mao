/*
Copyright (C) 2025 QuantumNous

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
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConnectionGuide from '../index';
import { guideHost } from '../host';
import { API } from '../../../helpers/api';
import { UserContext } from '../../../context/User';
import { StatusContext } from '../../../context/Status';

const originalAdapter = API.defaults.adapter;
let requests;
beforeEach(() => {
  requests = [];
  API.defaults.adapter = async (config) => {
    requests.push({
      path: config.url,
      id: config.headers.get('X-Playground-Token-Id'),
    });
    let data;
    if (config.url.startsWith('/api/token/search?')) {
      data = {
        items: [
          {
            id: 11,
            name: 'team',
            key: 'test****1234',
            status: 1,
            unlimited_quota: true,
            expired_time: -1,
          },
        ],
        page_size: 100,
        total: 1,
      };
    } else if (config.url === '/pg/token/models') {
      data = [{ id: 'team-model' }];
    } else if (config.url === '/api/token/11/key') {
      data = { key: 'classic-demo' };
    } else {
      throw new Error(config.url);
    }
    return { config, headers: {}, status: 200, data: { success: true, data } };
  };
});
afterEach(() => {
  API.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

function showGuide(slug) {
  const status = {
    system_name: '示例服务',
    server_address: 'https://example.test',
    cc_switch_api_address: 'https://api.example.test/v1/',
  };
  render(
    <UserContext.Provider value={[{ user: { id: 5 } }]}>
      <StatusContext.Provider value={[{ status }]}>
        <MemoryRouter
          initialEntries={['/console/connect/' + slug]}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <Routes>
            <Route
              path='/console/connect/:guide?'
              element={<ConnectionGuide />}
            />
          </Routes>
        </MemoryRouter>
      </StatusContext.Provider>
    </UserContext.Provider>,
  );
}

test('从 magpie 切到 Codex 保留接入工具，手动配置沿用令牌的可用模型', async () => {
  const user = userEvent.setup();
  showGuide('magpie');
  await user.click(await screen.findByRole('link', { name: /Codex/ }));
  expect(await screen.findByRole('heading', { name: 'Codex' })).toBeTruthy();
  expect(
    screen.getByRole('tab', { name: 'magpie' }).getAttribute('aria-selected'),
  ).toBe('true');
  await user.click(screen.getByRole('tab', { name: 'Manual configuration' }));
  const toml = await screen.findByText(/model = "team-model"/);
  expect(toml.textContent).toContain(
    'base_url = "https://api.example.test/v1"',
  );
  expect(requests).toContainEqual({ path: '/pg/token/models', id: '11' });
  expect(requests.some((request) => request.path.endsWith('/key'))).toBe(false);
  await user.click(screen.getByRole('tab', { name: 'auth.json' }));
  expect(
    await screen.findByText(/YOUR_API_KEY/, { selector: 'code' }),
  ).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Unlock key' }));
  expect(await screen.findByText(/sk-classic-demo/)).toBeTruthy();
});

test('系统拒绝剪贴板和备用复制时，报告失败并清理临时配置', async () => {
  userEvent.setup();
  const previous = Object.getOwnPropertyDescriptor(document, 'execCommand');
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
    new Error('denied'),
  );
  try {
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: () => false,
    });
    expect(await guideHost.copy('demo-config')).toBe(false);
    expect(document.querySelector('textarea')).toBeNull();
  } finally {
    if (previous) Object.defineProperty(document, 'execCommand', previous);
    else delete document.execCommand;
  }
});

test('Claude 的桌面端标签切换安装和重启说明，保留令牌管理入口', async () => {
  const user = userEvent.setup();
  showGuide('claude-code');
  await user.click(await screen.findByRole('tab', { name: 'Claude Desktop' }));
  expect(
    await screen.findByRole('heading', { name: 'Restart Claude Desktop' }),
  ).toBeTruthy();
  expect(
    screen.getByRole('link', { name: 'Manage API keys' }).getAttribute('href'),
  ).toBe('/console/token');
  expect(
    screen.getByRole('link', { name: 'View logs' }).getAttribute('href'),
  ).toBe('/console/log');
});
