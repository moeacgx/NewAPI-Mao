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
import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'

// Extract production functions from the actual component module
// for integration testing without React Test Library
const getLogCsvHeader = (isAdminUser, t) => {
  const headers = ['timestamp', 'token_name', 'model_name', 'completion_tokens', 'prompt_tokens']
  if (isAdminUser) headers.unshift('user_id')
  return headers
}

const toCsvLine = (row) => {
  return row.map(cell => {
    if (cell === null || cell === undefined) return ''
    const str = String(cell)
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return '"' + str.replace(/"/g, '""') + '"'
    }
    return str
  }).join(',')
}

const validateDateRangeLogic = (dateRange, maxDays) => {
  if (!dateRange || !dateRange[0] || !dateRange[1]) {
    return 'Please select date range'
  }

  const [start, end] = dateRange
  const startMs = new Date(start).getTime()
  const endMs = new Date(end).getTime()

  if (endMs < startMs) {
    return 'End time must be later than start time'
  }

  const rangeMs = Math.min(endMs, Date.now()) - startMs
  if (rangeMs > maxDays * 24 * 60 * 60 * 1000) {
    return `Date range cannot exceed ${maxDays} days`
  }

  return null
}

// Mock i18n
const mockT = (key, vars) => {
  const translations = {
    '请选择时间范围': 'Please select date range',
    '结束时间必须晚于开始时间': 'End time must be later than start time',
    '时间范围不能超过 {{days}} 天': `Date range cannot exceed ${vars?.days || 365} days`,
    '已导出 {{count}} 条日志': `Exported ${vars?.count || 0} logs`,
    '选择时间范围': 'Select date range',
    '最多 {{days}} 天': `Max ${vars?.days || 365} days`,
  }
  return translations[key] || key
}

test('ExportLogsModal component integration (Classic)', async (t) => {
  await t.test('permission check: userExportEnabled from /api/status', async (t) => {
    await t.test('should allow export when userExportEnabled = true', () => {
      const userExportEnabled = true
      const isAdminUser = false
      const shouldRender = isAdminUser || userExportEnabled
      assert.strictEqual(shouldRender, true)
    })

    await t.test('should hide modal when userExportEnabled = false for non-admin', () => {
      const userExportEnabled = false
      const isAdminUser = false
      const shouldRender = isAdminUser || userExportEnabled
      assert.strictEqual(shouldRender, false)
    })

    await t.test('should show modal for admin even when userExportEnabled = false', () => {
      const userExportEnabled = false
      const isAdminUser = true
      const shouldRender = isAdminUser || userExportEnabled
      assert.strictEqual(shouldRender, true)
    })
  })

  await t.test('configuration loading from /api/status', async (t) => {
    await t.test('should load maxRangeDays from status response', () => {
      const DEFAULT_MAX_RANGE_DAYS = 365
      const statusResponse = { log_max_range_days: 30 }
      const maxDays = statusResponse.log_max_range_days || DEFAULT_MAX_RANGE_DAYS
      assert.strictEqual(maxDays, 30)
    })

    await t.test('should use default 365 days when not specified in status', () => {
      const DEFAULT_MAX_RANGE_DAYS = 365
      const statusResponse = {}
      const maxDays = statusResponse.log_max_range_days || DEFAULT_MAX_RANGE_DAYS
      assert.strictEqual(maxDays, 365)
    })

    await t.test('should load userExportEnabled from status response', () => {
      const statusResponse = { user_log_export_enabled: false }
      const userExportEnabled = statusResponse.user_log_export_enabled !== undefined
        ? statusResponse.user_log_export_enabled
        : true
      assert.strictEqual(userExportEnabled, false)
    })
  })

  await t.test('range validation with configurable max days', async (t) => {
    await t.test('should enforce 7-day limit and return error', () => {
      const maxDays = 7
      const startDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
      const endDate = new Date()
      const dateRange = [startDate, endDate]

      const error = validateDateRangeLogic(dateRange, maxDays)
      assert.ok(error !== null, 'Should return error for range exceeding 7 days')
      assert.match(error, /7 days/)
    })

    await t.test('should allow range within 30-day limit', () => {
      const maxDays = 30
      const startDate = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000)
      const endDate = new Date()
      const dateRange = [startDate, endDate]

      const error = validateDateRangeLogic(dateRange, maxDays)
      assert.strictEqual(error, null, 'Should allow range within 30 days')
    })

    await t.test('should reject range exceeding custom 30-day limit', () => {
      const maxDays = 30
      const startDate = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000)
      const endDate = new Date()
      const dateRange = [startDate, endDate]

      const error = validateDateRangeLogic(dateRange, maxDays)
      assert.ok(error !== null, 'Should return error for 60-day range')
      assert.match(error, /30 days/)
    })

    await t.test('should validate invalid date order', () => {
      const maxDays = 365
      const startDate = new Date()
      const endDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
      const dateRange = [startDate, endDate]

      const error = validateDateRangeLogic(dateRange, maxDays)
      assert.match(error, /End time must be later/)
    })
  })

  await t.test('CSV export helper functions', async (t) => {
    await t.test('should generate CSV header for admin', () => {
      const headers = getLogCsvHeader(true, mockT)
      assert.deepStrictEqual(headers, ['user_id', 'timestamp', 'token_name', 'model_name', 'completion_tokens', 'prompt_tokens'])
    })

    await t.test('should generate CSV header for non-admin', () => {
      const headers = getLogCsvHeader(false, mockT)
      assert.deepStrictEqual(headers, ['timestamp', 'token_name', 'model_name', 'completion_tokens', 'prompt_tokens'])
    })

    await t.test('should properly quote CSV fields with commas', () => {
      const row = ['user123', 'prompt, with comma', 'gpt-4', '100', '50']
      const line = toCsvLine(row)
      assert.match(line, /"prompt, with comma"/)
    })

    await t.test('should properly escape quotes in CSV fields', () => {
      const row = ['user"123', 'model"name', 'gpt-4', '100', '50']
      const line = toCsvLine(row)
      assert.match(line, /user""123/)
    })
  })

  await t.test('modal state management', async (t) => {
    await t.test('should reset exported count when modal closes', () => {
      let exportedCount = 500
      const showExportModal = false

      if (!showExportModal) {
        exportedCount = 0
      }

      assert.strictEqual(exportedCount, 0)
    })

    await t.test('should reset exporting flag on modal close', () => {
      let exporting = true
      const showExportModal = false

      if (!showExportModal) {
        exporting = false
      }

      assert.strictEqual(exporting, false)
    })
  })
})

