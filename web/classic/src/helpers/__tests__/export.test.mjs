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

import test from 'node:test'
import assert from 'node:assert/strict'

const mockT = (key) => key

// Mock dependencies
const renderQuota = (quota) => quota ? quota.toFixed(2) : '0.00'
const timestamp2string = (ts) => ts ? new Date(ts * 1000).toISOString() : ''

// Copy the functions from export.js for testing
function getLogCsvHeader(isAdmin, t) {
  return [
    t('时间'),
    t('类型'),
    ...(isAdmin ? [t('用户')] : []),
    t('令牌'),
    t('分组'),
    t('模型'),
    ...(isAdmin ? [t('渠道')] : []),
    t('流式'),
    t('输入Token'),
    t('输出Token'),
    t('缓存读'),
    t('缓存写'),
    t('费用'),
    t('耗时'),
    t('IP'),
    t('请求ID'),
    t('详情'),
  ]
}

function getLogCsvRow(log, isAdmin, t) {
  let cacheWrite = 0
  if (log.other) {
    try {
      const other = typeof log.other === 'string' ? JSON.parse(log.other) : log.other
      cacheWrite = (other?.cache_creation_tokens_5m || 0) +
        (other?.cache_creation_tokens_1h || 0) ||
        other?.cache_creation_tokens ||
        0
    } catch {}
  }

  let channel = ''
  if (log.channel) {
    channel = log.channel_name
      ? `#${log.channel} ${log.channel_name}`
      : `#${log.channel}`
  }

  const tokenName = log.token_name || log.token_key || ''

  return [
    timestamp2string(log.created_at),
    log.type_name || log.type || '',
    ...(isAdmin ? [log.username || ''] : []),
    tokenName,
    log.group || '',
    log.model_name || '',
    ...(isAdmin ? [channel] : []),
    log.is_stream ? t('是') : t('否'),
    log.prompt_tokens?.toString() || '',
    log.completion_tokens?.toString() || '',
    log.other ? tryGetJsonField(log.other, 'cache_tokens', '0') : '',
    cacheWrite.toString(),
    log.quota !== undefined ? renderQuota(log.quota) : '',
    log.use_time ? `${log.use_time}s` : '',
    log.ip || '',
    log.request_id || '',
    log.content || '',
  ]
}

function tryGetJsonField(jsonStr, field, defaultValue) {
  try {
    const obj = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr
    return obj[field]?.toString() || defaultValue
  } catch {
    return defaultValue
  }
}

function toCsvLine(cells) {
  const quoted = cells.map((cell) => {
    const text = typeof cell !== 'string' ? String(cell) : cell
    const needsApostrophe =
      /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)
    const escaped = needsApostrophe ? `'${text}` : text
    return `"${escaped.replaceAll('"', '""')}"`
  })
  return `${quoted.join(',')}\r\n`
}

test('Classic export.js', async (t) => {
  await t.test('getLogCsvHeader', async (t) => {
    await t.test('返回用户视图列（无用户/渠道列）', () => {
      const headers = getLogCsvHeader(false, mockT)
      assert(headers.includes('时间'))
      assert(headers.includes('类型'))
      assert(headers.includes('令牌'))
      assert(!headers.includes('用户'))
      assert(!headers.includes('渠道'))
    })

    await t.test('返回管理员视图列（包含用户/渠道列）', () => {
      const headers = getLogCsvHeader(true, mockT)
      assert(headers.includes('时间'))
      assert(headers.includes('用户'))
      assert(headers.includes('渠道'))
      assert(headers.includes('模型'))
    })
  })

  await t.test('getLogCsvRow', async (t) => {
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

    await t.test('用户视图行不包含用户和渠道', () => {
      const row = getLogCsvRow(mockLog, false, mockT)
      const headerCount = getLogCsvHeader(false, mockT).length
      assert.equal(row.length, headerCount)
      assert.notEqual(row[0], '')
      assert.equal(row[2], 'my-token')
    })

    await t.test('管理员视图行包含用户和渠道', () => {
      const row = getLogCsvRow(mockLog, true, mockT)
      const headerCount = getLogCsvHeader(true, mockT).length
      assert.equal(row.length, headerCount)
      assert.equal(row[2], 'testuser')
      assert.equal(row[3], 'my-token')
    })

    await t.test('使用token_key作为fallback', () => {
      const logWithoutTokenName = { ...mockLog, token_name: '' }
      const row = getLogCsvRow(logWithoutTokenName, false, mockT)
      assert.equal(row[2], 'sk-xxx')
    })

    await t.test('格式化渠道信息', () => {
      const row = getLogCsvRow(mockLog, true, mockT)
      const headerIndex = getLogCsvHeader(true, mockT).indexOf('渠道')
      assert.match(row[headerIndex], /#1/)
      assert(row[headerIndex].includes('官方'))
    })

    await t.test('处理空JSON other字段', () => {
      const logWithEmptyOther = { ...mockLog, other: '' }
      const row = getLogCsvRow(logWithEmptyOther, false, mockT)
      assert(row !== undefined)
    })

    await t.test('缓存写计算正确', () => {
      const logWithCache = {
        ...mockLog,
        other: JSON.stringify({
          cache_creation_tokens_5m: 20,
          cache_creation_tokens_1h: 30,
        }),
      }
      const row = getLogCsvRow(logWithCache, false, mockT)
      assert(row.some(cell => String(cell) === '50'))
    })
  })

  await t.test('toCsvLine', async (t) => {
    await t.test('正常单元格生成CSV行', () => {
      const cells = ['time', 'type', 'token', 'model']
      const line = toCsvLine(cells)
      assert(line.includes('"time"'))
      assert(line.includes('"type"'))
      assert(line.includes('"token"'))
      assert(line.includes('"model"'))
      assert(line.includes('\r\n'))
    })

    await t.test('防止公式注入（=前缀）', () => {
      const cells = ['=1+1', 'normal', 'test']
      const line = toCsvLine(cells)
      assert(line.includes("'=1+1"))
    })

    await t.test('防止公式注入（+前缀）', () => {
      const cells = ['+123', 'normal']
      const line = toCsvLine(cells)
      assert(line.includes("'+123"))
    })

    await t.test('防止公式注入（-前缀）', () => {
      const cells = ['-SUM(A:B)', 'data']
      const line = toCsvLine(cells)
      assert(line.includes("'-SUM(A:B)"))
    })

    await t.test('防止公式注入（@前缀）', () => {
      const cells = ['@import', 'value']
      const line = toCsvLine(cells)
      assert(line.includes("'@import"))
    })

    await t.test('不转义负数', () => {
      const cells = ['-123.45', '100', '-50']
      const line = toCsvLine(cells)
      assert(line.includes('"-123.45"'))
      assert(line.includes('"100"'))
      assert(line.includes('"-50"'))
      assert(!line.includes("'-123.45"))
    })

    await t.test('转义双引号', () => {
      const cells = ['test"quote', 'normal']
      const line = toCsvLine(cells)
      assert(line.includes('test""quote'))
    })

    await t.test('处理非字符串单元格', () => {
      const cells = [123, true, null, { key: 'value' }]
      const line = toCsvLine(cells)
      assert(line.includes('"123"'))
      assert(line.includes('"true"'))
      assert(line.includes('"null"'))
      assert(line.includes('"[object Object]"'))
    })
  })
})
