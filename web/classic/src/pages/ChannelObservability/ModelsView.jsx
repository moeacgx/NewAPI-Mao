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
  ButtonGroup,
  Card,
  Input,
  Pagination,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from '@douyinfe/semi-ui';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Notice, Sparkline } from './insight-visuals';
import {
  captureWindow,
  channelTps,
  describeHealth,
  fetchAnalytics,
  formatRatio,
  formatTps,
  healthMeta,
  healthRank,
  insightGenerationKey,
  omitWindowFor,
  useInsightWindow,
  windowExtra,
  worstHealth,
} from './insights';
import {
  formatDateTime,
  formatDuration,
  formatInteger,
  getErrorMessage,
} from './utils';

const { Text } = Typography;
const PAGE_SIZE = 12;

const ModelsView = ({
  makeParams,
  queryKey,
  refreshKey,
  range,
  groupName,
  healthPreset,
  onStatus,
  onDrillChannel,
}) => {
  const { t } = useTranslation();
  const generationKey = useMemo(
    () => insightGenerationKey(queryKey, refreshKey),
    [queryKey, refreshKey],
  );
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState('health');
  const [healthFilter, setHealthFilter] = useState(healthPreset || '');
  const [dimension, setDimension] = useState('requested');
  const [columns, setColumns] = useState(2);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [modelState, setModelState] = useState(null);
  const [mainLoading, setMainLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryToken, setRetryToken] = useState(0);
  const [extraState, setExtraState] = useState(null);
  const [detail, setDetail] = useState(null);
  const [insightWindow, commitInsightWindow] = useInsightWindow(generationKey);
  const windowRef = useRef(insightWindow);
  windowRef.current = insightWindow;
  const loadedMoreControllers = useRef(new Map());
  const modelIdentity = `${generationKey}|${sort}|${dimension}|${healthFilter}|${query}|${page}`;
  const channelScope = `${generationKey}|${sort}|${dimension}|${healthFilter}|${query}`;
  const scopeRef = useRef(channelScope);
  scopeRef.current = channelScope;
  const modelsReady = modelState?.identity === modelIdentity;
  const models = modelState?.items || [];
  const total = modelsReady ? modelState?.total || 0 : 0;
  const activeDetail =
    detail &&
    detail.generation === generationKey &&
    detail.dimension === dimension
      ? detail
      : null;

  useEffect(
    () => () => {
      loadedMoreControllers.current.forEach((controller) => controller.abort());
      loadedMoreControllers.current.clear();
    },
    [channelScope],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => setPage(1), [queryKey, sort, healthFilter, dimension, query]);

  const mainWindow = insightWindow;

  const params = useMemo(() => {
    let sortBy = 'output_tokens';
    if (sort === 'health') sortBy = 'health_level';
    else if (sort === 'speed') sortBy = 'stream_tps';
    return makeParams(
      {
        page,
        page_size: PAGE_SIZE,
        channel_page: 1,
        channel_page_size: 30,
        sort_by: sortBy,
        sort_order: 'desc',
        health_level: healthFilter || undefined,
        q: query || undefined,
        model_dimension: dimension,
        ...windowExtra(mainWindow),
      },
      {
        includeOutcome: false,
        includeStatus: false,
        omitWindow: omitWindowFor(range, mainWindow),
      },
    );
  }, [
    dimension,
    healthFilter,
    mainWindow,
    makeParams,
    page,
    query,
    range,
    sort,
  ]);

  useEffect(() => {
    const controller = new AbortController();
    const identity = modelIdentity;
    setMainLoading(true);
    setError('');
    onStatus?.({ loading: true, error: '' });
    const load = async () => {
      try {
        const data = await fetchAnalytics(
          '/model-performance',
          params,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const captured = captureWindow(data);
        if (captured && !windowRef.current) {
          commitInsightWindow(generationKey, captured);
        }
        setModelState({
          identity,
          items: data.items || [],
          total: data.total || 0,
        });
        onStatus?.({ loading: false, error: '', meta: data.meta || null });
      } catch (loadError) {
        if (!controller.signal.aborted) {
          const message = getErrorMessage(loadError, t('加载失败'));
          setError(message);
          onStatus?.({ loading: false, error: message });
        }
      } finally {
        if (!controller.signal.aborted) setMainLoading(false);
      }
    };
    load();
    return () => controller.abort();
  }, [
    commitInsightWindow,
    generationKey,
    modelIdentity,
    onStatus,
    params,
    retryToken,
    t,
  ]);

  // 分组是模型卡的稳定身份；同一 model_hash 在不同分组下是不同实体，不能共用缓存。
  const modelGroup = (model) => model.group || '';
  const modelHash = (model) => model.model_hash || model.model || '';
  const channelKey = (model) =>
    `${dimension}:${modelGroup(model)}:${modelHash(model)}`;

  const extraEntry = (model) => {
    if (!extraState || extraState.scope !== channelScope) return null;
    return extraState.byKey[channelKey(model)] || null;
  };

  const loadMoreChannels = async (model) => {
    if (!modelsReady) return;
    const key = channelKey(model);
    if (!modelGroup(model) || !model.model_hash) {
      setError(t('Unknown identity'));
      return;
    }
    const entry = extraEntry(model);
    if (entry?.loading) return;
    const scope = channelScope;
    const nextPage = (entry?.page || 1) + 1;
    const controller = new AbortController();
    loadedMoreControllers.current.set(key, controller);
    let sortBy = 'output_tokens';
    if (sort === 'health') sortBy = 'health_level';
    else if (sort === 'speed') sortBy = 'stream_tps';
    setExtraState((current) => {
      const byKey = current && current.scope === scope ? current.byKey : {};
      return {
        scope,
        byKey: { ...byKey, [key]: { ...entry, loading: true } },
      };
    });
    const nextParams = makeParams(
      {
        page: 1,
        page_size: 1,
        channel_page: nextPage,
        channel_page_size: 30,
        model_dimension: dimension,
        sort_by: sortBy,
        sort_order: 'desc',
        health_level: healthFilter || undefined,
        q: query || undefined,
        groups: modelGroup(model) || undefined,
        requested_model_hashes:
          dimension === 'requested' ? model.model_hash : undefined,
        upstream_model_hashes:
          dimension === 'upstream' ? model.model_hash : undefined,
        ...windowExtra(insightWindow),
      },
      {
        includeOutcome: false,
        includeStatus: false,
        omitWindow: omitWindowFor(range, insightWindow),
      },
    );
    // 所有完成路径都必须结束这张卡的在途状态；旧 scope 或已被新请求替换时不得清除。
    const finishLoading = () => {
      const currentController = loadedMoreControllers.current.get(key);
      if (currentController && currentController !== controller) return;
      setExtraState((current) => {
        if (!current || current.scope !== scope) return current;
        const previous = current.byKey[key];
        if (!previous || !previous.loading) return current;
        return {
          scope,
          byKey: {
            ...current.byKey,
            [key]: { ...previous, loading: false },
          },
        };
      });
    };
    try {
      const data = await fetchAnalytics(
        '/model-performance',
        nextParams,
        controller.signal,
      );
      if (controller.signal.aborted || scopeRef.current !== scope) return;
      // 全部分组下同一 model_hash 可能返回多条分组实体，必须按分组+模型匹配。
      const matched = (data.items || []).find(
        (item) =>
          modelGroup(item) === modelGroup(model) &&
          modelHash(item) === modelHash(model),
      );
      if (!matched) return;
      const incoming = matched.channels || [];
      setExtraState((current) => {
        if (!current || current.scope !== scope) return current;
        const previous = current.byKey[key] || {};
        const existing = previous.channels || [];
        const seen = new Set(
          existing.map((channel) => `${channel.channel_id}-${channel.stream}`),
        );
        const appended = incoming.filter(
          (channel) => !seen.has(`${channel.channel_id}-${channel.stream}`),
        );
        return {
          scope,
          byKey: {
            ...current.byKey,
            [key]: {
              page: nextPage,
              channels: [...existing, ...appended],
              loading: false,
            },
          },
        };
      });
    } catch (loadError) {
      if (!controller.signal.aborted && scopeRef.current === scope) {
        setError(getErrorMessage(loadError, t('加载失败')));
      }
    } finally {
      finishLoading();
      if (loadedMoreControllers.current.get(key) === controller) {
        loadedMoreControllers.current.delete(key);
      }
    }
  };

  const mergedChannels = (model) => {
    const extra = extraEntry(model)?.channels || [];
    const seen = new Set();
    return [...(model.channels || []), ...extra].filter((channel) => {
      const key = `${channel.channel_id}-${channel.stream}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const sortChannels = (rows) => {
    const list = [...rows];
    if (sort === 'speed')
      return list.sort((a, b) => (channelTps(b) ?? -1) - (channelTps(a) ?? -1));
    if (sort === 'health')
      return list.sort(
        (a, b) => healthRank(a.health_level) - healthRank(b.health_level),
      );
    if (sort === 'volume')
      return list.sort(
        (a, b) => (b.output_tokens || 0) - (a.output_tokens || 0),
      );
    return list.sort((a, b) =>
      (a.channel_name || '').localeCompare(b.channel_name || ''),
    );
  };

  if (mainLoading && !models.length) {
    return (
      <Card bodyStyle={{ padding: 24 }}>
        <Spin tip={t('加载模型与渠道表现…')} />
      </Card>
    );
  }
  if (error && !models.length) {
    return (
      <Card bodyStyle={{ padding: 16 }}>
        <Text type='danger'>{error}</Text>
        <Button
          style={{ marginLeft: 12 }}
          onClick={() => setRetryToken((value) => value + 1)}
        >
          {t('重试')}
        </Button>
      </Card>
    );
  }
  if (!models.length) {
    return (
      <Card bodyStyle={{ padding: 24 }}>
        <Text type='tertiary'>
          {t('当前筛选没有模型调用数据，请调整分组或时间范围。')}
        </Text>
      </Card>
    );
  }

  const totalChannels = models.reduce(
    (sum, item) => sum + (item.channel_total || 0),
    0,
  );
  const issueCombos = models.reduce(
    (sum, item) =>
      sum +
      (item.channels || []).filter(
        (channel) => healthRank(channel.health_level) <= 1,
      ).length,
    0,
  );

  return (
    <div className='flex flex-col gap-3'>
      {error ? (
        <Notice tone='bad'>
          {error}
          <Button
            size='small'
            style={{ marginLeft: 8 }}
            onClick={() => setRetryToken((value) => value + 1)}
          >
            {t('重试')}
          </Button>
        </Notice>
      ) : null}
      <Card bodyStyle={{ padding: 12 }}>
        <div className='cq-toolbar'>
          <Input
            value={search}
            onChange={setSearch}
            placeholder={t('搜索模型或渠道')}
            style={{ width: 220 }}
          />
          <label className='cq-inline-label'>
            {t('渠道排序')}
            <Select
              value={sort}
              onChange={(value) => setSort(value)}
              style={{ width: 130 }}
              optionList={[
                { value: 'health', label: t('异常优先') },
                { value: 'speed', label: t('速度最快') },
                { value: 'volume', label: t('输出最多') },
              ]}
            />
          </label>
          <label className='cq-inline-label'>
            {t('模型口径')}
            <Select
              value={dimension}
              onChange={(value) => setDimension(value)}
              style={{ width: 120 }}
              optionList={[
                { value: 'requested', label: t('请求模型') },
                { value: 'upstream', label: t('上游模型') },
              ]}
            />
          </label>
          <ButtonGroup>
            {[
              ['', t('全部健康状态')],
              ['attention', t('需关注')],
              ['abnormal', t('异常')],
              ['normal', t(healthMeta('normal').label)],
              ['insufficient_data', t(healthMeta('insufficient_data').label)],
            ].map(([value, label]) => (
              <Button
                key={value}
                theme={healthFilter === value ? 'solid' : 'light'}
                type={healthFilter === value ? 'primary' : 'tertiary'}
                onClick={() => setHealthFilter(value)}
              >
                {label}
              </Button>
            ))}
          </ButtonGroup>
          <ButtonGroup>
            <Button
              theme={columns === 2 ? 'solid' : 'light'}
              type={columns === 2 ? 'primary' : 'tertiary'}
              onClick={() => setColumns(2)}
            >
              {t('双列')}
            </Button>
            <Button
              theme={columns === 3 ? 'solid' : 'light'}
              type={columns === 3 ? 'primary' : 'tertiary'}
              onClick={() => setColumns(3)}
            >
              {t('三列')}
            </Button>
          </ButtonGroup>
        </div>
        <div className='cq-context' style={{ marginTop: 10 }}>
          <div>
            <Text strong>{groupName || t('全部分组')}</Text>
            <div className='text-xs text-[var(--semi-color-text-2)]'>
              {t('一张卡片一个模型，渠道在模型内直接比较。')}
            </div>
          </div>
          <div className='cq-context-counts'>
            <span>
              <strong>{formatInteger(total)}</strong> {t('个模型')}
            </span>
            <span>
              <strong>{formatInteger(totalChannels)}</strong>{' '}
              {t('Channel rows on this page')}
            </span>
            <span>
              <strong>{formatInteger(issueCombos)}</strong>{' '}
              {t('Needs attention in initial rows')}
            </span>
          </div>
        </div>
        <p
          className='text-xs text-[var(--semi-color-text-2)]'
          style={{ marginTop: 8 }}
        >
          {t(
            '输出速度＝配对样本的输出 Token 总和 ÷ 生成时长总和，不含首字等待；未达样本门槛的行保留但不参与排名。',
          )}
        </p>
        {insightWindow ? (
          <Text type='tertiary' size='small'>
            {t('统计窗口')}：{formatDateTime(insightWindow.start)} –{' '}
            {formatDateTime(insightWindow.end)}
          </Text>
        ) : null}
      </Card>

      <div className={`cq-cards ${columns === 3 ? 'cq-cards-three' : ''}`}>
        {models.map((model) => {
          const channels = sortChannels(mergedChannels(model));
          const allChannels = channels;
          const maxSpeed = Math.max(
            1,
            ...allChannels.map((channel) => channelTps(channel) || 0),
          );
          const outputTotal = allChannels.reduce(
            (sum, channel) => sum + (channel.output_tokens || 0),
            0,
          );
          const level = worstHealth(
            allChannels.map((channel) => channel.health_level),
          );
          const meta = healthMeta(level);
          return (
            <article
              key={`${modelGroup(model)}|${modelHash(model)}`}
              className='cq-card'
              aria-label={`${model.model_name || model.model} 渠道表现`}
            >
              <div className='cq-card-head'>
                <div style={{ minWidth: 0 }}>
                  <h3>{model.model_name || model.model}</h3>
                  <p className='text-xs text-[var(--semi-color-text-2)]'>
                    {model.group_name || model.group || t('全部分组')} ·{' '}
                    {t('{{count}} 条渠道', {
                      count: model.channel_total ?? allChannels.length,
                    })}
                  </p>
                </div>
                <span className={`cq-health cq-health-${meta.tone}`}>
                  <span className='cq-dot' />
                  {t('{{count}} 个需关注', {
                    count: allChannels.filter(
                      (channel) => healthRank(channel.health_level) <= 1,
                    ).length,
                  })}
                </span>
              </div>
              <div className='cq-card-total'>
                <span>
                  {t('Showing {{shown}} of {{total}} channels', {
                    shown: channels.length,
                    total: model.channel_total || 0,
                  })}
                </span>
                <span>
                  {t('输出合计')}{' '}
                  <b>
                    <TokenCount value={outputTotal} />
                  </b>{' '}
                  {t('Token')}
                </span>
                <span>
                  {t('配对速度样本')}{' '}
                  <b>
                    {formatInteger(
                      allChannels.reduce(
                        (sum, channel) =>
                          sum + (channel.generation_sample_count || 0),
                        0,
                      ),
                    )}
                  </b>
                </span>
              </div>
              {channels.map((channel) => {
                const tps = channelTps(channel);
                const eligible = channel.speed_rank_eligible !== false;
                return (
                  <section
                    key={`${channel.channel_id}-${channel.stream}`}
                    className='cq-channel'
                  >
                    <div className='cq-channel-head'>
                      <div className='flex min-w-0 flex-wrap items-center gap-2'>
                        <Text strong>
                          {channel.channel_name || `#${channel.channel_id}`}
                        </Text>
                        <Tag size='small'>
                          {channel.stream ? t('流式') : t('非流式')}
                        </Tag>
                        <span
                          className={`cq-state cq-${healthMeta(channel.health_level).tone}`}
                        >
                          {t(healthMeta(channel.health_level).label)}
                        </span>
                      </div>
                      {channel.stream && (
                        <span className='cq-rate'>
                          {formatTps(tps)}{' '}
                          <small>
                            {tps === null ? t('无可靠样本') : 't/s'}
                          </small>
                        </span>
                      )}
                    </div>
                    {channel.stream && (
                      <>
                        <div className='cq-track'>
                          <div
                            className='cq-bar'
                            style={{
                              width: `${eligible && tps ? Math.max(2, (tps / maxSpeed) * 100) : 0}%`,
                            }}
                          />
                        </div>
                        {!eligible ? (
                          <p className='cq-note'>
                            {t('样本不足或计时不完整，未参与正式速度排名。')}
                          </p>
                        ) : null}
                      </>
                    )}
                    <div className='cq-stats'>
                      <div>
                        <span>{t('成功率')}</span>
                        <b>{formatRatio(channel.attempt_success_rate)}</b>
                      </div>
                      {channel.stream && (
                        <div>
                          <span>{t('首字等待')}</span>
                          <b>{formatDuration(channel.avg_ttft_ms)}</b>
                        </div>
                      )}
                      <div>
                        <span>{t('输出量')}</span>
                        <b>
                          <TokenCount value={channel.output_tokens} />
                        </b>
                      </div>
                    </div>
                    <div className='cq-reason'>
                      <span
                        className={`cq-${healthMeta(channel.health_level).tone}`}
                      >
                        {describeHealth(
                          channel.health_level,
                          channel.health_reasons,
                          t,
                        )}
                      </span>
                      <Button
                        theme='borderless'
                        size='small'
                        disabled={!modelsReady}
                        onClick={() => {
                          if (!modelsReady) return;
                          setDetail({
                            model,
                            channel,
                            generation: generationKey,
                            dimension,
                          });
                        }}
                      >
                        {t('详情')}
                      </Button>
                    </div>
                  </section>
                );
              })}
              {channels.length < (model.channel_total ?? channels.length) ? (
                <div className='cq-card-foot'>
                  <span>
                    {t('显示 {{shown}} / {{total}} 条渠道', {
                      shown: channels.length,
                      total: model.channel_total,
                    })}
                  </span>
                  <Button
                    size='small'
                    disabled={
                      !modelsReady || Boolean(extraEntry(model)?.loading)
                    }
                    onClick={() => loadMoreChannels(model)}
                  >
                    {t('加载更多渠道')}
                  </Button>
                </div>
              ) : (
                <div className='cq-card-foot'>
                  {t(
                    '速度不含首字等待；健康结论使用近 30 分钟对比此前 24 小时。',
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      <Pagination
        currentPage={page}
        pageSize={PAGE_SIZE}
        total={total}
        onPageChange={(next) => {
          if (modelsReady) setPage(next);
        }}
        showSizeChanger={false}
      />

      {activeDetail ? (
        <ModelDetail
          key={JSON.stringify([
            activeDetail.model.group,
            activeDetail.model.model_hash,
            activeDetail.channel.channel_id,
            activeDetail.channel.stream,
          ])}
          detail={activeDetail}
          makeParams={makeParams}
          range={range}
          insightWindow={insightWindow}
          refreshKey={refreshKey}
          onClose={() => setDetail(null)}
          onDrillChannel={onDrillChannel}
        />
      ) : null}
    </div>
  );
};

const ModelDetail = ({
  detail,
  makeParams,
  range,
  insightWindow,
  refreshKey,
  onClose,
  onDrillChannel,
}) => {
  const { t } = useTranslation();
  const { model, channel } = detail;
  const detailDimension = detail.dimension || 'requested';
  const [points, setPoints] = useState([]);
  const [trendPage, setTrendPage] = useState(1);
  const [trendTotal, setTrendTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        if (!model.group || !model.model_hash || !channel.channel_id)
          throw new Error(t('Unknown identity'));
        const params = makeParams(
          {
            page: trendPage,
            page_size: 100,
            requested_model_hashes:
              detailDimension === 'requested' && model.model_hash
                ? model.model_hash
                : undefined,
            upstream_model_hashes:
              detailDimension === 'upstream' && model.model_hash
                ? model.model_hash
                : undefined,
            model_dimension: detailDimension,
            groups: model.group || undefined,
            channel_ids: channel.channel_id,
            stream: String(channel.stream),
            ...windowExtra(insightWindow),
          },
          {
            includeOutcome: false,
            includeStatus: false,
            omitWindow: omitWindowFor(range, insightWindow),
          },
        );
        const data = await fetchAnalytics(
          '/performance-trend',
          params,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setPoints(data.points || []);
        setTrendTotal(data.total);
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
  }, [
    channel,
    detailDimension,
    trendPage,
    makeParams,
    model,
    range,
    refreshKey,
    t,
    insightWindow,
  ]);

  const series = points
    .filter(
      (point) =>
        point.channel_id === channel.channel_id &&
        Boolean(point.stream) === Boolean(channel.stream),
    )
    .map((point) => (channel.stream ? point.stream_tps : null));
  const baseline = (channel.health_reasons || []).find(
    (reason) => reason.code === 'stream_speed_decline',
  )?.baseline_value;

  return (
    <Card className='cq-detail' bodyStyle={{ padding: 16 }}>
      <div className='flex flex-wrap items-start justify-between gap-2'>
        <div>
          <Text strong>
            {model.model_name || model.model} /{' '}
            {channel.channel_name || `#${channel.channel_id}`}
          </Text>
          <div className='text-xs text-[var(--semi-color-text-2)]'>
            {channel.stream ? t('流式') : t('非流式')} ·{' '}
            {describeHealth(channel.health_level, channel.health_reasons, t)}
          </div>
        </div>
        <Space>
          <Button size='small' onClick={onClose}>
            {t('收起详情')}
          </Button>
          <Button
            size='small'
            type='primary'
            onClick={() =>
              onDrillChannel(channel.channel_id, {
                group: model.group,
                modelHash: model.model_hash,
                dimension: detailDimension,
                stream: channel.stream,
                start: insightWindow?.start,
                end: insightWindow?.end,
              })
            }
          >
            {t('查看失败记录')}
          </Button>
        </Space>
      </div>
      {channel.stream && (
        <div className='cq-detail-grid' style={{ marginTop: 12 }}>
          <div>
            <span>{t('当前输出速度')}</span>
            <strong>{formatTps(channelTps(channel))} t/s</strong>
          </div>
          <div>
            <span>{t('健康窗口基准')}</span>
            <strong>
              {baseline === null || baseline === undefined
                ? '—'
                : `${formatTps(baseline)} t/s`}
            </strong>
          </div>
          <div>
            <span>{t('配对速度样本')}</span>
            <strong>
              {formatInteger(channel.generation_sample_count)} /{' '}
              {formatInteger(channel.generation_candidate_count)}
            </strong>
          </div>
          <div>
            <span>{t('计时覆盖')}</span>
            <strong>{formatRatio(channel.generation_coverage, 1)}</strong>
          </div>
        </div>
      )}
      <p className='cq-guidance' style={{ marginTop: 10 }}>
        {t('该结论只针对当前模型与渠道；同一渠道在其他模型下的表现独立判断。')}
      </p>
      {channel.stream && (
        <div style={{ marginTop: 10 }}>
          <Text strong>{t('当前窗口速度趋势')}</Text>
          {trendTotal > 100 && (
            <Pagination
              currentPage={trendPage}
              total={trendTotal}
              pageSize={100}
              onPageChange={setTrendPage}
              showSizeChanger={false}
            />
          )}
          {loading && (
            <div>
              <Spin />
            </div>
          )}
          {!loading && error && <Text type='danger'>{error}</Text>}
          {!loading && !error && series.length > 0 && (
            <Sparkline values={series} label={t('输出速度趋势')} />
          )}
          {!loading && !error && series.length === 0 && (
            <Text type='tertiary'>{t('当前窗口没有配对趋势样本。')}</Text>
          )}
        </div>
      )}
    </Card>
  );
};

export default ModelsView;
