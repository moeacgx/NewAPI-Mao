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
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { API } from '../../../helpers';
import { ImpactExplorer } from '../../../../../shared/channel-impact';
import ErrorsView from '../ErrorsView';
import IssuesView from '../IssuesView';
import ModelsView from '../ModelsView';
import OverviewView from '../OverviewView';
import ChannelObservability from '../index';
import SpeedMonitorView from '../SpeedMonitorView';

vi.mock('../../../helpers', () => ({ API: { get: vi.fn() } }));

const coverage = {
  source: 'failure_events',
  complete: false,
  recorded_failure_count: 10,
  terminal_failure_count: 20,
  classified_failure_count: 8,
  coverage_rate: 0.5,
  reasons: [],
};

const envelope = (data) => ({ data: { success: true, data } });

it('全部响应方式下只有非流式请求时收起旧响应头计时，保留总耗时、状态、用量和费用', async () => {
  API.get.mockImplementation(async (url) => {
    if (url.endsWith('/summary')) {
      return envelope({
        summary: {
          channel_attempt_count: 1,
          channel_quality_success_rate: 1,
          avg_latency_ms: 2500,
          p95_latency_ms: 3000,
          avg_ttft_ms: 140,
          p95_ttft_ms: 180,
          total_tokens: 12345,
          charged_micro_usd: 125000,
        },
      });
    }
    if (url.endsWith('/status-codes')) {
      return envelope({
        items: [{ status_present: true, status_code: 200, count: 1 }],
      });
    }
    return envelope({ points: [] });
  });
  const row = {
    key: 'id:7',
    group_key: 'id:7',
    group_name: '企业组',
    calls: 1,
    duration: 2.5,
    reason: 'No streaming samples',
  };
  const load = async () => ({
    success: true,
    data: {
      view: 'groups',
      model_dimension: 'requested',
      start_timestamp: 1799998200,
      end_timestamp: 1800000000,
      page: 1,
      page_size: 30,
      total: 1,
      summary: row,
      items: [row],
      coverage: { complete: true },
      reliable: true,
    },
  });
  render(
    <>
      <ImpactExplorer
        tab='overview'
        params={new URLSearchParams()}
        range='24h'
        Button='button'
        load={load}
      />
      <OverviewView makeParams={(extra) => new URLSearchParams(extra)} />
    </>,
  );
  await screen.findByText('2.50s / 3.00s');
  await screen.findByRole('row', { name: /企业组/ });
  expect(screen.queryAllByText(/TTFT|140ms|180ms|First-token/)).toHaveLength(0);
  expect(screen.getByText('200')).toBeTruthy();
  expect(screen.getAllByText('12.35K').length).toBeGreaterThan(0);
  expect(screen.getByText('$0.1250')).toBeTruthy();
});

it.each(['return', 'tab', 'card-abnormal', 'card-normal'])(
  'Classic 昨天下钻通过 %s 退出，保留窗口并恢复原渠道范围',
  async (exit) => {
    const health = {
      current_start_timestamp: 1799998200,
      current_end_timestamp: 1800000000,
      baseline_start_timestamp: 1799911800,
      baseline_end_timestamp: 1799998200,
    };
    const expectedLevel = exit === 'card-normal' ? 'normal' : 'abnormal';
    const card = exit.startsWith('card');
    let overview;
    let yesterday;
    let summaryReads = 0;
    API.get.mockImplementation(async (url, config) => {
      if (url.endsWith('/health')) {
        return envelope({
          health_window: health,
          level_counts: { normal: 0, abnormal: 1 },
          items: [
            { channel_id: 7, channel_name: '渠道甲', health_level: 'abnormal' },
          ],
        });
      }
      if (url.endsWith('/summary')) {
        yesterday = new URLSearchParams(config.params);
        summaryReads++;
      }
      const params = new URL(url, 'http://localhost').searchParams;
      if (params.get('view') === 'overview') {
        overview = params;
        const row = {
          key: 'a'.repeat(64),
          model_hash: 'a'.repeat(64),
          model_name: 'alpha',
          calls: 200,
          attention: 1,
          streaming: false,
        };
        return envelope({
          view: 'overview',
          axis: 'models',
          model_dimension: 'requested',
          health_window: health,
          start_timestamp: Number(params.get('start_timestamp')),
          end_timestamp: Number(params.get('end_timestamp')),
          page: 1,
          page_size: 30,
          total: expectedLevel === 'normal' ? 0 : 1,
          items: expectedLevel === 'normal' ? [] : [row],
          summary: expectedLevel === 'normal' ? { attention: 0 } : row,
        });
      }
      return envelope({
        items: [],
        points: [],
        groups: [],
        channels: [],
        meta: {},
      });
    });
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    render(<ChannelObservability />);
    fireEvent.click(await screen.findByText('昨天'));
    fireEvent.click(
      card
        ? await screen.findByRole('button', {
            name: expectedLevel === 'normal' ? /正常/ : /异常/,
          })
        : await screen.findByText('查看模型'),
    );
    await waitFor(() =>
      expect(overview?.get('health_end_timestamp')).toBe('1800000000'),
    );
    expect(overview.get('health_start_timestamp')).toBe('1799998200');
    expect(overview.get('baseline_start_timestamp')).toBe('1799911800');
    expect(overview.get('channel_ids')).toBe(card ? null : '7');
    expect(overview.get('health_level')).toBe(expectedLevel);
    const scope = new URLSearchParams(overview.get('health_scope'));
    expect(scope.get('data_origin')).toBe('live');
    expect(scope.has('channel_ids')).toBe(false);
    expect(scope.has('start_timestamp')).toBe(false);
    expect(overview.get('start_timestamp')).toBe(
      yesterday.get('start_timestamp'),
    );
    expect(overview.get('end_timestamp')).toBe(yesterday.get('end_timestamp'));
    if (expectedLevel === 'normal') {
      expect(await screen.findByText('No matching records')).toBeTruthy();
    } else {
      expect(
        await screen.findByRole('button', {
          name: 'alpha · Needs attention 1',
        }),
      ).toBeTruthy();
    }
    fireEvent.click(
      exit === 'return'
        ? screen.getByRole('button', { name: 'Back to source view' })
        : screen.getByRole('tab', { name: 'Health overview' }),
    );
    const beforeRefresh = summaryReads;
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(summaryReads).toBeGreaterThan(beforeRefresh));
    expect(yesterday.has('channel_ids')).toBe(false);
  },
);

