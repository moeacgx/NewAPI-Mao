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

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { useTranslation } from 'react-i18next';
import {
  ISSUE_OPTIONS,
  captureWindow,
  fetchAnalytics,
  formatRatio,
  hasResolvedWindow,
  insightGenerationKey,
  issueLabel,
  omitWindowFor,
  statusSemantics,
  useInsightWindow,
  windowExtra,
} from './insights';
import { Notice } from './insight-visuals';
import {
  formatDateTime,
  formatInteger,
  getErrorMessage,
} from './utils';

const { Text } = Typography;
const PAGE_SIZE = 30;
const RECORD_PAGE_SIZE = 8;

const IssuesView = ({
  makeParams,
  queryKey,
  refreshKey,
  range,
  groupName,
  onDrillChannel,
}) => {
  const { t } = useTranslation();
  const generationKey = useMemo(
    () => insightGenerationKey(queryKey, refreshKey),
    [queryKey, refreshKey],
  );
  const [issueType, setIssueType] = useState('timeout');
  const [sort, setSort] = useState('count');
  // 页码属于完整列表身份；身份变化（含改回旧筛选）在请求计算前就得到第 1 页。
  const listScope = `${generationKey}|${sort}|${issueType}`;
  const listScopeRef = useRef(listScope);
  const listEpochRef = useRef(0);
  if (listScopeRef.current !== listScope) {
    listScopeRef.current = listScope;
    listEpochRef.current += 1;
  }
  const [pageState, setPageState] = useState({
    page: 1,
    identity: `${listScope}|${listEpochRef.current}`,
  });
  const [selectedChannel, setSelectedChannel] = useState(null);
  const selectedChannelId =
    selectedChannel && selectedChannel.generation === generationKey
      ? selectedChannel.id
      : null;
  const recordScope = `${generationKey}|${issueType}|${selectedChannelId ?? ''}`;
  const recordScopeRef = useRef(recordScope);
  const recordEpochRef = useRef(0);
  if (recordScopeRef.current !== recordScope) {
    recordScopeRef.current = recordScope;
    recordEpochRef.current += 1;
  }
  const [recordPageState, setRecordPageState] = useState({
    page: 1,
    identity: `${recordScope}|${recordEpochRef.current}`,
  });
  const [insightWindow, commitInsightWindow] = useInsightWindow(generationKey);
  const windowRef = useRef(insightWindow);
  windowRef.current = insightWindow;
  const [mainState, setMainState] = useState(null);
  const [mainFailed, setMainFailed] = useState(null);
  const [typesState, setTypesState] = useState(null);
  const [mainLoading, setMainLoading] = useState(true);
  const [retryToken, setRetryToken] = useState(0);
  const [typesRetryToken, setTypesRetryToken] = useState(0);
  const [models, setModels] = useState([]);
  const [records, setRecords] = useState([]);
  const [recordsTotal, setRecordsTotal] = useState(0);
  const [detailError, setDetailError] = useState('');
  const pageScope = `${listScope}|${listEpochRef.current}`;
  const page = pageState.identity === pageScope ? pageState.page : 1;
  const setPage = useCallback(
    (next) => setPageState({ page: next, identity: pageScope }),
    [pageScope],
  );
  const recordPageScope = `${recordScope}|${recordEpochRef.current}`;
  const recordPage =
    recordPageState.identity === recordPageScope ? recordPageState.page : 1;
  const setRecordPage = useCallback(
    (next) => setRecordPageState({ page: next, identity: recordPageScope }),
    [recordPageScope],
  );
  const windowReady = hasResolvedWindow(range, insightWindow);
  const listIdentity = `${generationKey}|${sort}|${issueType}|${page}`;
  const filterIdentity = `${generationKey}|${issueType}`;
  const channelsReady = mainState?.identity === listIdentity;
  const filterReady = mainState?.filterIdentity === filterIdentity;
  const typesReady = typesState?.filterIdentity === filterIdentity;
  const channels = mainState?.items || [];
  const total = channelsReady ? mainState?.total || 0 : 0;
  const types = typesReady ? typesState?.items || [] : [];
  const typesError = typesReady ? typesState?.error || '' : '';
  const coverage = channelsReady ? mainState?.coverage || null : null;
  const error =
    mainFailed?.identity === listIdentity ? mainFailed.message : '';
  const transitioning = (mainLoading || !channelsReady) && channels.length > 0;

  const options = useMemo(
    () => ({ includeOutcome: false, includeStatus: false }),
    [],
  );
  const omitWindow = omitWindowFor(range, insightWindow);

  const channelsParams = useMemo(
    () =>
      makeParams(
        {
          view: 'channels',
          issue_type: issueType,
          sort_by: sort,
          sort_order: 'desc',
          page,
          page_size: PAGE_SIZE,
          ...windowExtra(insightWindow),
        },
        { ...options, omitWindow },
      ),
    [issueType, makeParams, omitWindow, options, page, sort, insightWindow],
  );

  useEffect(() => {
    const controller = new AbortController();
    const identity = listIdentity;
    const filterId = filterIdentity;
    setMainLoading(true);
    setMainFailed(null);
    const load = async () => {
      try {
        const channelsData = await fetchAnalytics(
          '/issues',
          channelsParams,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const captured = captureWindow(channelsData);
        if (captured && !windowRef.current) {
          commitInsightWindow(generationKey, captured);
        }
        setMainState({
          filterIdentity: filterId,
          identity,
          items: channelsData.items || [],
          total: channelsData.total || 0,
          coverage: channelsData.coverage || null,
        });
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setMainFailed({
            identity,
            message: getErrorMessage(loadError, t('加载失败')),
          });
        }
      } finally {
        if (!controller.signal.aborted) setMainLoading(false);
      }
    };
    load();
    return () => controller.abort();
  }, [
    channelsParams,
    commitInsightWindow,
    filterIdentity,
    generationKey,
    listIdentity,
    retryToken,
    t,
  ]);

  // 问题类型分布复用主响应确定的同一实际窗口；独立 effect 避免窗口提交取消主请求链。
  const typesParams = useMemo(
    () =>
      filterReady
        ? makeParams(
            { view: 'types', ...windowExtra(insightWindow) },
            { ...options, omitWindow },
          ).toString()
        : '',
    [filterReady, insightWindow, makeParams, omitWindow, options],
  );

  useEffect(() => {
    if (!filterReady || !windowReady || !typesParams) return undefined;
    const controller = new AbortController();
    const identity = filterIdentity;
    const load = async () => {
      try {
        const data = await fetchAnalytics(
          '/issues',
          new URLSearchParams(typesParams),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setTypesState({
          filterIdentity: identity,
          items: data.items || [],
          error: '',
        });
      } catch (typesLoadError) {
        if (!controller.signal.aborted) {
          setTypesState({
            filterIdentity: identity,
            items: [],
            error: getErrorMessage(typesLoadError, t('加载失败')),
          });
        }
      }
    };
    load();
    return () => controller.abort();
  }, [filterIdentity, filterReady, t, typesParams, typesRetryToken, windowReady]);

  const activeChannel = filterReady
    ? channels.find((item) => item.channel_id === selectedChannelId) ||
      (selectedChannelId === null ? null : channels[0]) ||
      null
    : null;
  const activeChannelId = activeChannel?.channel_id ?? selectedChannelId;

  useEffect(() => {
    if (!activeChannelId || !filterReady || !windowReady) {
      setModels([]);
      setRecords([]);
      setRecordsTotal(0);
      return undefined;
    }
    const controller = new AbortController();
    const load = async () => {
      try {
        const [modelsData, recordsData] = await Promise.all([
          fetchAnalytics(
            '/issues',
            makeParams(
              {
                view: 'models',
                issue_type: issueType,
                channel_ids: activeChannelId,
                page: 1,
                page_size: 100,
                ...windowExtra(insightWindow),
              },
              { ...options, omitWindow },
            ),
            controller.signal,
          ),
          fetchAnalytics(
            '/failures',
            makeParams(
              {
                issue_type: issueType,
                channel_ids: activeChannelId,
                page: recordPage,
                page_size: RECORD_PAGE_SIZE,
                ...windowExtra(insightWindow),
              },
              { ...options, omitWindow },
            ),
            controller.signal,
          ),
        ]);
        if (controller.signal.aborted) return;
        setModels(modelsData.items || []);
        setRecords(recordsData.items || []);
        setRecordsTotal(recordsData.total || 0);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setDetailError(getErrorMessage(loadError, t('加载失败')));
        }
      }
    };
    load();
    return () => controller.abort();
  }, [
    activeChannelId,
    filterReady,
    issueType,
    makeParams,
    omitWindow,
    options,
    recordPage,
    t,
    insightWindow,
    windowReady,
  ]);

  const countRanked = [...channels].sort(
    (left, right) => right.count - left.count,
  );
  const rateRanked = [...channels]
    .filter(
      (item) =>
        !item.low_sample &&
        item.channel_incidence_rate !== null &&
        item.channel_incidence_rate !== undefined,
    )
    .sort(
      (left, right) =>
        right.channel_incidence_rate - left.channel_incidence_rate,
    );
  const lowSample = channels.filter(
    (item) =>
      item.low_sample ||
      item.channel_incidence_rate === null ||
      item.channel_incidence_rate === undefined,
  );
  const topByCount = countRanked[0];
  const topByRate = rateRanked[0];
  const stageCounts = records.reduce((counts, record) => {
    counts[record.error_stage] = (counts[record.error_stage] || 0) + 1;
    return counts;
  }, {});
  const mainStage = Object.entries(stageCounts).sort(
    (left, right) => right[1] - left[1],
  )[0];

  const selectChannel = (channelId) => {
    if (transitioning) return;
    setSelectedChannel({ id: channelId, generation: generationKey });
  };

  if (mainLoading && !channels.length) {
    return (
      <Card bodyStyle={{ padding: 24 }}>
        <Spin tip={t('加载失败分析…')} />
      </Card>
    );
  }
  if (error && !channels.length) {
    return (
      <Card bodyStyle={{ padding: 16 }}>
        <Text type='danger'>{error}</Text>
        <Button
          size='small'
          style={{ marginLeft: 12 }}
          onClick={() => setRetryToken((value) => value + 1)}
        >
          {t('重试')}
        </Button>
      </Card>
    );
  }
  if (!channels.length) {
    return (
      <Card bodyStyle={{ padding: 24 }}>
        <Text type='tertiary'>
          {t('当前筛选没有记录到此类问题。零记录不等于渠道健康。')}
        </Text>
      </Card>
    );
  }

  return (
    <div className='flex flex-col gap-3'>
      {transitioning ? (
        <Notice tone='muted'>
          {t(
            '正在按新筛选重新统计；下方仍是上一筛选的缓存，统计窗口、分页和下钻会在新结果返回后更新。',
          )}
        </Notice>
      ) : null}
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
          <label className='cq-inline-label'>
            {t('问题类型')}
            <Select
              value={issueType}
              onChange={setIssueType}
              style={{ width: 170 }}
              optionList={ISSUE_OPTIONS}
            />
          </label>
          <label className='cq-inline-label'>
            {t('排序')}
            <Select
              value={sort}
              onChange={setSort}
              style={{ width: 150 }}
              optionList={[
                { value: 'count', label: t('问题次数') },
                { value: 'channel_incidence_rate', label: t('渠道发生率') },
                { value: 'last_seen_at', label: t('最近发生') },
              ]}
            />
          </label>
          <Tag>{groupName || t('全部分组')}</Tag>
          <Tag color={coverage?.complete ? 'green' : 'amber'}>
            {coverage?.complete ? t('统计范围内完整') : t('已记录子集')}
          </Tag>
        </div>
        {insightWindow ? (
          <Text type='tertiary' size='small'>
            {t('统计窗口')}：{formatDateTime(insightWindow.start)} –{' '}
            {formatDateTime(insightWindow.end)} ·{' '}
            {t('榜单、模型分布与记录复用同一窗口。')}
          </Text>
        ) : null}
        <div className='cq-conclusion' style={{ marginTop: 8 }}>
          {topByCount ? (
            <p>
              {t('{{channel}} 记录到最多的 {{type}}：{{count}} 次。', {
                channel: topByCount.channel_name || `#${topByCount.channel_id}`,
                type: issueLabel(issueType),
                count: formatInteger(topByCount.count),
              })}
            </p>
          ) : null}
          {topByRate ? (
            <p>
              {t(
                '{{channel}} 的渠道发生率最高：{{rate}}（{{count}} / {{attempts}} 次尝试）。',
                {
                  channel: topByRate.channel_name || `#${topByRate.channel_id}`,
                  rate: formatRatio(topByRate.channel_incidence_rate),
                  count: formatInteger(topByRate.count),
                  attempts: formatInteger(topByRate.attempt_denominator || 0),
                },
              )}
            </p>
          ) : null}
          <p className='text-xs text-[var(--semi-color-text-2)]'>
            {t(
              '次数看影响量，渠道发生率看发生概率；客户端取消等非渠道原因不计为上游故障。',
            )}
          </p>
        </div>
        {typesError ? (
          <div>
            <Text type='danger'>{typesError}</Text>
            <Button
              size='small'
              style={{ marginLeft: 8 }}
              onClick={() => setTypesRetryToken((value) => value + 1)}
            >
              {t('重试')}
            </Button>
          </div>
        ) : null}
        {types.length ? (
          <div style={{ marginTop: 10 }}>
            <Text strong>{t('问题类型分布')}</Text>
            {types.map((item) => (
              <div key={item.issue_type} className='cq-kv'>
                <span>{issueLabel(item.issue_type)}</span>
                <span>{formatInteger(item.count)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </Card>

      <div className='cq-grid-two'>
        <RankingCard
          title={t('{{type}}次数排名', { type: issueLabel(issueType) })}
          items={countRanked}
          metric='count'
          onSelect={selectChannel}
        />
        <RankingCard
          title={t('{{type}}率排名', { type: issueLabel(issueType) })}
          items={rateRanked}
          metric='rate'
          lowSample={lowSample}
          onSelect={selectChannel}
        />
      </div>

      <Card bodyStyle={{ padding: 0 }}>
        <div style={{ padding: 12 }}>
          <Text strong>{t('渠道问题清单')}</Text>
        </div>
        <div className='cq-table-wrap'>
          <table className='cq-table'>
            <thead>
              <tr>
                <th>{t('渠道')}</th>
                <th className='cq-num'>{t('全部尝试')}</th>
                <th className='cq-num'>{t('记录次数')}</th>
                <th className='cq-num'>{t('渠道发生率')}</th>
                <th>{t('最近发生')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {channels.map((item) => (
                <tr
                  key={item.channel_id}
                  className={
                    item.channel_id === activeChannelId
                      ? 'cq-row-selected'
                      : undefined
                  }
                >
                  <td>
                    <Text strong>
                      {item.channel_name || `#${item.channel_id}`}
                    </Text>
                    {item.low_sample ? (
                      <span className='cq-pill'>{t('样本少')}</span>
                    ) : null}
                  </td>
                  <td className='cq-num'>
                    {formatInteger(item.attempt_denominator || 0)}
                  </td>
                  <td className='cq-num'>{formatInteger(item.count)}</td>
                  <td className='cq-num'>
                    {formatRatio(item.channel_incidence_rate)}
                  </td>
                  <td>{formatDateTime(item.last_seen_at)}</td>
                  <td>
                    <Button
                      theme='borderless'
                      size='small'
                      onClick={() => selectChannel(item.channel_id)}
                    >
                      {t('查看模型与记录')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination
          currentPage={page}
          pageSize={PAGE_SIZE}
          total={total}
          onPageChange={(next) => {
            if (channelsReady) setPage(next);
          }}
          showSizeChanger={false}
        />
      </Card>

      {activeChannelId ? (
        <Card className='cq-detail' bodyStyle={{ padding: 16 }}>
          <div className='flex flex-wrap items-start justify-between gap-2'>
            <div>
              <Text strong>
                {activeChannel?.channel_name || `#${activeChannelId}`} ·{' '}
                {issueLabel(issueType)}
              </Text>
              {insightWindow ? (
                <div className='text-xs text-[var(--semi-color-text-2)]'>
                  {formatDateTime(insightWindow.start)} – {formatDateTime(insightWindow.end)}
                </div>
              ) : null}
            </div>
            <Space>
              <Button
                size='small'
                onClick={() => {
                  if (!transitioning) {
                    onDrillChannel(activeChannelId, issueType);
                  }
                }}
              >
                {t('打开错误记录')}
              </Button>
              <Button
                size='small'
                onClick={() => setSelectedChannel(null)}
              >
                {t('收起详情')}
              </Button>
            </Space>
          </div>
          {detailError ? <Text type='danger'>{detailError}</Text> : null}
          <div className='cq-kpis' style={{ marginTop: 10 }}>
            <div>
              <strong>{formatInteger(activeChannel?.count || 0)}</strong>
              <span>{t('记录次数')}</span>
            </div>
            <div>
              <strong>
                {formatRatio(activeChannel?.channel_incidence_rate)}
              </strong>
              <span>{t('渠道发生率')}</span>
            </div>
            <div>
              <strong>
                {formatInteger(activeChannel?.attempt_denominator || 0)}
              </strong>
              <span>{t('全部渠道尝试')}</span>
            </div>
            <div>
              <strong>{formatInteger(models.length)}</strong>
              <span>{t('受影响模型')}</span>
            </div>
          </div>
          <p className='cq-guidance' style={{ marginTop: 10 }}>
            {mainStage
              ? t('记录到的问题主要发生在“{{stage}}”阶段。', {
                  stage: mainStage[0],
                })
              : t('暂未加载到该渠道的明细记录。')}
            {t(' 次数来自已保存失败记录，样本少时不能据此判断渠道健康。')}
          </p>
          <Text strong>{t('模型分布')}</Text>
          <div className='cq-table-wrap'>
            <table className='cq-table'>
              <thead>
                <tr>
                  <th>{t('模型')}</th>
                  <th className='cq-num'>{t('次数')}</th>
                  <th className='cq-num'>{t('占此报错')}</th>
                  <th className='cq-num'>{t('渠道发生率')}</th>
                </tr>
              </thead>
              <tbody>
                {models.map((item) => (
                  <tr key={`${item.model_hash}-${item.model_name}`}>
                    <td>{item.model_name || item.model || '—'}</td>
                    <td className='cq-num'>{formatInteger(item.count)}</td>
                    <td className='cq-num'>{formatRatio(item.error_share)}</td>
                    <td className='cq-num'>
                      {formatRatio(item.channel_incidence_rate)}
                    </td>
                  </tr>
                ))}
                {!models.length ? (
                  <tr>
                    <td colSpan={4}>{t('暂无模型分布。')}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <Text strong>{t('失败记录')}</Text>
          <div className='cq-table-wrap'>
            <table className='cq-table'>
              <thead>
                <tr>
                  <th>{t('时间')}</th>
                  <th>{t('模型')}</th>
                  <th>{t('阶段')}</th>
                  <th>{t('HTTP 状态')}</th>
                  <th>{t('脱敏摘要')}</th>
                  <th>{t('追踪编号')}</th>
                </tr>
              </thead>
              <tbody>
                {records.map((record) => {
                  const status = statusSemantics(
                    record.upstream_status_present,
                    record.upstream_status_code,
                  );
                  return (
                    <tr key={record.event_id}>
                      <td>{formatDateTime(record.created_at)}</td>
                      <td>
                        {record.requested_model || record.upstream_model || '—'}
                      </td>
                      <td>{record.error_stage || '—'}</td>
                      <td title={status.explanation}>{status.label}</td>
                      <td className='cq-wrap'>
                        {record.error_summary || '—'}
                      </td>
                      <td className='cq-code'>
                        {record.request_id || '—'} / #
                        {record.attempt_seq || 1}
                      </td>
                    </tr>
                  );
                })}
                {!records.length ? (
                  <tr>
                    <td colSpan={6}>{t('没有符合条件的失败记录。')}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {recordsTotal > 0 ? (
            <Pagination
              currentPage={recordPage}
              pageSize={RECORD_PAGE_SIZE}
              total={recordsTotal}
              onPageChange={setRecordPage}
              showSizeChanger={false}
            />
          ) : null}
        </Card>
      ) : null}
    </div>
  );
};

const RankingCard = ({ title, items, metric, lowSample, onSelect }) => {
  const { t } = useTranslation();
  const maximum = Math.max(
    1,
    ...items.map((item) =>
      metric === 'count'
        ? item.count
        : (item.channel_incidence_rate || 0) * 100,
    ),
  );
  return (
    <Card bodyStyle={{ padding: 12 }}>
      <Text strong>{title}</Text>
      <div style={{ marginTop: 8 }}>
        {items.map((item) => {
          const value =
            metric === 'count'
              ? item.count
              : (item.channel_incidence_rate || 0) * 100;
          return (
            <button
              key={item.channel_id}
              type='button'
              className='cq-rank-row'
              onClick={() => onSelect(item.channel_id)}
            >
              <span className='cq-rank-label'>
                <strong>
                  {item.channel_name || `#${item.channel_id}`}
                </strong>
                <span>
                  {metric === 'count'
                    ? t('{{count}} 次', {
                        count: formatInteger(item.count),
                      })
                    : `${formatRatio(item.channel_incidence_rate)} · ${formatInteger(item.count)} / ${formatInteger(item.attempt_denominator || 0)}`}
                </span>
              </span>
              <span className='cq-track'>
                <span
                  className={`cq-bar ${metric === 'count' ? '' : 'cq-bar-warn'}`}
                  style={{ width: `${Math.max(2, (value / maximum) * 100)}%` }}
                />
              </span>
            </button>
          );
        })}
      </div>
      {lowSample && lowSample.length ? (
        <div className='cq-low-sample'>
          <Text type='tertiary' size='small'>
            {t('分母少于 30 次尝试，未参与排名：')}
          </Text>
          {lowSample.map((item) => (
            <div key={item.channel_id} className='text-xs'>
              {item.channel_name || `#${item.channel_id}`}：
              {formatInteger(item.count)} /{' '}
              {item.attempt_denominator === null ||
              item.attempt_denominator === undefined
                ? t('分母未知')
                : formatInteger(item.attempt_denominator)}
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  );
};

export default IssuesView;
