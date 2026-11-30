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

import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  getLogCsvHeader,
  getLogCsvRow,
  toCsvLine,
} from '../export'

describe('Classic export.js', () => {
  const mockT = (key) => key

  describe('getLogCsvHeader', () => {
    it('返回用户视图列（无用户/渠道列）', () => {
      const headers = getLogCsvHeader(false, mockT)
      expect(headers).toContain('时间')
      expect(headers).toContain('类型')
      expect(headers).toContain('令牌')
      expect(headers).not.toContain('用户')
      expect(headers).not.toContain('渠道')
    })

    it('返回管理员视图列（包含用户/渠道列）', () => {
      const headers = getLogCsvHeader(true, mockT)
      expect(headers).toContain('时间')
      expect(headers).toContain('用户')
      expect(headers).toContain('渠道')
      expect(headers).toContain('模型')
    })
  })

  describe('getLogCsvRow', () => {
    const mockLog = {
      created_at: 1234567890,
      type_name: '消费',
      username: 'testuser',
      token_name: 'my-token',
      token_key: 'sk-xxx',
      model_name: 'gpt-4',
      is_stream: false,
      prompt_tokens: 100,
      completion_tokens: 50,
      quota: 0.5,
      use_time: 1.2,
      ip: '192.168.1.1',
      request_id: 'req-123',
      content: 'test content',
      channel: 1,
      channel_name: '官方',
      group: 'default',
      other: JSON.stringify({
        cache_tokens: 10,
        cache_creation_tokens_5m: 5,
      }),
    }

    it('用户视图行不包含用户和渠道', () => {
      const row = getLogCsvRow(mockLog, false, mockT)
      const headerCount = getLogCsvHeader(false, mockT).length
      expect(row.length).toBe(headerCount)
      // 用户视图顺序：时间, 类型, 令牌, 分组, 模型, 流式, ...
      expect(row[0]).not.toBe('')
      expect(row[2]).toBe('my-token') // token位置
    })

    it('管理员视图行包含用户和渠道', () => {
      const row = getLogCsvRow(mockLog, true, mockT)
      const headerCount = getLogCsvHeader(true, mockT).length
      expect(row.length).toBe(headerCount)
      // 管理员视图顺序：时间, 类型, 用户, 令牌, 分组, 模型, 渠道, ...
      expect(row[2]).toBe('testuser') // 用户位置
      expect(row[3]).toBe('my-token') // token位置
    })

    it('使用token_key作为fallback', () => {
      const logWithoutTokenName = { ...mockLog, token_name: '' }
      const row = getLogCsvRow(logWithoutTokenName, false, mockT)
      expect(row[2]).toBe('sk-xxx') // 应该使用token_key
    })

    it('格式化渠道信息', () => {
      const row = getLogCsvRow(mockLog, true, mockT)
      // 在管理员视图中找到渠道位置
      const headerIndex = getLogCsvHeader(true, mockT).indexOf('渠道')
      expect(row[headerIndex]).toMatch(/#1/)
      expect(row[headerIndex]).toContain('官方')
    })

    it('处理空JSON other字段', () => {
      const logWithEmptyOther = { ...mockLog, other: '' }
      const row = getLogCsvRow(logWithEmptyOther, false, mockT)
      // 缓存读、缓存写应为默认值
      expect(row).toBeDefined()
    })

    it('缓存写计算正确', () => {
      const logWithCache = {
        ...mockLog,
        other: JSON.stringify({
          cache_creation_tokens_5m: 20,
          cache_creation_tokens_1h: 30,
        }),
      }
      const row = getLogCsvRow(logWithCache, false, mockT)
      // 缓存写 = 5m + 1h = 50
      expect(row).toContain('50')
    })
  })

  describe('toCsvLine', () => {
    it('正常单元格生成CSV行', () => {
      const cells = ['time', 'type', 'token', 'model']
      const line = toCsvLine(cells)
      expect(line).toContain('"time"')
      expect(line).toContain('"type"')
      expect(line).toContain('"token"')
      expect(line).toContain('"model"')
      expect(line).toContain('\r\n')
    })

    it('防止公式注入（=前缀）', () => {
      const cells = ['=1+1', 'normal', 'test']
      const line = toCsvLine(cells)
      expect(line).toContain("'=1+1")
    })

    it('防止公式注入（+前缀）', () => {
      const cells = ['+123', 'normal']
      const line = toCsvLine(cells)
      expect(line).toContain("'+123")
    })

    it('防止公式注入（-前缀）', () => {
      const cells = ['-456', 'data']
      const line = toCsvLine(cells)
      expect(line).toContain("'-456")
    })

    it('防止公式注入（@前缀）', () => {
      const cells = ['@import', 'value']
      const line = toCsvLine(cells)
      expect(line).toContain("'@import")
    })

    it('不转义负数', () => {
      const cells = ['-123.45', '100', '-50']
      const line = toCsvLine(cells)
      // 负数应该不加撇号
      expect(line).toContain('"-123.45"')
      expect(line).toContain('"100"')
      expect(line).toContain('"-50"')
      expect(line).not.toContain("'-123.45")
    })

    it('转义双引号', () => {
      const cells = ['test"quote', 'normal']
      const line = toCsvLine(cells)
      expect(line).toContain('test""quote')
    })

    it('处理非字符串单元格', () => {
      const cells = [123, true, null, { key: 'value' }]
      const line = toCsvLine(cells)
      expect(line).toContain('"123"')
      expect(line).toContain('"true"')
      expect(line).toContain('"null"')
      expect(line).toContain('"[object Object]"')
    })
  })
})