it.each([
  [undefined, undefined, undefined, '—', '—', '—'],
  [null, null, null, '—', '—', '—'],
  [0, 0, 0, '0', '0.00%', '0'],
  [60000, 0.6, 1200, '60K', '60.00%', '1.2K'],
  [60, 0.6, 0, '60', '60.00%', '0'],
])(
  'Classic 健康卡读取 %s 按配对展示蓝徽标，写入独立判断缺报',
  async (read, ratio, write, display, percent, expectedWrite) => {
    const pairedInput = read === 60 ? 100 : 100000;

    API.get.mockImplementation(async (url) =>
      envelope(
        url.endsWith('/summary')
          ? {
              summary: {
                channel_attempt_count: 2,
                total_tokens: read === 60 ? 1000 : 1000000,
                input_tokens_total: read === 60 ? 1000 : 100000,
                cache_paired_input_tokens: ratio == null ? null : pairedInput,
                cache_read_tokens: 999999,
                cache_write_tokens: 999999,
                cache_token_hit_rate: 0.99,
                cache_paired_read_tokens: read,
                cache_read_ratio: ratio,
                cache_reported_write_tokens: write,
              },
            }
          : { points: [], items: [] },
      ),
    );
    render(
      <OverviewView
        makeParams={() => new URLSearchParams()}
        queryKey='cache'
        refreshKey={0}
      />,
    );
    const badge = await screen.findByLabelText(`Cache read ratio ${percent}`);
    expect(badge.classList.contains('ci-cache-badge')).toBe(true);
    expect(badge.parentElement.textContent).toContain(display);
    expect(badge.parentElement.textContent).not.toContain('1M');
    if (read != null)
      expect(badge.parentElement.querySelector('[title]').title).toBe(
        `${read.toLocaleString()} Token`,
      );
    const composition = within(
      screen.getByRole('region', { name: 'Token 构成' }),
    );
    const cacheRead = within(
      composition.getByRole('group', { name: 'Cache reads' }),
    );
    const cacheWrite = within(
      composition.getByRole('group', { name: 'Cache writes' }),
    );
    expect(
      cacheRead.getByLabelText(
        read == null ? '— Token' : `${read.toLocaleString()} Token`,
      ).textContent,
    ).toBe(display);
    expect(
      cacheWrite.getByLabelText(
        write == null ? '— Token' : `${write.toLocaleString()} Token`,
      ).textContent,
    ).toBe(expectedWrite);
    if (read == null) {
      expect(cacheRead.queryByRole('progressbar')).toBeNull();
    } else {
      expect(
        cacheRead.getByRole('progressbar').getAttribute('aria-valuenow'),
      ).toBe(read === 0 ? '0' : '6');
      expect(
        cacheRead.getByLabelText(`${read.toLocaleString()} Token`).parentElement
          .textContent,
      ).toContain(read === 0 ? '0.0%' : '6.0%');
    }
    if (write == null) {
      expect(cacheWrite.queryByRole('progressbar')).toBeNull();
    } else {
      expect(
        cacheWrite.getByRole('progressbar').getAttribute('aria-valuenow'),
      ).toBe(String((write / (read === 60 ? 1000 : 1000000)) * 100));
    }
    expect(
      composition.getByText('Bars show a share of all recorded tokens.'),
    ).toBeTruthy();
    expect(
      screen
        .getAllByText('Cache writes', { exact: false, selector: 'span' })
        .some((node) => node.textContent === `Cache writes ${expectedWrite}`),
    ).toBe(true);
  },
);

it('Classic 真实入口的非流式选择在速度页隐藏，退出后恢复', async () => {
  const requests = [];
  let summaryParams = new URLSearchParams();
  API.get.mockImplementation(async (url, config) => {
    if (url.endsWith('/summary'))
      summaryParams = new URLSearchParams(config.params);
    const params = new URL(url, 'http://localhost').searchParams;
    if (url.includes('/impact?')) requests.push(params);
    return envelope(
      url.endsWith('/config')
        ? { revision: 1 }
        : {
            groups: [],
            channels: [],
            items: [],
            points: [],
            total: 0,
            meta: {},
            config: {},
            level_counts: {},
            health_window: {},
          },
    );
  });
  render(<ChannelObservability />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '高级筛选' }));
  await chooseSemiOption(
    user,
    screen.getByText('全部响应方式').closest('[role="combobox"]'),
    '非流式',
  );
  await waitFor(() => expect(summaryParams.get('stream')).toBe('false'));
  await user.click(screen.getByRole('tab', { name: '速度监控' }));
  expect(screen.queryByText('非流式')).toBeNull();
  expect(
    await screen.findByText(/Only streaming requests are included/),
  ).toBeTruthy();
  await user.click(screen.getByRole('tab', { name: 'Health overview' }));
  await waitFor(() => expect(summaryParams.get('stream')).toBe('false'));
  expect(await screen.findByText('非流式')).toBeTruthy();
  expect(
    requests
      .filter((p) => p.has('monitor'))
      .every((p) => p.get('stream') === 'true'),
  ).toBe(true);
});

it('流式窗口仅有一条首字计时时显示实际零值，缺失的速度单独提示', async () => {
  const row = {
    key: 'id:7',
    group_key: 'id:7',
    group_name: '企业组',
    channels: 1,
    models: 1,
    calls: 100,
    first: 1,
    stream_successes: 100,
    ttft: 0,
    ttft_sample_sufficient: false,
    generated: 0,
    generation_candidates: 80,
    speed: null,
    speed_sample_sufficient: false,
  };
  const load = async () => ({
    success: true,
    data: {
      view: 'groups',
      start_timestamp: 1799999100,
      end_timestamp: 1800000000,
      page: 1,
      page_size: 30,
      total: 1,
      model_dimension: 'requested',
      minimum: 30,
      reliable: true,
      config: {
        alert_minimum_samples: 5,
        ttft_deep_green_seconds: 1,
        ttft_green_yellow_seconds: 2,
        ttft_yellow_red_seconds: 5,
      },
      summary: row,
      items: [row],
    },
  });
  render(
    <ImpactExplorer
      tab='speed'
      params={new URLSearchParams()}
      range='24h'
      Button='button'
      load={load}
    />,
  );
  const group = within(await screen.findByRole('row', { name: /企业组/ }));
  const first = group.getByRole('cell', { name: /^0\.00 / });
  expect(first.textContent).toContain('1 / 100');
  expect(first.textContent).toContain('1.00%');
  expect(first.textContent).toContain('Reference only');
  const speed = group.getByRole('cell', {
    name: /No paired generation timing/,
  });
  expect(speed.textContent).toContain('—');
  expect(speed.textContent).toContain('0 / 80');
  expect(speed.textContent).toContain('0.00%');
});

it('渠道速度已有读数但不满足判色条件时只标为参考', async () => {
  const config = {
    revision: 1,
    model_dimension: 'requested',
    output_speed_green_deep: 50,
  };
  const item = {
    group: 'vip',
    group_name: '企业组',
    channel_id: 7,
    channel_name: '甲渠道',
    stream: true,
    model_name: 'model-a',
    avg_ttft_ms: null,
    ttft_sample_count: 0,
    ttft_sample_sufficient: false,
    stream_tps: 24,
    generation_sample_count: 2,
    generation_candidate_count: 30,
    speed_sample_sufficient: false,
  };
  API.get.mockImplementation(async (url) => {
    if (url.endsWith('/config')) return envelope(config);
    if (url.endsWith('/options'))
      return envelope({ groups: [], channels: [], models: [] });
    return envelope({ reliable: true, config, items: [item], total: 1 });
  });
  render(<SpeedMonitorView />);
  expect(await screen.findByText('24.0 token/s')).toBeTruthy();
  expect(screen.getByText(/Reference only/)).toBeTruthy();
  expect(screen.getByText(/No first-token timing/)).toBeTruthy();
});

