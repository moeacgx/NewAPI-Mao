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

import React, { useCallback, useEffect, useRef, useState } from 'react';

import { API } from '../../helpers';
import { API_ROOT } from './utils';

export const HEALTH_META = {
  abnormal: { label: '异常', tone: 'bad' },
  attention: { label: '需关注', tone: 'warn' },
  normal: { label: '正常', tone: 'good' },
  insufficient_data: { label: '数据不足', tone: 'muted' },
};

export const ISSUE_LABELS = {
  timeout: '上游超时',
  rate_limit: '上游限流',
  insufficient_quota: '上游额度不足',
  upstream_error: '上游服务错误',
  transport_error: '连接或传输错误',
  stream_interrupted: '流式响应中断',
  protocol_error: '协议或解析错误',
  client_error: '客户端请求错误',
  client_cancelled: '客户端主动取消',
  gateway_error: '网关错误',
  unknown: '未知原因',
};

export const ISSUE_OPTIONS = Object.entries(ISSUE_LABELS).map(
  ([value, label]) => ({ value, label }),
);

const CHANNEL_ATTRIBUTABLE = new Set([
  'timeout',
  'rate_limit',
  'insufficient_quota',
  'upstream_error',
  'transport_error',
  'stream_interrupted',
  'protocol_error',
  'gateway_error',
]);

export const healthMeta = (level) =>
  HEALTH_META[level] || HEALTH_META.insufficient_data;

export const healthRank = (level) =>
  ({ abnormal: 0, attention: 1, insufficient_data: 2, normal: 3 })[level] ?? 3;

export const worstHealth = (levels) => {
  let worst = 'insufficient_data';
  let rank = Number.POSITIVE_INFINITY;
  for (const level of levels || []) {
    const current = healthRank(level);
    if (current < rank) {
      rank = current;
      worst = level;
    }
  }
  return worst;
};

export const issueLabel = (type) => ISSUE_LABELS[type] || type || '未知原因';

export const isChannelAttributable = (type) =>
  Boolean(type && CHANNEL_ATTRIBUTABLE.has(type));

export const formatRatio = (value, digits = 2) => {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(Number(value))
  ) {
    return '—';
  }
  return `${(Number(value) * 100).toFixed(digits)}%`;
};

export const formatTps = (value) => {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(Number(value))
  ) {
    return '—';
  }
  const number = Number(value);
  return number >= 100 ? number.toFixed(0) : number.toFixed(1);
};

export const shortenFingerprint = (value) =>
  value && value.length > 16 ? `${value.slice(0, 12)}…` : value || '—';

export const channelTps = (channel) =>
  channel.stream ? channel.stream_tps : channel.nonstream_tps;

export const statusSemantics = (present, code) => {
  if (present === false) {
    return {
      label: '状态未知',
      explanation: '未采集到上游 HTTP 状态，不能伪造状态码。',
      tone: 'muted',
    };
  }
  if (!code) {
    return {
      label: '未收到 HTTP 响应',
      explanation: '上游未返回 HTTP 状态，可能为超时、连接或传输阶段失败。',
      tone: 'bad',
    };
  }
  if (code === 429) {
    return {
      label: 'HTTP 429 · 限流或额度受限',
      explanation: '上游因频率限制或额度不足拒绝请求，两者分开统计。',
      tone: 'warn',
    };
  }
  if (code === 401 || code === 403) {
    return {
      label: `HTTP ${code} · 上游鉴权失败`,
      explanation: '上游拒绝了该渠道的凭证。',
      tone: 'bad',
    };
  }
  if (code === 404) {
    return {
      label: 'HTTP 404 · 模型或路径不存在',
      explanation: '上游找不到请求的模型或端点。',
      tone: 'warn',
    };
  }
  if (code >= 500) {
    return {
      label: `HTTP ${code} · 上游服务错误`,
      explanation: '上游在处理请求时失败。',
      tone: 'bad',
    };
  }
  if (code >= 400) {
    return {
      label: `HTTP ${code} · 请求被上游拒绝`,
      explanation: '上游拒绝了请求，需要结合参数、权限或模型能力判断。',
      tone: 'warn',
    };
  }
  return {
    label: `HTTP ${code}`,
    explanation: '上游返回了非失败状态。',
    tone: 'good',
  };
};

