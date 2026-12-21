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
import { TokenCount } from '../../../../shared/channel-impact';
import {
  Button,
  Card,
  Pagination,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from '@douyinfe/semi-ui';
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  describeHealth,
  fetchAnalytics,
  formatRatio,
  formatTps,
  healthMeta,
} from './insights';
import { formatDateTime, formatInteger, getErrorMessage } from './utils';

const { Text } = Typography;

export const HealthSummary = ({ makeParams, refreshKey, onOpenHealth }) => {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const params = useMemo(
    () =>
      makeParams(
        { page: 1, page_size: 8 },
        { includeOutcome: false, includeStatus: false, omitWindow: true },
      ),
    [makeParams],
  );

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const result = await fetchAnalytics(
          '/health',
          params,
          controller.signal,
        );
        if (!controller.signal.aborted) setData(result);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(loadError, t('加载失败')));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    load();
    return () => controller.abort();
  }, [params, refreshKey, t]);

  if (loading) {
    return (
      <Card bodyStyle={{ padding: 16 }}>
        <Spin tip={t('加载渠道健康…')} />
      </Card>
    );
  }
  if (error || !data) {
    return (
      <Card bodyStyle={{ padding: 16 }}>
        <Text strong>{t('渠道健康聚合暂不可用')}</Text>
        <div className='text-xs text-[var(--semi-color-text-2)]'>
          {t('当前宿主或后端版本尚未返回健康聚合；没有覆盖时不显示绿灯。')}
        </div>
      </Card>
    );
  }

  const counts = data.level_counts || {};
  const items = data.items || [];
  const attention = items.filter(
    (item) =>
      item.health_level === 'abnormal' || item.health_level === 'attention',
  );

  return (
    <Card bodyStyle={{ padding: 16 }}>
      <div className='flex flex-wrap items-start justify-between gap-2'>
        <div>
          <Text strong>{t('渠道健康')}</Text>
          <div className='text-xs text-[var(--semi-color-text-2)]'>
            {t('Baseline')} ·{' '}
            {formatDateTime(data.health_window?.baseline_start_timestamp)} –{' '}
            {formatDateTime(data.health_window?.baseline_end_timestamp)}
          </div>
        </div>
        <Tag>
          {t('健康窗口')}：
          {formatDateTime(data.health_window?.current_start_timestamp)} –{' '}
          {formatDateTime(data.health_window?.current_end_timestamp)}
        </Tag>
      </div>
      <div className='cq-health-counts' style={{ marginTop: 10 }}>
        {['abnormal', 'attention', 'normal', 'insufficient_data'].map(
          (level) => {
            const meta = healthMeta(level);
            return (
              <button
                key={level}
                type='button'
                className={`cq-health-count cq-${meta.tone}`}
                onClick={() => onOpenHealth?.(level, data.health_window)}
              >
                <strong>{formatInteger(counts[level] || 0)}</strong>
                <span>{t(meta.label)}</span>
              </button>
            );
          },
        )}
      </div>
      {attention.length ? (
        <div className='cq-health-list' style={{ marginTop: 10 }}>
          {attention.map((item) => (
            <div key={item.channel_id} className='cq-health-row'>
              <div style={{ minWidth: 0 }}>
                <Text strong>{item.channel_name || `#${item.channel_id}`}</Text>
                <div className='text-xs text-[var(--semi-color-text-2)]'>
                  {describeHealth(item.health_level, item.health_reasons, t)} ·{' '}
                  {t('影响 {{count}} 个模型', {
                    count: item.affected_model_count,
                  })}
                </div>
              </div>
              <Space>
                <Tag
                  color={
                    healthMeta(item.health_level).tone === 'bad'
                      ? 'red'
                      : 'amber'
                  }
                >
                  {t(healthMeta(item.health_level).label)}
                </Tag>
                <Button
                  theme='borderless'
                  size='small'
                  onClick={() =>
                    onOpenHealth?.(
                      item.health_level,
                      data.health_window,
                      item.channel_id,
                    )
                  }
                >
                  {t('查看模型')}
                </Button>
              </Space>
            </div>
          ))}
        </div>
      ) : (
        <div
          className='text-xs text-[var(--semi-color-text-2)]'
          style={{ marginTop: 8 }}
        >
          {t('健康窗口内没有需要关注的渠道。')}
        </div>
      )}
      <div
        className='text-xs text-[var(--semi-color-text-2)]'
        style={{ marginTop: 8 }}
      >
        {t('健康结论不会自动停用或改变渠道分流；客户端取消不计入上游故障。')}
      </div>
    </Card>
  );
};

