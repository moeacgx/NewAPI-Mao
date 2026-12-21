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

import { renderQuota, timestamp2string } from './index.js'

/**
 * 导出日志CSV文件的列标题。管理员视图包含用户和渠道列。
 */
export function getLogCsvHeader(isAdmin, t) {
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

/**
 * 单条日志作为CSV行，显示与日志表格一致。
 */
export function getLogCsvRow(log, isAdmin, t) {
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

/**
 * 安全的JSON字段提取
 */
function tryGetJsonField(jsonStr, field, defaultValue) {
  try {
    const obj = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr
    return obj[field]?.toString() || defaultValue
  } catch {
    return defaultValue
  }
}

/**
 * CSV行，所有单元格都被引用。用户输入的名称可能被电子表格作为公式运行，
 * 所以以等号开头的文本会加前缀撇号。
 */
export function toCsvLine(cells) {
  const quoted = cells.map((cell) => {
    const text = typeof cell !== 'string' ? String(cell) : cell
    const needsApostrophe =
      /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)
    const escaped = needsApostrophe ? `'${text}` : text
    return `"${escaped.replaceAll('"', '""')}"`
  })
  return `${quoted.join(',')}\r\n`
}

/**
 * 保存CSV行为UTF-8文件，包含BOM以便电子表格应用正确打开。
 */
export function downloadCsv(filename, lines) {
  const blob = new Blob(['﻿', ...lines], {
    type: 'text/csv;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}
