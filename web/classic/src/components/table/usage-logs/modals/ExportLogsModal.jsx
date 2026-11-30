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

import React, { useState, useRef, useEffect } from 'react'
import {
  Modal,
  Button,
  Space,
  DatePicker,
  Spin,
  Typography,
  Toast,
} from '@douyinfe/semi-ui'
import {
  getLogCsvHeader,
  getLogCsvRow,
  toCsvLine,
  downloadCsv,
} from '../../../../helpers/export'
import { API } from '../../../../helpers'
import dayjs from 'dayjs'

const { Text } = Typography

const DEFAULT_MAX_RANGE_DAYS = 365

const ExportLogsModal = ({
  showExportModal,
  setShowExportModal,
  filters,
  isAdminUser,
  stat,
  onExport,
  t,
}) => {
  const [dateRange, setDateRange] = useState([
    dayjs().subtract(7, 'days').toDate(),
    dayjs().toDate(),
  ])
  const [exporting, setExporting] = useState(false)
  const [exportedCount, setExportedCount] = useState(0)
  const [maxDays, setMaxDays] = useState(DEFAULT_MAX_RANGE_DAYS)
  const [userExportEnabled, setUserExportEnabled] = useState(true)
  const abortRef = useRef(null)

  // Load real log export configuration from server
  useEffect(() => {
    const loadConfig = async () => {
      try {
        const res = await API.get('/api/status')
        const config = res?.data?.success ? res.data.data : undefined
        if (config?.log_max_range_days) {
          setMaxDays(config.log_max_range_days)
        }
        if (typeof config?.user_log_export_enabled === 'boolean') {
          setUserExportEnabled(config.user_log_export_enabled)
        }
      } catch {
        // Keep default if config fetch fails
      }
    }
    if (showExportModal) {
      loadConfig()
    }
  }, [showExportModal])

  // Reset state when modal closes
  useEffect(() => {
    if (!showExportModal) {
      setExporting(false)
      setExportedCount(0)
    }
  }, [showExportModal])

  // Check if user is allowed to export (after all hooks called)
  if (!isAdminUser && !userExportEnabled) {
    return null
  }

  const validateDateRange = () => {
    if (!dateRange || !dateRange[0] || !dateRange[1]) {
      return t('请选择时间范围')
    }

    const [start, end] = dateRange
    const startMs = new Date(start).getTime()
    const endMs = new Date(end).getTime()

    if (endMs < startMs) {
      return t('结束时间必须晚于开始时间')
    }

    const rangeMs = Math.min(endMs, Date.now()) - startMs
    if (rangeMs > maxDays * 24 * 60 * 60 * 1000) {
      return t('时间范围不能超过 {{days}} 天', { days: maxDays })
    }

    return null
  }

  const handleExport = async () => {
    const rangeError = validateDateRange()
    if (rangeError) {
      Toast.error(rangeError)
      return
    }

    const controller = new AbortController()
    abortRef.current = controller
    setExporting(true)
    setExportedCount(0)

    try {
      const lines = [toCsvLine(getLogCsvHeader(isAdminUser, t))]
      const [start, end] = dateRange

      const params = {
        ...filters,
        start_timestamp: Math.floor(start.getTime() / 1000),
        end_timestamp: Math.floor(end.getTime() / 1000),
      }

      const endpoint = isAdminUser ? '/api/log/export' : '/api/log/self/export'
      const response = await fetch(endpoint + '?' + new URLSearchParams(params), {
        credentials: 'include',
        signal: controller.signal,
      })

      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => null)
        throw new Error(
          body?.message || `HTTP ${response.status}`
        )
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let result = null
      let count = 0

      for (;;) {
        const { done, value } = await reader.read()
        buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
        const bufferLines = buffer.split('\n')
        buffer = done ? '' : (bufferLines.pop() || '')

        for (const line of bufferLines) {
          if (!line.trim()) continue
          try {
            const parsed = JSON.parse(line)
            if (typeof parsed.success === 'boolean') {
              result = parsed
            } else {
              lines.push(toCsvLine(getLogCsvRow(parsed, isAdminUser, t)))
              count++
              if (count % 500 === 0) {
                setExportedCount(count)
              }
            }
          } catch {
            throw new Error('服务器响应格式错误')
          }
        }
        if (done) break
      }

      if (result?.success !== true) {
        throw new Error(result?.message || '导出失败')
      }

      downloadCsv(
        `usage-logs-${dayjs(start).format('YYYYMMDD')}-${dayjs(end).format(
          'YYYYMMDD'
        )}.csv`,
        lines
      )
      Toast.success(t('已导出 {{count}} 条日志', { count }))
      setShowExportModal(false)
    } catch (error) {
      if (error.name !== 'AbortError') {
        Toast.error(error.message || t('日志导出失败'))
      }
    } finally {
      abortRef.current = null
      setExporting(false)
      setExportedCount(0)
    }
  }

  const handleCancel = () => {
    if (exporting) {
      abortRef.current?.abort()
    }
    setShowExportModal(false)
  }

  return (
    <Modal
      title={t('导出日志')}
      visible={showExportModal}
      onCancel={handleCancel}
      footer={
        <Space>
          <Button onClick={handleCancel}>{t('取消')}</Button>
          <Button
            type='primary'
            onClick={handleExport}
            disabled={exporting}
            loading={exporting}
          >
            {t('导出')}
          </Button>
        </Space>
      }
    >
      <Spin spinning={exporting} tip={t('已导出 {{count}} 条日志', { count: exportedCount })}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <Text strong>{t('选择时间范围')} (最多 {maxDays} 天)</Text>
            <div style={{ marginTop: '8px' }}>
              <DatePicker
                type='dateRange'
                value={dateRange}
                onChange={(val) => setDateRange(val)}
                disabled={exporting}
                style={{ width: '100%' }}
              />
            </div>
          </div>
          <Text type='secondary' size='small'>
            {t('选择的时间范围和此页面的其他筛选条件都会应用于导出。')}
            {isAdminUser && t('管理员导出所有用户的日志。')}
            {!isAdminUser && t('用户只能导出自己的日志。')}
          </Text>
        </div>
      </Spin>
    </Modal>
  )
}

export default ExportLogsModal
