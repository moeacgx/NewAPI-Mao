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
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StatusProvider } from '../../../context/Status';
import { UserProvider } from '../../../context/User';
import { ThemeProvider } from '../../../context/Theme';

const apiGet = vi.fn();

// The routed app imports the auth forms, whose Telegram widget ships untranspiled
// JSX that Vite cannot parse in tests; the supplier page never renders it.
vi.mock('react-telegram-login', () => ({ default: () => null }));
vi.mock('react-telegram-login/src', () => ({ default: () => null }));

vi.mock('../../../helpers', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    API: {
      ...actual.API,
      get: (...args) => apiGet(...args),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    },
  };
});

import PageLayout from '../PageLayout';

const statusPayload = {
  setup: true,
  HeaderNavModules: JSON.stringify({
    home: true,
    console: true,
    pricing: { enabled: true, requireAuth: false },
    supplier_application: true,
    docs: false,
    about: true,
  }),
  SidebarModulesAdmin: JSON.stringify({}),
};

function mockApi() {
  apiGet.mockImplementation((url) => {
    if (url === '/api/status') {
      return Promise.resolve({ data: { success: true, data: statusPayload } });
    }
    return Promise.resolve({ data: { success: true, data: {} } });
  });
}

function renderLayout(initialPath = '/console/supplier-applications') {
  return render(
    <StatusProvider>
      <UserProvider>
        <MemoryRouter
          initialEntries={[initialPath]}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <ThemeProvider>
            <PageLayout />
          </ThemeProvider>
        </MemoryRouter>
      </UserProvider>
    </StatusProvider>,
  );
}

function requestedUrls() {
  return apiGet.mock.calls.map(([url]) => url);
}

beforeEach(() => {
  mockApi();
});

afterEach(() => {
  apiGet.mockReset();
  window.localStorage.clear();
});

describe('Classic 供货商申请公开页面外框', () => {
  it('匿名访问保留控制台侧栏外观，只显示公开导航且不请求账号数据', async () => {
    renderLayout();

    await waitFor(() =>
      expect(document.querySelector('.sidebar-container')).not.toBeNull(),
    );
    const sidebar = document.querySelector('.sidebar-container');
    expect(within(sidebar).getByText('Supplier Application')).not.toBeNull();
    expect(within(sidebar).getByText('首页')).not.toBeNull();
    // 控制台入口属于私有菜单，访客侧栏不显示。
    expect(within(sidebar).queryByText('控制台')).toBeNull();
    // 侧栏是访客版本，账号侧栏的接口不会发出。
    const urls = requestedUrls();
    expect(urls).not.toContain('/api/user/self');
    expect(urls.some((url) => String(url).startsWith('/api/extensions'))).toBe(
      false,
    );
    // 申请页本身仍然挂载在控制台外壳内。
    await waitFor(() =>
      expect(document.querySelector('.classic-console-page')).not.toBeNull(),
    );
  });

  it('匿名移动端通过页头开关展开访客侧栏', async () => {
    const originalMatchMedia = window.matchMedia;
    // useIsMobile 读取 matchMedia 结果；测试里让移动断点命中。
    window.matchMedia = (query) => ({
      matches: query.includes('max-width: 767px'),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    });

    try {
      renderLayout();
      await waitFor(() =>
        expect(document.querySelector('.classic-console-page')).not.toBeNull(),
      );
      expect(document.querySelector('.sidebar-container')).toBeNull();

      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: '打开侧边栏' }));
      await waitFor(() =>
        expect(document.querySelector('.sidebar-container')).not.toBeNull(),
      );
      const sidebar = document.querySelector('.sidebar-container');
      expect(within(sidebar).getByText('Supplier Application')).not.toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
