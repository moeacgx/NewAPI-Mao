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
import { describe, it, expect } from 'vitest'

import type { UsageLog } from '../../data/schema'
import {
  getLogCsvHeader,
  getLogCsvRow,
  toCsvLine,
} from '../export'

describe('export', () => {
  const mockT = (key: string): string => key

  describe('getLogCsvHeader', () => {
    it('includes user and channel columns in admin view', () => {
      const header = getLogCsvHeader(true, mockT)
      expect(header).toContain('User')
      expect(header).toContain('Channel')
    })

    it('excludes user and channel columns in user view', () => {
      const header = getLogCsvHeader(false, mockT)
      expect(header).not.toContain('User')
      expect(header).not.toContain('Channel')
    })

    it('includes core columns', () => {
      const header = getLogCsvHeader(false, mockT)
      expect(header).toContain('Time')
      expect(header).toContain('Type')
      expect(header).toContain('Token')
      expect(header).toContain('Model')
      expect(header).toContain('Cost')
    })
  })

  describe('getLogCsvRow', () => {
    const mockLog: UsageLog = {
      id: 1,
      type: 0,
      created_at: 1704067200, // 2024-01-01
      username: 'testuser',
      user_id: 123,
      token_name: 'test-token',
      token_id: 1,
      channel: 1,
      channel_name: 'default',
      model_name: 'gpt-4',
      prompt_tokens: 100,
      completion_tokens: 50,
      quota: 1000,
      is_stream: false,
      content: 'test content',
      ip: '127.0.0.1',
      request_id: 'req-123',
      group: 'test-group',
      group_name: 'test-group',
      use_time: 2.5,
      upstream_request_id: '',
      other: JSON.stringify({
        cache_tokens: 10,
        cache_creation_tokens: 5,
      }),
    }

    it('includes user and channel info in admin view', () => {
      const row = getLogCsvRow(mockLog, true, mockT)
      expect(row).toContain('testuser')
      expect(row[row.length - 2]).toBe('req-123')
    })

    it('excludes user and channel info in user view', () => {
      const row = getLogCsvRow(mockLog, false, mockT)
      const adminRow = getLogCsvRow(mockLog, true, mockT)
      expect(row.length).toBeLessThan(adminRow.length)
    })

    it('formats token name correctly', () => {
      const row = getLogCsvRow(mockLog, false, mockT)
      expect(row).toContain('test-token')
    })

    it('leaves token blank when the server omits its name', () => {
      const logWithoutName = { ...mockLog, token_name: '' }
      const row = getLogCsvRow(logWithoutName, false, mockT)
      expect(row[2]).toBe('')
    })

    it('includes token counts', () => {
      const row = getLogCsvRow(mockLog, false, mockT)
      expect(row).toContain('100') // prompt_tokens
      expect(row).toContain('50') // completion_tokens
    })
  })

  describe('toCsvLine', () => {
    it('quotes all cells', () => {
      const line = toCsvLine(['a', 'b', 'c'])
      expect(line).toBe('"a","b","c"\r\n')
    })

    it('escapes double quotes', () => {
      const line = toCsvLine(['a"b', 'c'])
      expect(line).toContain('"a""b"')
    })

    it('prevents formula injection by prefixing with apostrophe', () => {
      const line = toCsvLine(['=1+1', '+2', '-text', '@test'])
      expect(line).toContain("'=1+1")
      expect(line).toContain("'+2")
      expect(line).toContain("'-text")
      expect(line).toContain("'@test")
    })

    it('does not prefix apostrophe for numbers', () => {
      const line = toCsvLine(['-123', '123.45'])
      expect(line).toContain('"-123"')
      expect(line).toContain('"123.45"')
    })

    it('ends with CRLF', () => {
      const line = toCsvLine(['a'])
      expect(line.endsWith('\r\n')).toBe(true)
    })
  })
})
