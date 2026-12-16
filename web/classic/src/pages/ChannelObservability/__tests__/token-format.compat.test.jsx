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
import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';

import { ImpactExplorer } from '../../../../../shared/channel-impact';

it.each([
  [60, 0.6, '60', '60.00%'],
  [0, 0, '0', '0.00%'],
  [null, null, '—', '—'],
])(
  'Classic 缓存读取 %s 保留零和未知，Token 使用紧凑数量及完整提示',
  async (read, ratio, expectedRead, expectedRatio) => {
    const row = {
      key: 'id:7',
      group_key: 'id:7',
      group_name: '企业组',
      calls: 100,
      cache_input: 100,
      cache_output: 5286529,
      cache_read: read,
      cache_write: 7849,
      cache_paired_input: ratio == null ? null : 100,
      cache_pair_count: ratio == null ? 0 : 1,
      cache_usage_count: 1,
      cache_ratio: ratio,
    };
    const load = async () => ({
      success: true,
      data: {
        view: 'groups',
        start_timestamp: 1799913600,
        end_timestamp: 1800000000,
        page: 1,
        page_size: 30,
        total: 1,
        model_dimension: 'requested',
        minimum: 30,
        reliable: true,
        coverage: { complete: true },
        config: {},
        summary: row,
        items: [row],
      },
    });
    render(
      <ImpactExplorer
        tab='overview'
        params={new URLSearchParams()}
        range='24h'
        Button='button'
        load={load}
      />,
    );
    const item = await screen.findByRole('row', { name: /企业组/ });
    const cell = within(item).getAllByRole('cell')[1];
    expect(cell.textContent).toContain('100 / 5.29M');
    expect(cell.textContent).toContain(`Cache read ↓ ${expectedRead}`);
    expect(cell.textContent).toContain('Cache write ↑ 7.85K');
    const badge = within(cell).getByLabelText(
      `Cache read ratio ${expectedRatio}`,
    );
    expect(badge.textContent).toContain(expectedRatio);
    const exact = within(cell).getByTitle(
      `${row.cache_output.toLocaleString()} Token`,
    );
    expect(exact.textContent).toContain('5.29M');
    expect(cell.textContent).not.toContain('Token');
  },
);