const rankingKey = (model) => JSON.stringify([model.group, model.model_hash]);
export const ModelRankings = ({ makeParams, refreshKey, onDrillChannel }) => {
  const { t } = useTranslation();
  const [modelTotal, setModelTotal] = useState(0);
  const [models, setModels] = useState([]);
  const [modelHash, setModelHash] = useState('');
  const [channels, setChannels] = useState([]);
  const [channelTotal, setChannelTotal] = useState(0);
  const [channelPage, setChannelPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const listParams = useMemo(
    () =>
      makeParams(
        {
          page: 1,
          page_size: 20,
          sort_by: 'output_tokens',
          sort_order: 'desc',
        },
        { includeOutcome: false, includeStatus: false },
      ),
    [makeParams, refreshKey],
  );

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const data = await fetchAnalytics(
          '/model-performance',
          listParams,
          controller.signal,
        );
        const items = data.items || [];
        if (controller.signal.aborted) return;
        setModelTotal(data.total ?? items.length);
        setChannelPage(1);
        setModels(
          items.map((row) => ({
            ...row,
            start: data.start_timestamp,
            end: data.end_timestamp,
          })),
        );
        if (items[0]?.model_hash)
          setModelHash((current) =>
            items.some((row) => rankingKey(row) === current)
              ? current
              : rankingKey(items[0]),
          );
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(loadError, t('加载失败')));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    load();
    return () => controller.abort();
  }, [listParams, refreshKey, t]);

  useEffect(() => {
    const selected = models.find((row) => rankingKey(row) === modelHash);
    setChannels([]);
    setChannelTotal(0);
    if (!selected?.group || !selected.model_hash) return undefined;
    const controller = new AbortController();
    const load = async () => {
      try {
        const data = await fetchAnalytics(
          '/model-performance',
          makeParams(
            {
              page: 1,
              page_size: 1,
              requested_model_hashes: selected.model_hash,
              groups: selected.group,
              start_timestamp: selected.start,
              end_timestamp: selected.end,
              channel_page: channelPage,
              channel_page_size: 100,
              sort_by:
                listParams.get('stream') === 'false'
                  ? 'output_tokens'
                  : 'stream_tps',
              sort_order: 'desc',
            },
            { includeOutcome: false, includeStatus: false },
          ),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const match = data.items?.find((row) => rankingKey(row) === modelHash);
        setChannels(match?.channels || []);
        setChannelTotal(match?.channel_total || 0);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(loadError, t('加载失败')));
        }
      }
    };
    load();
    return () => controller.abort();
  }, [makeParams, modelHash, models, refreshKey, t, channelPage, listParams]);

  if (loading) {
    return (
      <Card bodyStyle={{ padding: 16 }}>
        <Spin tip={t('加载速度与用量榜单…')} />
      </Card>
    );
  }
  if (error || !models.length) {
    return (
      <Card bodyStyle={{ padding: 16 }}>
        <Text strong>{t('速度与用量榜单暂不可用')}</Text>
        <div className='text-xs text-[var(--semi-color-text-2)]'>
          {t('当前宿主或后端版本未返回模型表现聚合；不伪造排名。')}
        </div>
      </Card>
    );
  }

  const selected = models.find((row) => rankingKey(row) === modelHash);
  const showSpeed = listParams.get('stream') !== 'false';
  const speed = channels
    .filter((channel) => channel.stream && channel.stream_tps !== null)
    .sort((left, right) => right.stream_tps - left.stream_tps);
  const eligible = speed.filter(
    (channel) => channel.speed_rank_eligible !== false,
  );
  const excluded = speed.filter(
    (channel) => channel.speed_rank_eligible === false,
  );
  const volume = [...channels].sort(
    (left, right) => right.output_tokens - left.output_tokens,
  );
  const maxSpeed = Math.max(
    1,
    ...speed.map((channel) => channel.stream_tps || 0),
  );
  const maxVolume = Math.max(
    1,
    ...volume.map((channel) => channel.output_tokens || 0),
  );
  const streaming = channels.filter((row) => row.stream);
  const candidates = streaming.reduce(
    (n, row) => n + row.generation_candidate_count,
    0,
  );
  const coverage =
    candidates && streaming.every((row) => row.generation_coverage != null)
      ? streaming.reduce((n, row) => n + row.generation_sample_count, 0) /
        candidates
      : null;

  return (
    <Card bodyStyle={{ padding: 16 }}>
      <div className='flex flex-wrap items-start justify-between gap-2'>
        <div>
          <Text strong>
            {t(showSpeed ? '输出速度与总量双榜' : '结算输出 Token 总量')}
          </Text>
          {showSpeed && (
            <div className='text-xs text-[var(--semi-color-text-2)]'>
              {t(
                '默认在同一模型内比较渠道；跨模型速度不混算，输出总量单独展示。',
              )}
            </div>
          )}
        </div>
        <Select
          value={modelHash}
          onChange={(value) => {
            setChannelPage(1);
            setModelHash(value);
          }}
          style={{ width: 220 }}
          optionList={models.map((model) => ({
            value: rankingKey(model),
            label: `${model.group_name || '—'} · ${model.model_name || model.model}`,
          }))}
        />
      </div>
      {showSpeed && (
        <div
          className='text-xs text-[var(--semi-color-text-2)]'
          style={{ marginTop: 8 }}
        >
          {t(
            '模型：{{model}} · {{count}} 条渠道 · 计时覆盖 {{coverage}}。未达门槛的行保留但不排名。',
            {
              model:
                models.find((model) => rankingKey(model) === modelHash)
                  ?.model_name || '—',
              count: `${channels.length}/${channelTotal}`,
              coverage: formatRatio(coverage, 1),
            },
          )}
        </div>
      )}
      <div
        className='text-xs text-[var(--semi-color-text-2)]'
        style={{ marginTop: 8 }}
      >
        {t(
          'Ranking scope: {{shown}} of {{total}} models, and {{channelsShown}} of {{channelsTotal}} channels; output volume ranks only displayed rows.',
          {
            shown: models.length,
            total: modelTotal,
            channelsShown: channels.length,
            channelsTotal: channelTotal,
          },
        )}
      </div>
      {channelTotal > 100 && (
        <Pagination
          currentPage={channelPage}
          pageSize={100}
          total={channelTotal}
          showSizeChanger={false}
          onPageChange={setChannelPage}
        />
      )}
      <div className='cq-rankings' style={{ marginTop: 10 }}>
        {showSpeed && (
          <div>
            <Text strong>{t('有效流式速度（t/s）')}</Text>
            {eligible.map((channel) => (
              <button
                key={`speed-${channel.channel_id}`}
                type='button'
                className='cq-rank-row'
                onClick={() =>
                  onDrillChannel?.(channel.channel_id, {
                    group: selected?.group,
                    modelHash: selected?.model_hash,
                    start: selected?.start,
                    end: selected?.end,
                    dimension: 'requested',
                    stream: channel.stream,
                  })
                }
              >
                <span className='cq-rank-label'>
                  <strong>
                    {channel.channel_name || `#${channel.channel_id}`}
                  </strong>
                  <span>{formatTps(channel.stream_tps)} t/s</span>
                </span>
                <span className='cq-track'>
                  <span
                    className='cq-bar'
                    style={{
                      width: `${Math.max(2, ((channel.stream_tps || 0) / maxSpeed) * 100)}%`,
                    }}
                  />
                </span>
              </button>
            ))}
            {excluded.length ? (
              <div className='cq-low-sample'>
                <Text type='tertiary' size='small'>
                  {t('未参与排名（低样本或计时不完整）：')}
                </Text>
                {excluded.map((channel) => (
                  <div key={`low-${channel.channel_id}`} className='text-xs'>
                    {channel.channel_name || `#${channel.channel_id}`}：
                    {formatTps(channel.stream_tps)}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}
        <div>
          <Text strong>{t('结算输出 Token 总量')}</Text>
          {volume.map((channel) => (
            <button
              key={`volume-${channel.channel_id}-${channel.stream}`}
              type='button'
              className='cq-rank-row'
              onClick={() =>
                onDrillChannel?.(channel.channel_id, {
                  group: selected?.group,
                  modelHash: selected?.model_hash,
                  start: selected?.start,
                  end: selected?.end,
                  dimension: 'requested',
                  stream: channel.stream,
                })
              }
            >
              <span className='cq-rank-label'>
                <strong>
                  {channel.channel_name || `#${channel.channel_id}`}
                </strong>
                <span>
                  <TokenCount value={channel.output_tokens} /> Token
                </span>
              </span>
              <span className='cq-track'>
                <span
                  className='cq-bar'
                  style={{
                    width: `${Math.max(2, ((channel.output_tokens || 0) / maxVolume) * 100)}%`,
                  }}
                />
              </span>
            </button>
          ))}
        </div>
      </div>
    </Card>
  );
};
