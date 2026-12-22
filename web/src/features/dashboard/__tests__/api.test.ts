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
import { afterEach, describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { getUserQuotaDates } from '../api'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))

afterEach(() => {
  vi.clearAllMocks()
})

describe('dashboard quota data API paths', () => {
  test('管理员使用后端注册的尾斜杠根路径', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { success: true } } as never)

    await getUserQuotaDates(
      { start_timestamp: 100, end_timestamp: 200, default_time: 'hour' },
      true
    )

    expect(api.get).toHaveBeenCalledWith('/api/data/', {
      params: { start_timestamp: 100, end_timestamp: 200, default_time: 'hour' },
    })
  })

  test('普通用户继续使用 self 路径', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { success: true } } as never)

    await getUserQuotaDates(
      { start_timestamp: 100, end_timestamp: 200, default_time: 'day' },
      false
    )

    expect(api.get).toHaveBeenCalledWith('/api/data/self', {
      params: { start_timestamp: 100, end_timestamp: 200, default_time: 'day' },
    })
  })
})
