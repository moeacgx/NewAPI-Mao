/*
Copyright (C) 2025 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/

import React, { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from '@douyinfe/semi-ui';
import { useTranslation } from 'react-i18next';
import {
  describeHealth,
  fetchAnalytics,
  formatRatio,
  formatTps,
  healthMeta,
} from './insights';
import { formatCompact, formatDateTime, formatInteger, getErrorMessage } from './utils';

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
        const result = await fetchAnalytics('/health', params, controller.signal);
        setData(result);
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
            {t('先说明原因与影响模型，再看证据；近 30 分钟对照此前 24 小时。')}
          </div>
        </div>
        <Tag>
          {t('健康窗口')}：{formatDateTime(data.health_window?.current_start_timestamp)} –{' '}
          {formatDateTime(data.health_window?.current_end_timestamp)}
        </Tag>
      </div>
      <div className='cq-health-counts' style={{ marginTop: 10 }}>
        {['abnormal', 'attention', 'normal', 'insufficient_data'].map((level) => {
          const meta = healthMeta(level);
          return (
            <button
              key={level}
              type='button'
              className={`cq-health-count cq-${meta.tone}`}
              onClick={() => onOpenHealth?.(level)}
            >
              <strong>{formatInteger(counts[level] || 0)}</strong>
              <span>{t(meta.label)}</span>
            </button>
          );
        })}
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
                <Tag color={healthMeta(item.health_level).tone === 'bad' ? 'red' : 'amber'}>
                  {t(healthMeta(item.health_level).label)}
                </Tag>
                <Button
                  theme='borderless'
                  size='small'
                  onClick={() => onOpenHealth?.(item.health_level)}
                >
                  {t('查看模型')}
                </Button>
              </Space>
            </div>
          ))}
        </div>
      ) : (
        <div className='text-xs text-[var(--semi-color-text-2)]' style={{ marginTop: 8 }}>
          {t('健康窗口内没有需要关注的渠道。')}
        </div>
      )}
      <div className='text-xs text-[var(--semi-color-text-2)]' style={{ marginTop: 8 }}>
        {t('健康结论不会自动停用或改变渠道分流；客户端取消不计入上游故障。')}
      </div>
    </Card>
  );
};

export const ModelRankings = ({ makeParams, refreshKey, onDrillChannel }) => {
  const { t } = useTranslation();
  const [models, setModels] = useState([]);
  const [modelHash, setModelHash] = useState('');
  const [channels, setChannels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const listParams = useMemo(
    () =>
      makeParams(
        { page: 1, page_size: 20, sort_by: 'output_tokens', sort_order: 'desc' },
        { includeOutcome: false, includeStatus: false },
      ),
    [makeParams],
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
        setModels(items);
        if (!modelHash && items[0]?.model_hash) setModelHash(items[0].model_hash);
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
  }, [listParams, modelHash, refreshKey, t]);

  useEffect(() => {
    if (!modelHash) return undefined;
    const controller = new AbortController();
    const load = async () => {
      try {
        const data = await fetchAnalytics(
          '/model-performance',
          makeParams(
            {
              page: 1,
              page_size: 1,
              requested_model_hashes: modelHash,
              channel_page: 1,
              channel_page_size: 100,
              sort_by: 'stream_tps',
              sort_order: 'desc',
            },
            { includeOutcome: false, includeStatus: false },
          ),
          controller.signal,
        );
        setChannels(data.items?.[0]?.channels || []);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(loadError, t('加载失败')));
        }
      }
    };
    load();
    return () => controller.abort();
  }, [makeParams, modelHash, refreshKey, t]);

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

  const speed = channels
    .filter((channel) => channel.stream && channel.stream_tps !== null)
    .sort((left, right) => right.stream_tps - left.stream_tps);
  const eligible = speed.filter((channel) => channel.speed_rank_eligible !== false);
  const excluded = speed.filter((channel) => channel.speed_rank_eligible === false);
  const volume = [...channels].sort(
    (left, right) => right.output_tokens - left.output_tokens,
  );
  const maxSpeed = Math.max(1, ...speed.map((channel) => channel.stream_tps || 0));
  const maxVolume = Math.max(1, ...volume.map((channel) => channel.output_tokens || 0));
  const coverage = channels.length
    ? channels.reduce(
        (sum, channel) => sum + (channel.generation_coverage || 0),
        0,
      ) / channels.length
    : null;

  return (
    <Card bodyStyle={{ padding: 16 }}>
      <div className='flex flex-wrap items-start justify-between gap-2'>
        <div>
          <Text strong>{t('输出速度与总量双榜')}</Text>
          <div className='text-xs text-[var(--semi-color-text-2)]'>
            {t('默认在同一模型内比较渠道；跨模型速度不混算，输出总量单独展示。')}
          </div>
        </div>
        <Select
          value={modelHash}
          onChange={setModelHash}
          style={{ width: 220 }}
          optionList={models.map((model) => ({
            value: model.model_hash,
            label: model.model_name || model.model,
          }))}
        />
      </div>
      <div className='text-xs text-[var(--semi-color-text-2)]' style={{ marginTop: 8 }}>
        {t('模型：{{model}} · {{count}} 条渠道 · 计时覆盖 {{coverage}}。未达门槛的行保留但不排名。', {
          model: models.find((model) => model.model_hash === modelHash)?.model_name || '—',
          count: formatInteger(channels.length),
          coverage: formatRatio(coverage, 1),
        })}
      </div>
      <div className='cq-rankings' style={{ marginTop: 10 }}>
        <div>
          <Text strong>{t('有效流式速度（t/s）')}</Text>
          {eligible.map((channel) => (
            <button
              key={`speed-${channel.channel_id}`}
              type='button'
              className='cq-rank-row'
              onClick={() => onDrillChannel?.(channel.channel_id)}
            >
              <span className='cq-rank-label'>
                <strong>{channel.channel_name || `#${channel.channel_id}`}</strong>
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
        <div>
          <Text strong>{t('结算输出 Token 总量')}</Text>
          {volume.map((channel) => (
            <button
              key={`volume-${channel.channel_id}`}
              type='button'
              className='cq-rank-row'
              onClick={() => onDrillChannel?.(channel.channel_id)}
            >
              <span className='cq-rank-label'>
                <strong>{channel.channel_name || `#${channel.channel_id}`}</strong>
                <span>{formatCompact(channel.output_tokens)} Token</span>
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
      <div className='text-xs text-[var(--semi-color-text-2)]' style={{ marginTop: 8 }}>
        {t('非流式端到端吞吐在模型卡片中单独展示，不混入流式速度榜。')}
      </div>
    </Card>
  );
};