export const describeHealth = (level, reasons, t) => {
  const meta = healthMeta(level);
  if (!reasons || !reasons.length) return t(meta.label);
  const reason = reasons[0];
  if (reason.code === 'quality_success_rate_low') {
    return t('成功率 {{value}} 低于阈值 {{threshold}}', {
      value: formatRatio(reason.current_value),
      threshold: formatRatio(reason.threshold),
    });
  }
  if (reason.code === 'stream_speed_decline') {
    return t('生成速度由 {{baseline}} 降至 {{value}} token/s', {
      baseline: formatTps(reason.baseline_value),
      value: formatTps(reason.current_value),
    });
  }
  if (reason.code === 'ttft_increase') {
    return t('首字等待由 {{baseline}} ms 升至 {{value}} ms', {
      baseline: Math.round(Number(reason.baseline_value || 0)),
      value: Math.round(Number(reason.current_value || 0)),
    });
  }
  if (reason.code === 'insufficient_data') return t('有效样本不足，暂不判断');
  return t(meta.label);
};

export const fetchAnalytics = async (path, params, signal) => {
  if (path === '/model-performance')
    params = new URLSearchParams([...params, ['closed', '1']]);
  const response = await API.get(`${API_ROOT}${path}`, {
    params,
    signal,
    skipErrorHandler: true,
  });
  const payload = response.data;
  if (!payload || payload.success === false || payload.data === undefined) {
    throw new Error(payload?.message || '加载失败');
  }
  if (path === '/errors') {
    const matrix = params.get('view') === 'matrix';
    if (
      !Array.isArray(payload.data.items) ||
      payload.data.items.some((row) => !row.fingerprint) ||
      matrix !== !!payload.data.matrix_axis ||
      (matrix && payload.data.matrix_axis?.kind !== 'fingerprint_channel')
    )
      throw new Error('加载失败');
  }
  return payload.data;
};

/**
 * 默认 24 小时窗口省略时间参数，由后端选择已闭合的时间桶。
 * 拿到实际边界后，分页、矩阵与下钻复用同一对边界；刷新或改时间才重新取。
 *
 * 窗口按筛选/刷新代次保存：代次一变，返回值立即变回 null，不依赖事后 effect 清理，
 * 旧代次窗口不会进入新代次请求。提交时校验代次，placeholder 或迟到的旧响应无法锁定窗口。
 */
export function useInsightWindow(generationKey) {
  const [state, setState] = useState(null);
  const latestKey = useRef(generationKey);
  useEffect(() => {
    latestKey.current = generationKey;
  }, [generationKey]);
  const window = state && state.key === generationKey ? state.window : null;
  const commit = useCallback((key, next) => {
    if (key !== latestKey.current) return;
    setState((previous) =>
      previous && previous.key === key ? previous : { key, window: next },
    );
  }, []);
  return [window, commit];
}

export const insightGenerationKey = (queryKey, refreshKey) =>
  `${queryKey}|${refreshKey}`;

/**
 * 默认 24 小时窗口要先拿到后端返回的真实边界，矩阵、趋势、明细和分页才能复用。
 * 显式时间筛选本身就带边界，可以立即请求。
 */
export const hasResolvedWindow = (range, window) =>
  range !== '24h' || window !== null;

export const windowExtra = (window) =>
  window
    ? {
        start_timestamp: window.start,
        end_timestamp: window.end,
      }
    : {};

export const omitWindowFor = (range, window) => !window && range === '24h';

export const captureWindow = (data) =>
  data && data.start_timestamp && data.end_timestamp
    ? { start: data.start_timestamp, end: data.end_timestamp }
    : null;