function paramsFor(times, group = 'g1') {
  return (extra = {}, options = {}) => {
    const params = new URLSearchParams();
    if (!options.omitWindow && times) {
      params.set('start_timestamp', String(times[0]));
      params.set('end_timestamp', String(times[1]));
    }
    params.set('granularity', 'auto');
    params.set('traffic_source', 'relay');
    params.set('data_origin', 'live,legacy');
    if (group) params.set('groups', group);
    Object.entries(extra).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        params.set(key, String(value));
      }
    });
    return params;
  };
}

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function installApi() {
  const requests = [];
  API.get.mockImplementation((url, config) => {
    const params = new URLSearchParams(config?.params);
    const request = {
      url: String(url),
      params,
      signal: config?.signal,
      deferred: makeDeferred(),
      settled: false,
    };
    requests.push(request);
    config?.signal?.addEventListener?.('abort', () => {
      if (request.settled) return;
      request.settled = true;
      const error = new Error('canceled');
      error.name = 'CanceledError';
      request.deferred.reject(error);
    });
    return request.deferred.promise;
  });
  return requests;
}

function respond(request, data) {
  request.settled = true;
  request.deferred.resolve(envelope(data));
}

function fail(request, error = new Error('network failed')) {
  request.settled = true;
  request.deferred.reject(error);
}

async function waitForRequest(requests, predicate) {
  await waitFor(() => {
    expect(
      requests.find((item) => !item.settled && predicate(item)),
    ).toBeTruthy();
  });
  return requests.find((item) => !item.settled && predicate(item));
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function chooseSemiOption(user, trigger, label) {
  await user.click(trigger.querySelector('.semi-select-selection') || trigger);
  const candidates = await screen.findAllByText(label);
  const option =
    candidates.find((node) => node.closest('.semi-select-option')) ||
    candidates[candidates.length - 1];
  await user.click(option);
  document
    .querySelectorAll('[class*="animation-hide"]')
    .forEach((node) => fireEvent.animationEnd(node));
}

const isErrorsList = (request) =>
  request.url.endsWith('/errors') &&
  request.params.get('view') === 'errors' &&
  !request.params.get('channel_ids') &&
  !request.params.get('fingerprint');

const isMatrix = (request) =>
  request.url.endsWith('/errors') && request.params.get('view') === 'matrix';

const isIssuesChannels = (request) =>
  request.url.endsWith('/issues') &&
  request.params.get('view') === 'channels' &&
  !request.params.get('channel_ids');

const isTypes = (request) =>
  request.url.endsWith('/issues') && request.params.get('view') === 'types';

const isModelPerformance = (request) =>
  request.url.endsWith('/model-performance');

const errorItem = (fingerprint, summary) => ({
  fingerprint,
  issue_type: 'rate_limit',
  error_code: fingerprint,
  error_stage: 'upstream_response',
  failure_owner: 'channel',
  outcome: 'http_error',
  upstream_status_present: true,
  upstream_status_code: 429,
  error_summary: summary,
  count: 2,
  first_seen_at: 1000,
  last_seen_at: 2000,
  failure_denominator: 20,
  error_denominator: 4,
  attempt_denominator: 120,
  failure_share: null,
  error_share: 0.5,
  channel_incidence_rate: null,
  low_sample: false,
});

function errorsPayload(label, start, end, page = 1, total = 1) {
  return {
    items: [errorItem(`${label}-fp`, label)],
    total,
    page,
    page_size: 12,
    meta: {},
    coverage,
    start_timestamp: start,
    end_timestamp: end,
  };
}

function matrixPayload(label, channelId, channelName, start, end) {
  return {
    items: [
      {
        fingerprint: `${label}-fp`,
        channel_id: channelId,
        channel_name: channelName,
        count: 2,
        error_denominator: 4,
        error_code: `${label}-code`,
        error_summary: label,
        issue_type: 'rate_limit',
      },
    ],
    total: 1,
    page: 1,
    page_size: 24,
    meta: {},
    matrix_axis: { kind: 'fingerprint_channel', offset: 0, total: 1 },
    coverage,
    start_timestamp: start,
    end_timestamp: end,
  };
}

function issuesPayload(label, start, end, page = 1, total = 1) {
  return {
    items: [
      {
        channel_id: 7,
        channel_name: label,
        count: 2,
        attempt_denominator: 100,
        channel_incidence_rate: 0.02,
        low_sample: false,
        issue_type: 'timeout',
        last_seen_at: end,
      },
    ],
    total,
    page,
    page_size: 30,
    meta: {},
    coverage,
    start_timestamp: start,
    end_timestamp: end,
  };
}

function typesPayload(label, start, end) {
  return {
    items: [{ issue_type: 'timeout', count: 2, label }],
    total: 1,
    page: 1,
    page_size: 100,
    meta: {},
    start_timestamp: start,
    end_timestamp: end,
  };
}

function modelChannel(channelId, name, stream = true) {
  return {
    channel_id: channelId,
    channel_name: name,
    stream,
    stream_tps: 10,
    nonstream_tps: 5,
    health_level: 'normal',
    health_reasons: [],
    attempt_success_rate: 0.9,
    avg_ttft_ms: 300,
    output_tokens: 1000,
    speed_rank_eligible: true,
    generation_sample_count: 4,
    generation_candidate_count: 5,
    generation_coverage: 0.8,
  };
}

function modelItem(group, channels, channelTotal = 3) {
  return {
    model_hash: 'm1',
    model: 'model-m',
    model_name: '模型 M',
    group,
    group_name: `${group} 组`,
    channel_total: channelTotal,
    channels,
  };
}

function modelItemsPayload(items, start, end) {
  return {
    items,
    total: items.length,
    page: 1,
    page_size: 12,
    meta: {},
    start_timestamp: start,
    end_timestamp: end,
  };
}

function modelsPayload(channels, channelTotal, start, end, group = 'g1') {
  return {
    items: [
      {
        model_hash: 'm1',
        model: 'model-m',
        model_name: '模型 M',
        group,
        group_name: `${group} 组`,
        channel_total: channelTotal,
        channels,
      },
    ],
    total: 1,
    page: 1,
    page_size: 12,
    meta: {},
    start_timestamp: start,
    end_timestamp: end,
  };
}

beforeEach(() => {
  API.get.mockReset();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    clear: () => storage.clear(),
  });
});
afterAll(() => vi.unstubAllGlobals());

const errorsProps = (makeParams, queryKey, range, refreshKey = 0) => ({
  makeParams,
  queryKey,
  refreshKey,
  range,
  groupName: '测试分组',
  onDrillChannel: () => {},
});

describe('Classic 窗口代次与依赖请求', () => {
  it('错误统计默认 24 小时：主请求先返回边界，矩阵与渠道卡再复用同一窗口', async () => {
    const requests = installApi();
    const view = render(
      <ErrorsView {...errorsProps(paramsFor(null), 'key-a', '24h')} />,
    );

    const main = await waitForRequest(requests, isErrorsList);
    expect(main.params.get('start_timestamp')).toBeNull();
    expect(main.params.get('end_timestamp')).toBeNull();
    await flush();
    expect(requests.some(isMatrix)).toBe(false);

    respond(main, errorsPayload('错误A', 1000, 2000));
    const matrix = await waitForRequest(requests, isMatrix);
    expect(matrix.params.get('start_timestamp')).toBe('1000');
    expect(matrix.params.get('end_timestamp')).toBe('2000');

    respond(matrix, matrixPayload('错误A', 7, '矩阵渠道A', 1000, 2000));
    const card = await waitForRequest(
      requests,
      (request) => request.params.get('channel_ids') === '7',
    );
    expect(card.params.get('start_timestamp')).toBe('1000');
    expect(card.params.get('end_timestamp')).toBe('2000');
    respond(card, errorsPayload('错误A', 1000, 2000));

    view.rerender(
      <ErrorsView {...errorsProps(paramsFor(null), 'key-a', '24h', 1)} />,
    );
    const refreshed = await waitForRequest(requests, isErrorsList);
    expect(refreshed.params.get('start_timestamp')).toBeNull();
    await flush();
    expect(
      requests.some(
        (request) =>
          isMatrix(request) && request.params.get('start_timestamp') === '3000',
      ),
    ).toBe(false);

    respond(refreshed, errorsPayload('错误B', 3000, 4000));
    const refreshedMatrix = await waitForRequest(
      requests,
      (request) =>
        isMatrix(request) && request.params.get('start_timestamp') === '3000',
    );
    expect(refreshedMatrix.params.get('end_timestamp')).toBe('4000');
  });

  it('错误统计主请求失败：不发明细依赖，重试只重发主请求，边界到达后再加载', async () => {
    const requests = installApi();
    render(<ErrorsView {...errorsProps(paramsFor(null), 'key-r', '24h')} />);

    const main = await waitForRequest(requests, isErrorsList);
    fail(main);
    expect(await screen.findByText('重试')).toBeTruthy();
    expect(requests.some(isMatrix)).toBe(false);

    fireEvent.click(screen.getByText('重试'));
    const retried = await waitForRequest(requests, isErrorsList);
    await flush();
    expect(requests.some(isMatrix)).toBe(false);

    respond(retried, errorsPayload('错误R', 1000, 2000));
    const matrix = await waitForRequest(requests, isMatrix);
    expect(matrix.params.get('start_timestamp')).toBe('1000');
  });

  it('错误统计切到显式 B：A 的矩阵渠道 ID 不参与 B 请求，B 矩阵返回后才用 B 渠道', async () => {
    const requests = installApi();
    const view = render(
      <ErrorsView {...errorsProps(paramsFor(null, 'gA'), 'key-a', '24h')} />,
    );

    const mainA = await waitForRequest(requests, isErrorsList);
    respond(mainA, errorsPayload('错误A', 1000, 2000));
    const matrixA = await waitForRequest(requests, isMatrix);
    respond(matrixA, matrixPayload('错误A', 7, 'A矩阵渠道', 1000, 2000));
    respond(
      await waitForRequest(
        requests,
        (request) => request.params.get('channel_ids') === '7',
      ),
      errorsPayload('错误A', 1000, 2000),
    );
    expect((await screen.findAllByText('A矩阵渠道')).length).toBeGreaterThan(0);

    view.rerender(
      <ErrorsView
        {...errorsProps(paramsFor([5000, 6000], 'gB'), 'key-b', 'custom')}
      />,
    );
    const mainB = await waitForRequest(requests, isErrorsList);
    expect(mainB.params.get('start_timestamp')).toBe('5000');
    expect(mainB.params.get('end_timestamp')).toBe('6000');
    await flush();
    expect(
      requests.some(
        (request) =>
          request.params.get('channel_ids') === '7' &&
          request.params.get('start_timestamp') === '5000',
      ),
    ).toBe(false);
    expect(screen.queryByText('A矩阵渠道')).toBeNull();

    respond(mainB, errorsPayload('错误B', 5000, 6000));
    const matrixB = await waitForRequest(requests, isMatrix);
    expect(matrixB.params.get('start_timestamp')).toBe('5000');
    await flush();
    expect(
      requests.some(
        (request) =>
          request.params.get('channel_ids') === '7' &&
          request.params.get('start_timestamp') === '5000',
      ),
    ).toBe(false);

    respond(matrixB, matrixPayload('错误B', 9, 'B矩阵渠道', 5000, 6000));
    const cardB = await waitForRequest(
      requests,
      (request) => request.params.get('channel_ids') === '9',
    );
    expect(cardB.params.get('start_timestamp')).toBe('5000');
    expect(cardB.params.get('end_timestamp')).toBe('6000');
    expect(
      requests.some(
        (request) =>
          request.params.get('channel_ids') === '7' &&
          request.params.get('start_timestamp') === '5000',
      ),
    ).toBe(false);
  });

  it('错误统计取得 W1 后，搜索、第 2 页回第 1 页与重试仍复用 W1', async () => {
    const requests = installApi();
    render(<ErrorsView {...errorsProps(paramsFor(null), 'key-w', '24h')} />);

    const main = await waitForRequest(requests, isErrorsList);
    expect(main.params.get('start_timestamp')).toBeNull();
    respond(main, errorsPayload('错误A', 1000, 2000, 1, 60));
    const replay = await waitForRequest(
      requests,
      (request) =>
        isErrorsList(request) &&
        request.params.get('start_timestamp') === '1000',
    );
    respond(replay, errorsPayload('错误A', 1000, 2000, 1, 60));
    respond(
      await waitForRequest(requests, isMatrix),
      matrixPayload('错误A', 7, '矩阵渠道A', 1000, 2000),
    );
    respond(
      await waitForRequest(
        requests,
        (request) => request.params.get('channel_ids') === '7',
      ),
      errorsPayload('错误A', 1000, 2000),
    );

    const nextMark = requests.length;
    const next = document.querySelector('.semi-page-next');
    expect(next).toBeTruthy();
    fireEvent.click(next);
    const pageTwo = await waitForRequest(
      requests,
      (request) =>
        isErrorsList(request) &&
        request.params.get('page') === '2' &&
        requests.indexOf(request) >= nextMark,
    );
    expect(pageTwo.params.get('start_timestamp')).toBe('1000');
    expect(pageTwo.params.get('end_timestamp')).toBe('2000');
    respond(pageTwo, errorsPayload('错误B', 1000, 2000, 2, 60));
    await waitFor(() => {
      expect(
        document.querySelector('.semi-page-item-active')?.textContent,
      ).toBe('2');
    });

    const prevMark = requests.length;
    const prev = document.querySelector('.semi-page-prev');
    expect(prev).toBeTruthy();
    fireEvent.click(prev);
    const backFirst = await waitForRequest(
      requests,
      (request) =>
        isErrorsList(request) &&
        request.params.get('page') === '1' &&
        requests.indexOf(request) >= prevMark,
    );
    expect(backFirst.params.get('start_timestamp')).toBe('1000');
    expect(backFirst.params.get('end_timestamp')).toBe('2000');
    respond(backFirst, errorsPayload('错误A', 1000, 2000, 1, 60));

    fireEvent.change(screen.getByPlaceholderText('搜索脱敏摘要或错误码'), {
      target: { value: 'abc' },
    });
    const searchMark = requests.length;
    const searched = await waitForRequest(
      requests,
      (request) =>
        isErrorsList(request) &&
        request.params.get('q') === 'abc' &&
        requests.indexOf(request) >= searchMark,
    );
    expect(searched.params.get('page')).toBe('1');
    expect(searched.params.get('start_timestamp')).toBe('1000');
    expect(searched.params.get('end_timestamp')).toBe('2000');

    fail(searched);
    expect(await screen.findByText('重试')).toBeTruthy();
    const retryMark = requests.length;
    fireEvent.click(screen.getByText('重试'));
    const retried = await waitForRequest(
      requests,
      (request) =>
        isErrorsList(request) &&
        request.params.get('q') === 'abc' &&
        requests.indexOf(request) >= retryMark,
    );
    expect(retried.params.get('start_timestamp')).toBe('1000');
    expect(retried.params.get('end_timestamp')).toBe('2000');
    respond(retried, errorsPayload('错误C', 1000, 2000, 1, 60));
    expect((await screen.findAllByText('错误C')).length).toBeGreaterThan(0);
  });

  it('失败分析默认 24 小时：主请求确定边界后才发问题类型，刷新与重试遵循同一关系', async () => {
    const requests = installApi();
    const view = render(
      <IssuesView {...errorsProps(paramsFor(null), 'key-a', '24h')} />,
    );

    const main = await waitForRequest(requests, isIssuesChannels);
    expect(main.params.get('start_timestamp')).toBeNull();
    await flush();
    expect(requests.some(isTypes)).toBe(false);

    respond(main, issuesPayload('渠道A', 1000, 2000));
    const types = await waitForRequest(requests, isTypes);
    expect(types.params.get('start_timestamp')).toBe('1000');
    expect(types.params.get('end_timestamp')).toBe('2000');
    respond(types, typesPayload('渠道A', 1000, 2000));
    expect((await screen.findAllByText('渠道A')).length).toBeGreaterThan(0);

    // 拿到 W1 后，第 1 页的后续主请求同样复用 W1。
    const replayA = await waitForRequest(
      requests,
      (request) =>
        isIssuesChannels(request) &&
        request.params.get('start_timestamp') === '1000',
    );
    respond(replayA, issuesPayload('渠道A', 1000, 2000));

    view.rerender(
      <IssuesView {...errorsProps(paramsFor(null), 'key-a', '24h', 1)} />,
    );
    const refreshed = await waitForRequest(requests, isIssuesChannels);
    expect(refreshed.params.get('start_timestamp')).toBeNull();
    respond(refreshed, issuesPayload('渠道B', 3000, 4000));
    const refreshedTypes = await waitForRequest(requests, isTypes);
    expect(refreshedTypes.params.get('start_timestamp')).toBe('3000');
    const replayB = await waitForRequest(
      requests,
      (request) =>
        isIssuesChannels(request) &&
        request.params.get('start_timestamp') === '3000',
    );
    respond(replayB, issuesPayload('渠道B', 3000, 4000));

    view.rerender(
      <IssuesView {...errorsProps(paramsFor(null), 'key-a', '24h', 2)} />,
    );
    const failing = await waitForRequest(requests, isIssuesChannels);
    fail(failing);
    expect(await screen.findByText('重试')).toBeTruthy();
    fireEvent.click(screen.getByText('重试'));
    const retried = await waitForRequest(requests, isIssuesChannels);
    await flush();
    expect(
      requests.some(
        (request) =>
          isTypes(request) && request.params.get('start_timestamp') === '4000',
      ),
    ).toBe(false);
    respond(retried, issuesPayload('渠道C', 5000, 6000));
    const retriedTypes = await waitForRequest(requests, isTypes);
    expect(retriedTypes.params.get('start_timestamp')).toBe('5000');
  });

  it('模型视图：A 迟到渠道不写入 B，旧卡禁止详情与加载更多，B 连续分页累计', async () => {
    const requests = installApi();
    const view = render(
      <ModelsView
        makeParams={paramsFor(null, 'gA')}
        queryKey='key-a'
        refreshKey={0}
        range='24h'
        groupName='分组A'
        onDrillChannel={() => {}}
      />,
    );

    const mainA = await waitForRequest(requests, isModelPerformance);
    expect(mainA.params.get('start_timestamp')).toBeNull();
    respond(
      mainA,
      modelsPayload([modelChannel(1, 'A渠道1')], 3, 1000, 2000, 'gA'),
    );
    expect(await screen.findByText('A渠道1')).toBeTruthy();
    const replayA = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('channel_page') === '1' &&
        request.params.get('start_timestamp') === '1000',
    );
    respond(
      replayA,
      modelsPayload([modelChannel(1, 'A渠道1')], 3, 1000, 2000, 'gA'),
    );

    fireEvent.click(screen.getByText('加载更多渠道'));
    const page2A = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('channel_page') === '2',
    );

    view.rerender(
      <ModelsView
        makeParams={paramsFor([5000, 6000], 'gB')}
        queryKey='key-b'
        refreshKey={0}
        range='custom'
        groupName='分组B'
        onDrillChannel={() => {}}
      />,
    );
    const mainB = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('channel_page') === '1' &&
        request.params.get('start_timestamp') === '5000',
    );
    expect(mainB.params.get('start_timestamp')).toBe('5000');

    const detailButton = screen.getByText('详情').closest('button');
    expect(detailButton.disabled).toBe(true);
    const moreButton = screen.getByText('加载更多渠道').closest('button');
    expect(moreButton.disabled).toBe(true);
    fireEvent.click(moreButton);
    fireEvent.click(detailButton);
    await flush();
    expect(
      requests.some(
        (request) =>
          request.params.get('channel_page') === '2' &&
          request.params.get('start_timestamp') === '5000',
      ),
    ).toBe(false);
    expect(
      requests.some((request) => request.url.endsWith('/performance-trend')),
    ).toBe(false);

    respond(
      mainB,
      modelsPayload([modelChannel(3, 'B渠道3')], 3, 5000, 6000, 'gB'),
    );
    expect(await screen.findByText('B渠道3')).toBeTruthy();

    respond(
      page2A,
      modelsPayload([modelChannel(99, 'A迟到渠道')], 3, 1000, 2000, 'gA'),
    );
    await flush();
    expect(screen.queryByText('A迟到渠道')).toBeNull();

    fireEvent.click(screen.getByText('加载更多渠道'));
    const page2B = await waitForRequest(
      requests,
      (request) =>
        request.params.get('channel_page') === '2' &&
        request.params.get('start_timestamp') === '5000',
    );
    expect(page2B.params.get('groups')).toBe('gB');
    expect(page2B.params.get('sort_by')).toBe('health_level');
    expect(page2B.params.get('model_dimension')).toBe('requested');
    expect(page2B.params.get('requested_model_hashes')).toBe('m1');
    respond(
      page2B,
      modelsPayload([modelChannel(4, 'B渠道4')], 3, 5000, 6000, 'gB'),
    );
    expect(await screen.findByText('B渠道4')).toBeTruthy();

    fireEvent.click(screen.getByText('加载更多渠道'));
    const page3B = await waitForRequest(
      requests,
      (request) =>
        request.params.get('channel_page') === '3' &&
        request.params.get('start_timestamp') === '5000',
    );
    respond(
      page3B,
      modelsPayload([modelChannel(5, 'B渠道5')], 3, 5000, 6000, 'gB'),
    );
    expect(await screen.findByText('B渠道5')).toBeTruthy();
    expect(screen.getByText('B渠道4')).toBeTruthy();
    expect(screen.getByText('B渠道3')).toBeTruthy();
    expect(screen.queryByText('A迟到渠道')).toBeNull();
  });

  it('模型视图同屏同 hash 跨组：加载更多、分页累计与详情只作用于被点击分组', async () => {
    const requests = installApi();
    render(
      <ModelsView
        makeParams={paramsFor(null, '')}
        queryKey='key-g'
        refreshKey={0}
        range='24h'
        groupName='全部分组'
        onDrillChannel={() => {}}
      />,
    );

    const main = await waitForRequest(requests, isModelPerformance);
    expect(main.params.get('groups')).toBeNull();
    expect(main.params.get('start_timestamp')).toBeNull();
    const initial = modelItemsPayload(
      [
        modelItem('g1', [modelChannel(1, 'g1渠道1')]),
        modelItem('g2', [modelChannel(2, 'g2渠道2')]),
      ],
      1000,
      2000,
    );
    respond(main, initial);
    const replay = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('channel_page') === '1' &&
        request.params.get('start_timestamp') === '1000',
    );
    respond(replay, initial);

    const cards = await screen.findAllByLabelText('模型 M 渠道表现');
    expect(cards).toHaveLength(2);
    const [cardG1, cardG2] = cards;

    fireEvent.click(within(cardG1).getByText('加载更多渠道'));
    const g1Page2 = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('channel_page') === '2' &&
        request.params.get('groups') === 'g1',
    );
    expect(g1Page2.params.get('requested_model_hashes')).toBe('m1');
    expect(g1Page2.params.get('start_timestamp')).toBe('1000');

    fireEvent.click(within(cardG2).getByText('加载更多渠道'));
    const g2Page2 = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('channel_page') === '2' &&
        request.params.get('groups') === 'g2',
    );
    expect(g2Page2.params.get('requested_model_hashes')).toBe('m1');
    expect(g2Page2.params.get('model_dimension')).toBe('requested');
    expect(g2Page2.params.get('sort_by')).toBe('health_level');
    expect(g2Page2.params.get('health_level')).toBeNull();
    expect(g2Page2.params.get('start_timestamp')).toBe('1000');
    expect(g2Page2.params.get('end_timestamp')).toBe('2000');

    // 后端可能按任意分组顺序返回同一 hash；只允许匹配被点击的 g2。
    respond(
      g2Page2,
      modelItemsPayload(
        [
          modelItem('g1', [modelChannel(99, 'g1迟到渠道')]),
          modelItem('g2', [modelChannel(4, 'g2渠道4')]),
        ],
        1000,
        2000,
      ),
    );
    expect(await within(cardG2).findByText('g2渠道4')).toBeTruthy();
    expect(within(cardG2).queryByText('g1迟到渠道')).toBeNull();
    expect(within(cardG1).queryByText('g2渠道4')).toBeNull();
    expect(within(cardG1).queryByText('g1迟到渠道')).toBeNull();

    respond(
      g1Page2,
      modelItemsPayload(
        [
          modelItem('g2', [modelChannel(98, 'g2迟到渠道')]),
          modelItem('g1', [modelChannel(5, 'g1渠道5')]),
        ],
        1000,
        2000,
      ),
    );
    expect(await within(cardG1).findByText('g1渠道5')).toBeTruthy();
    expect(within(cardG1).queryByText('g2迟到渠道')).toBeNull();
    expect(within(cardG2).queryByText('g1渠道5')).toBeNull();

    fireEvent.click(within(cardG2).getByText('加载更多渠道'));
    const g2Page3 = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('channel_page') === '3' &&
        request.params.get('groups') === 'g2',
    );
    respond(
      g2Page3,
      modelItemsPayload(
        [modelItem('g2', [modelChannel(6, 'g2渠道6')])],
        1000,
        2000,
      ),
    );
    expect(await within(cardG2).findByText('g2渠道6')).toBeTruthy();
    expect(within(cardG2).getByText('g2渠道4')).toBeTruthy();
    expect(within(cardG2).getByText('g2渠道2')).toBeTruthy();
    expect(within(cardG1).queryByText('g2渠道6')).toBeNull();

    fireEvent.click(within(cardG2).getAllByText('详情')[0]);
    const detail = await waitForRequest(requests, (request) =>
      request.url.endsWith('/performance-trend'),
    );
    expect(detail.params.get('groups')).toBe('g2');
    expect(detail.params.get('channel_ids')).toBe('2');
    expect(detail.params.get('start_timestamp')).toBe('1000');
    respond(detail, { points: [], start_timestamp: 1000, end_timestamp: 2000 });
    expect(await screen.findByText('收起详情')).toBeTruthy();
  });

  it('模型视图加载更多收到不匹配实体后结束在途状态，并可重试原页', async () => {
    const requests = installApi();
    render(
      <ModelsView
        makeParams={paramsFor(null, '')}
        queryKey='key-u'
        refreshKey={0}
        range='24h'
        groupName='全部分组'
        onDrillChannel={() => {}}
      />,
    );

    const main = await waitForRequest(requests, isModelPerformance);
    const initial = modelItemsPayload(
      [
        modelItem('g1', [modelChannel(1, 'g1渠道1')]),
        modelItem('g2', [modelChannel(2, 'g2渠道2')]),
      ],
      1000,
      2000,
    );
    respond(main, initial);
    respond(
      await waitForRequest(
        requests,
        (request) =>
          isModelPerformance(request) &&
          request.params.get('channel_page') === '1' &&
          request.params.get('start_timestamp') === '1000',
      ),
      initial,
    );
    const cards = await screen.findAllByLabelText('模型 M 渠道表现');
    const [, cardG2] = cards;

    fireEvent.click(within(cardG2).getByText('加载更多渠道'));
    const g2Page2 = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('channel_page') === '2' &&
        request.params.get('groups') === 'g2',
    );
    respond(
      g2Page2,
      modelItemsPayload(
        [modelItem('g1', [modelChannel(99, 'g1迟到渠道')])],
        1000,
        2000,
      ),
    );

    await waitFor(() => {
      expect(
        within(cardG2).getByText('加载更多渠道').closest('button').disabled,
      ).toBe(false);
    });
    expect(within(cardG2).queryByText('g1迟到渠道')).toBeNull();
    expect(within(cardG2).queryByText('g2渠道4')).toBeNull();

    fireEvent.click(within(cardG2).getByText('加载更多渠道'));
    const retried = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('groups') === 'g2' &&
        request.params.get('channel_page') === '2',
    );
    expect(retried.params.get('requested_model_hashes')).toBe('m1');
    respond(
      retried,
      modelItemsPayload(
        [modelItem('g2', [modelChannel(4, 'g2渠道4')])],
        1000,
        2000,
      ),
    );
    expect(await within(cardG2).findByText('g2渠道4')).toBeTruthy();
    expect(within(cards[0]).queryByText('g2渠道4')).toBeNull();
  });

  it('模型视图上游维度详情提交 upstream 哈希与维度，不使用请求哈希', async () => {
    const user = userEvent.setup();
    const requests = installApi();
    render(
      <ModelsView
        makeParams={paramsFor(null, 'g1')}
        queryKey='key-d'
        refreshKey={0}
        range='24h'
        groupName='分组g1'
        onDrillChannel={() => {}}
      />,
    );

    const main = await waitForRequest(requests, isModelPerformance);
    const requested = modelItemsPayload(
      [modelItem('g1', [modelChannel(1, '请求渠道')])],
      1000,
      2000,
    );
    respond(main, requested);
    respond(
      await waitForRequest(
        requests,
        (request) =>
          isModelPerformance(request) &&
          request.params.get('channel_page') === '1' &&
          request.params.get('start_timestamp') === '1000',
      ),
      requested,
    );
    expect(await screen.findByText('请求渠道')).toBeTruthy();

    const dimensionSelect = screen
      .getByText('模型口径')
      .closest('label')
      .querySelector('[role="combobox"]');
    await chooseSemiOption(user, dimensionSelect, '上游模型');

    const upstreamMain = await waitForRequest(
      requests,
      (request) =>
        isModelPerformance(request) &&
        request.params.get('model_dimension') === 'upstream' &&
        request.params.get('channel_page') === '1',
    );
    expect(upstreamMain.params.get('start_timestamp')).toBe('1000');
    respond(
      upstreamMain,
      modelItemsPayload(
        [
          {
            ...modelItem('g1', [modelChannel(1, '上游渠道')]),
            model_hash: 'u1',
            model: 'model-u',
            model_name: '模型 U',
          },
        ],
        1000,
        2000,
      ),
    );
    const upstreamCard = await screen.findByLabelText('模型 U 渠道表现');

    fireEvent.click(within(upstreamCard).getAllByText('详情')[0]);
    const trend = await waitForRequest(requests, (request) =>
      request.url.endsWith('/performance-trend'),
    );
    expect(trend.params.get('model_dimension')).toBe('upstream');
    expect(trend.params.get('upstream_model_hashes')).toBe('u1');
    expect(trend.params.get('requested_model_hashes')).toBeNull();
    expect(trend.params.get('groups')).toBe('g1');
    expect(trend.params.get('channel_ids')).toBe('1');
    expect(trend.params.get('stream')).toBe('true');
    expect(trend.params.get('start_timestamp')).toBe('1000');
    respond(trend, { points: [], total: 0 });
  });

  it('失败分析问题类型分布不随翻页、排序与主重试清空，W1 保持不变', async () => {
    const user = userEvent.setup();
    const requests = installApi();
    render(<IssuesView {...errorsProps(paramsFor(null), 'key-t', '24h')} />);

    respond(
      await waitForRequest(requests, isIssuesChannels),
      issuesPayload('渠道A', 1000, 2000, 1, 60),
    );
    const types = await waitForRequest(requests, isTypes);
    respond(types, typesPayload('渠道A', 1000, 2000));
    expect(await screen.findByText('问题类型分布')).toBeTruthy();
    const replay = await waitForRequest(
      requests,
      (request) =>
        isIssuesChannels(request) &&
        request.params.get('start_timestamp') === '1000',
    );
    respond(replay, issuesPayload('渠道A', 1000, 2000, 1, 60));
    expect(screen.getByText('问题类型分布')).toBeTruthy();

    const next = document.querySelector('.semi-page-next');
    fireEvent.click(next);
    const pageTwo = await waitForRequest(
      requests,
      (request) =>
        isIssuesChannels(request) && request.params.get('page') === '2',
    );
    expect(pageTwo.params.get('start_timestamp')).toBe('1000');
    respond(pageTwo, issuesPayload('渠道B', 1000, 2000, 2, 60));
    expect(screen.getByText('问题类型分布')).toBeTruthy();

    const sortSelect = screen.getAllByRole('combobox').at(-1);
    await chooseSemiOption(user, sortSelect, '最近发生');
    const sorted = await waitForRequest(
      requests,
      (request) =>
        isIssuesChannels(request) &&
        request.params.get('sort_by') === 'last_seen_at',
    );
    expect(sorted.params.get('start_timestamp')).toBe('1000');
    respond(sorted, issuesPayload('渠道A', 1000, 2000, 1, 60));
    await flush();
    expect(screen.getByText('问题类型分布')).toBeTruthy();

    fireEvent.click(document.querySelector('.semi-page-next'));
    const failing = await waitForRequest(
      requests,
      (request) =>
        isIssuesChannels(request) && request.params.get('page') === '2',
    );
    fail(failing);
    expect(await screen.findByText('重试')).toBeTruthy();
    fireEvent.click(screen.getByText('重试'));
    const retried = await waitForRequest(
      requests,
      (request) =>
        isIssuesChannels(request) &&
        request.params.get('page') === '2' &&
        request.params.get('sort_by') === 'last_seen_at',
    );
    respond(retried, issuesPayload('渠道B', 1000, 2000, 2, 60));
    expect(screen.getByText('问题类型分布')).toBeTruthy();
  });

  it('失败分析切问题类型时旧分布立即隔离，类型失败后可重试并恢复', async () => {
    const user = userEvent.setup();
    const requests = installApi();
    render(<IssuesView {...errorsProps(paramsFor(null), 'key-i', '24h')} />);

    respond(
      await waitForRequest(requests, isIssuesChannels),
      issuesPayload('渠道A', 1000, 2000, 1, 60),
    );
    respond(
      await waitForRequest(requests, isTypes),
      typesPayload('渠道A', 1000, 2000),
    );
    respond(
      await waitForRequest(
        requests,
        (request) =>
          isIssuesChannels(request) &&
          request.params.get('start_timestamp') === '1000',
      ),
      issuesPayload('渠道A', 1000, 2000, 1, 60),
    );
    expect(await screen.findByText('问题类型分布')).toBeTruthy();

    const typeSelect = screen
      .getByText('问题类型')
      .closest('label')
      .querySelector('[role="combobox"]');
    const typeMark = requests.length;
    await chooseSemiOption(user, typeSelect, '上游限流');

    expect(screen.queryByText('问题类型分布')).toBeNull();
    const filtered = await waitForRequest(
      requests,
      (request) =>
        isIssuesChannels(request) &&
        request.params.get('issue_type') === 'rate_limit',
    );
    expect(filtered.params.get('page')).toBe('1');
    expect(filtered.params.get('start_timestamp')).toBe('1000');
    respond(filtered, issuesPayload('渠道限流', 1000, 2000, 1, 60));

    const typesRateLimit = await waitForRequest(
      requests,
      (request) => isTypes(request) && requests.indexOf(request) >= typeMark,
    );
    fail(typesRateLimit);
    expect(await screen.findByText('重试')).toBeTruthy();
    fireEvent.click(screen.getByText('重试'));
    const typesRetried = await waitForRequest(
      requests,
      (request) =>
        isTypes(request) &&
        requests.indexOf(request) > requests.indexOf(typesRateLimit) &&
        request.params.get('start_timestamp') === '1000',
    );
    respond(typesRetried, {
      items: [{ issue_type: 'rate_limit', count: 3 }],
      total: 1,
      page: 1,
      page_size: 100,
      meta: {},
      start_timestamp: 1000,
      end_timestamp: 2000,
    });
    const distribution = await screen.findByText('问题类型分布');
    expect(
      within(distribution.closest('div')).getByText('上游限流'),
    ).toBeTruthy();
  });

  it('错误统计第 2 页改搜索或排序时，首个新身份主请求就是第 1 页且 W1 不变', async () => {
    const user = userEvent.setup();
    const requests = installApi();
    render(<ErrorsView {...errorsProps(paramsFor(null), 'key-p', '24h')} />);

    respond(
      await waitForRequest(requests, isErrorsList),
      errorsPayload('错误A', 1000, 2000, 1, 60),
    );
    respond(
      await waitForRequest(
        requests,
        (request) =>
          isErrorsList(request) &&
          request.params.get('start_timestamp') === '1000',
      ),
      errorsPayload('错误A', 1000, 2000, 1, 60),
    );
    respond(
      await waitForRequest(requests, isMatrix),
      matrixPayload('错误A', 7, '矩阵渠道A', 1000, 2000),
    );
    respond(
      await waitForRequest(
        requests,
        (request) => request.params.get('channel_ids') === '7',
      ),
      errorsPayload('错误A', 1000, 2000),
    );

    fireEvent.click(document.querySelector('.semi-page-next'));
    respond(
      await waitForRequest(
        requests,
        (request) =>
          isErrorsList(request) && request.params.get('page') === '2',
      ),
      errorsPayload('错误B', 1000, 2000, 2, 60),
    );

    const searchMark = requests.length;
    fireEvent.change(screen.getByPlaceholderText('搜索脱敏摘要或错误码'), {
      target: { value: 'abc' },
    });
    const searched = await waitForRequest(
      requests,
      (request) => isErrorsList(request) && request.params.get('q') === 'abc',
    );
    expect(searched.params.get('page')).toBe('1');
    expect(searched.params.get('start_timestamp')).toBe('1000');
    expect(
      requests
        .slice(searchMark)
        .some(
          (request) =>
            isErrorsList(request) &&
            request.params.get('q') === 'abc' &&
            request.params.get('page') === '2',
        ),
    ).toBe(false);
    respond(searched, errorsPayload('错误C', 1000, 2000, 1, 60));

    const sortMark = requests.length;
    const sortSelect = screen.getAllByRole('combobox').at(-1);
    await chooseSemiOption(user, sortSelect, '最近发生');
    const sorted = await waitForRequest(
      requests,
      (request) =>
        isErrorsList(request) &&
        request.params.get('sort_by') === 'last_seen_at',
    );
    expect(sorted.params.get('page')).toBe('1');
    expect(sorted.params.get('start_timestamp')).toBe('1000');
    expect(
      requests
        .slice(sortMark)
        .some(
          (request) =>
            isErrorsList(request) &&
            request.params.get('sort_by') === 'last_seen_at' &&
            request.params.get('page') === '2',
        ),
    ).toBe(false);
  });

  it('失败分析第 2 页改问题类型时首个新身份请求就是第 1 页', async () => {
    const user = userEvent.setup();
    const requests = installApi();
    render(<IssuesView {...errorsProps(paramsFor(null), 'key-s', '24h')} />);

    respond(
      await waitForRequest(requests, isIssuesChannels),
      issuesPayload('渠道A', 1000, 2000, 1, 60),
    );
    respond(
      await waitForRequest(requests, isTypes),
      typesPayload('渠道A', 1000, 2000),
    );
    respond(
      await waitForRequest(
        requests,
        (request) =>
          isIssuesChannels(request) &&
          request.params.get('start_timestamp') === '1000',
      ),
      issuesPayload('渠道A', 1000, 2000, 1, 60),
    );

    fireEvent.click(document.querySelector('.semi-page-next'));
    respond(
      await waitForRequest(
        requests,
        (request) =>
          isIssuesChannels(request) && request.params.get('page') === '2',
      ),
      issuesPayload('渠道B', 1000, 2000, 2, 60),
    );

    const mark = requests.length;
    const typeSelect = screen
      .getByText('问题类型')
      .closest('label')
      .querySelector('[role="combobox"]');
    await chooseSemiOption(user, typeSelect, '上游限流');

    const filtered = await waitForRequest(
      requests,
      (request) =>
        isIssuesChannels(request) &&
        request.params.get('issue_type') === 'rate_limit',
    );
    expect(filtered.params.get('page')).toBe('1');
    expect(filtered.params.get('start_timestamp')).toBe('1000');
    expect(
      requests
        .slice(mark)
        .some(
          (request) =>
            isIssuesChannels(request) &&
            request.params.get('issue_type') === 'rate_limit' &&
            request.params.get('page') === '2',
        ),
    ).toBe(false);
  });
});
