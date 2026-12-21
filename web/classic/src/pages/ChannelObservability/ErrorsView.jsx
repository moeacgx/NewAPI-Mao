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
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { Notice, Sparkline } from './insight-visuals';
import {
  ISSUE_OPTIONS,
  captureWindow,
  fetchAnalytics,
  formatRatio,
  hasResolvedWindow,
  insightGenerationKey,
  issueLabel,
  omitWindowFor,
  shortenFingerprint,
  statusSemantics,
  useInsightWindow,
  windowExtra,
} from './insights';
import {
  STAGE_LABELS,
  formatDateTime,
  formatInteger,
  getErrorMessage,
} from './utils';

const { Text } = Typography;
const ERROR_PAGE_SIZE = 12;
const MATRIX_PAGE_SIZE = 24;
const RECORD_PAGE_SIZE = 8;
const CHANNEL_CARD_LIMIT = 6;

const ErrorsView = ({
  makeParams: parentParams,
  queryKey,
  refreshKey,
  range,
  groupName,
}) => {
  const { t } = useTranslation();
  const [focusChannel, focus] = useState('');
  const makeParams = useCallback(
    (extra, options) =>
      parentParams(
        focusChannel ? { ...extra, channel_ids: focusChannel } : extra,
        options,
      ),
    [parentParams, focusChannel],
  );
  const generationKey = useMemo(
    () => insightGenerationKey(queryKey, refreshKey),
    [queryKey, refreshKey],
  );
  const [mode, setMode] = useState('errors');
  const [matrixMetric, setMatrixMetric] = useState('count');
  const [sort, setSort] = useState('count');
  const [issueType, setIssueType] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  // 页码属于完整列表身份；身份一变（含改回旧筛选），渲染期就得到第 1 页。
  const listScope = `${generationKey}|${sort}|${issueType}|${query}|${focusChannel}`;
  const matrixScope = `${generationKey}|${issueType}|${query}|${focusChannel}`;
  const listScopeRef = useRef(listScope);
  const listEpochRef = useRef(0);
  if (listScopeRef.current !== listScope) {
    listScopeRef.current = listScope;
    listEpochRef.current += 1;
  }
  const matrixScopeRef = useRef(matrixScope);
  const matrixEpochRef = useRef(0);
  if (matrixScopeRef.current !== matrixScope) {
    matrixScopeRef.current = matrixScope;
    matrixEpochRef.current += 1;
  }
  const pageScope = `${listScope}|${listEpochRef.current}`;
  const matrixPageScope = `${matrixScope}|${matrixEpochRef.current}`;
  const [pageState, setPageState] = useState({ page: 1, identity: pageScope });
  const [matrixPageState, setMatrixPageState] = useState({
    page: 1,
    identity: matrixPageScope,
  });
  const [insightWindow, commitInsightWindow] = useInsightWindow(generationKey);
  const windowRef = useRef(insightWindow);
  windowRef.current = insightWindow;
  const [mainState, setMainState] = useState(null);
  const [mainFailed, setMainFailed] = useState(null);
  const [matrixState, setMatrixState] = useState(null);
  const [cardState, setCardState] = useState(null);
  const [mainLoading, setMainLoading] = useState(true);
  const [retryToken, setRetryToken] = useState(0);
  const [selected, setSelected] = useState(null);
  const [detailChannel, setDetailChannel] = useState(null);
  const [detailChannels, setDetailChannels] = useState([]);
  const [distribution, setDistribution] = useState({});
  const [distributionTotal, setDistributionTotal] = useState(0);
  const [detailError, setDetailError] = useState('');
  const [trend, setTrend] = useState([]);
  const [records, setRecords] = useState([]);
  const [recordsTotal, setRecordsTotal] = useState(0);
  const [recordPageState, setRecordPageState] = useState({
    page: 1,
    generation: generationKey,
  });
  const [showUnclassified, setShowUnclassified] = useState(false);
  const [unclassified, setUnclassified] = useState([]);
  const [unclassifiedTotal, setUnclassifiedTotal] = useState(0);
  const [unclassifiedPageState, setUnclassifiedPageState] = useState({
    page: 1,
    generation: generationKey,
  });
  const page = pageState.identity === pageScope ? pageState.page : 1;
  const setPage = useCallback(
    (next) => setPageState({ page: next, identity: pageScope }),
    [pageScope],
  );
  const matrixPage =
    matrixPageState.identity === matrixPageScope ? matrixPageState.page : 1;
  const setMatrixPage = useCallback(
    (next) => setMatrixPageState({ page: next, identity: matrixPageScope }),
    [matrixPageScope],
  );
  const recordPage =
    recordPageState.generation === generationKey ? recordPageState.page : 1;
  const setRecordPage = useCallback(
    (next) => setRecordPageState({ page: next, generation: generationKey }),
    [generationKey],
  );
  const unclassifiedPage =
    unclassifiedPageState.generation === generationKey
      ? unclassifiedPageState.page
      : 1;
  const setUnclassifiedPage = useCallback(
    (next) =>
      setUnclassifiedPageState({ page: next, generation: generationKey }),
    [generationKey],
  );
  const activeSelected =
    selected && selected.generation === generationKey ? selected : null;
  const windowReady =
    !!insightWindow && hasResolvedWindow(range, insightWindow);
  const listIdentity = `${listScope}|${page}`;
  const filterIdentity = matrixScope;
  const matrixIdentity = `${matrixScope}|${matrixPage}`;
  const errorsReady = mainState?.identity === listIdentity;
  const filterReady = mainState?.filterIdentity === filterIdentity;
  const matrixReady = matrixState?.identity === matrixIdentity;
  const [cardOffset, setCardOffset] = useState({});
  const cardPage = cardOffset.scope === matrixIdentity ? cardOffset.page : 1;
  const cardIdentity = JSON.stringify([matrixIdentity, cardPage, mode]);
  const cardsReady = cardState?.identity === cardIdentity;
  const errors = mainState?.items || [];
  const errorsTotal = errorsReady ? mainState?.total || 0 : 0;
  const matrixCells = matrixReady ? matrixState?.cells || [] : [];
  const matrixTotal = matrixReady ? matrixState?.total || 0 : 0;
  const matrixError = matrixReady ? matrixState?.error || '' : '';
  const channelCards = cardsReady ? cardState?.cards || [] : [];
  const cardError = cardsReady ? cardState?.error || '' : '';
  const distributionKey = JSON.stringify([
    generationKey,
    activeSelected?.fingerprint,
  ]);
  const distributionPage =
    distribution.key === distributionKey ? distribution.page : 1;
  const coverage =
    (errorsReady ? mainState?.coverage : null) ||
    (matrixReady ? matrixState?.coverage : null) ||
    null;
  const error = mainFailed?.identity === listIdentity ? mainFailed.message : '';
  const transitioning = (mainLoading || !errorsReady) && errors.length > 0;

  const omitWindow = omitWindowFor(range, insightWindow);
  const options = useMemo(
    () => ({ includeOutcome: false, includeStatus: false, omitWindow }),
    [omitWindow],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [search]);

  const errorsParams = useMemo(
    () =>
      makeParams(
        {
          view: 'errors',
          sort_by: sort === 'count' ? 'count' : 'last_seen_at',
          sort_order: 'desc',
          issue_type: issueType || undefined,
          q: query || undefined,
          page,
          page_size: ERROR_PAGE_SIZE,
          ...windowExtra(insightWindow),
        },
        options,
      ),
    [issueType, makeParams, options, page, query, sort, insightWindow],
  );
  const matrixParams = useMemo(
    () =>
      makeParams(
        {
          view: 'matrix',
          issue_type: issueType || undefined,
          q: query || undefined,
          page: matrixPage,
          page_size: MATRIX_PAGE_SIZE,
          ...windowExtra(insightWindow),
        },
        options,
      ),
    [issueType, makeParams, matrixPage, options, query, insightWindow],
  );

  useEffect(() => {
    const controller = new AbortController();
    const identity = listIdentity;
    const filterId = filterIdentity;
    setMainLoading(true);
    setMainFailed(null);
    const load = async () => {
      try {
        const data = await fetchAnalytics(
          '/errors',
          errorsParams,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const captured = captureWindow(data);
        if (captured && !windowRef.current) {
          commitInsightWindow(generationKey, captured);
        }
        setMainState({
          filterIdentity: filterId,
          identity,
          items: data.items || [],
          total: data.total || 0,
          coverage: data.coverage || null,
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
    commitInsightWindow,
    errorsParams,
    filterIdentity,
    generationKey,
    listIdentity,
    retryToken,
    t,
  ]);

  const loadedIds = useMemo(() => {
    if (!matrixReady) return [];
    const ids = new Set();
    (matrixState?.cells || []).forEach(
      (cell) => cell.channel_id && ids.add(cell.channel_id),
    );
    return [...ids];
  }, [matrixReady, matrixState]);
  const matrixChannelIds = useMemo(
    () =>
      loadedIds.slice(
        (cardPage - 1) * CHANNEL_CARD_LIMIT,
        cardPage * CHANNEL_CARD_LIMIT,
      ),
    [loadedIds, cardPage],
  );

  useEffect(() => {
    if (!filterReady || !windowReady) return undefined;
    const controller = new AbortController();
    const identity = matrixIdentity;
    const load = async () => {
      try {
        const data = await fetchAnalytics(
          '/errors',
          matrixParams,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setMatrixState({
          identity,
          cells: data.matrix || data.items || [],
          total: data.matrix_axis?.total || 0,
          coverage: data.coverage || null,
          error: '',
        });
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setMatrixState({
            identity,
            cells: [],
            total: 0,
            coverage: null,
            error: getErrorMessage(loadError, t('加载失败')),
          });
        }
      }
    };
    load();
    return () => controller.abort();
  }, [matrixIdentity, filterReady, matrixParams, t, windowReady]);

  useEffect(() => {
    if (!matrixReady || !windowReady) return undefined;
    const ids = matrixChannelIds;
    if (!ids.length) {
      setCardState({ identity: cardIdentity, cards: [], error: '' });
      return undefined;
    }
    const controller = new AbortController();
    const identity = cardIdentity;
    const load = async () => {
      try {
        const results = await Promise.all(
          ids.map((channelId) =>
            fetchAnalytics(
              '/errors',
              makeParams(
                {
                  view: 'errors',
                  channel_ids: channelId,
                  page: 1,
                  page_size: 8,
                  issue_type: issueType || undefined,
                  q: query || undefined,
                  ...windowExtra(insightWindow),
                },
                options,
              ),
              controller.signal,
            ),
          ),
        );
        if (controller.signal.aborted) return;
        setCardState({
          identity,
          error: '',
          cards: results.map((data, index) => ({
            channelId: ids[index],
            total: data.total,
            complete: data.coverage?.complete,
            items: data.items || [],
          })),
        });
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setCardState({
            identity,
            cards: [],
            error: getErrorMessage(loadError, t('加载失败')),
          });
        }
      }
    };
    load();
    return () => controller.abort();
  }, [
    cardIdentity,
    insightWindow,
    issueType,
    makeParams,
    matrixChannelIds,
    matrixReady,
    options,
    query,
    t,
    windowReady,
  ]);

  useEffect(() => {
    if (!activeSelected || !filterReady || !windowReady) {
      setDetailChannels([]);
      setTrend([]);
      setDetailError('');
      return undefined;
    }
    const controller = new AbortController();
    const load = async () => {
      try {
        setDetailChannels([]);
        setDetailError('');
        const [channelsData, trendData] = await Promise.all([
          fetchAnalytics(
            '/errors',
            makeParams(
              {
                view: 'channels',
                fingerprint: activeSelected.fingerprint,
                page: distributionPage,
                page_size: 100,
                ...windowExtra(insightWindow),
              },
              options,
            ),
            controller.signal,
          ),
          fetchAnalytics(
            '/error-trend',
            makeParams(
              {
                fingerprint: activeSelected.fingerprint,
                ...windowExtra(insightWindow),
              },
              options,
            ),
            controller.signal,
          ),
        ]);
        if (controller.signal.aborted) return;
        setDetailChannels(channelsData.items || []);
        setDistributionTotal(channelsData.total);
        setTrend(trendData.points || []);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setDetailError(getErrorMessage(loadError, t('加载失败')));
        }
      }
    };
    load();
    return () => controller.abort();
  }, [
    distributionPage,
    activeSelected,
    filterReady,
    insightWindow,
    makeParams,
    options,
    t,
    windowReady,
  ]);

  useEffect(() => {
    if (!activeSelected || !filterReady || !windowReady) {
      setRecords([]);
      setRecordsTotal(0);
      return undefined;
    }
    const controller = new AbortController();
    const load = async () => {
      try {
        const data = await fetchAnalytics(
          '/failures',
          makeParams(
            {
              fingerprint: activeSelected.fingerprint,
              channel_ids: detailChannel || undefined,
              page: recordPage,
              page_size: RECORD_PAGE_SIZE,
              ...windowExtra(insightWindow),
            },
            options,
          ),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setRecords(data.items || []);
        setRecordsTotal(data.total || 0);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setDetailError(getErrorMessage(loadError, t('加载失败')));
        }
      }
    };
    load();
    return () => controller.abort();
  }, [
    activeSelected,
    detailChannel,
    filterReady,
    insightWindow,
    makeParams,
    options,
    recordPage,
    t,
    windowReady,
  ]);

  useEffect(() => {
    if (!showUnclassified || !filterReady || !windowReady) return undefined;
    const controller = new AbortController();
    const load = async () => {
      try {
        const data = await fetchAnalytics(
          '/failures',
          makeParams(
            {
              classification: 'unclassified',
              page: unclassifiedPage,
              page_size: RECORD_PAGE_SIZE,
              ...windowExtra(insightWindow),
            },
            options,
          ),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setUnclassified(data.items || []);
        setUnclassifiedTotal(data.total || 0);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setDetailError(getErrorMessage(loadError, t('加载失败')));
        }
      }
    };
    load();
    return () => controller.abort();
  }, [
    filterReady,
    insightWindow,
    makeParams,
    options,
    showUnclassified,
    t,
    unclassifiedPage,
    windowReady,
  ]);

  const fingerprints = [
    ...new Set(matrixCells.map((cell) => cell.fingerprint)),
  ];
  const matrixChannels = [
    ...new Map(
      matrixCells
        .filter((cell) => cell.channel_id)
        .map((cell) => [
          cell.channel_id,
          cell.channel_name || `#${cell.channel_id}`,
        ]),
    ).entries(),
  ];
  const cellLookup = new Map(
    matrixCells.map((cell) => [`${cell.fingerprint}:${cell.channel_id}`, cell]),
  );
  const matrixPages = Math.max(1, Math.ceil(matrixTotal / MATRIX_PAGE_SIZE));
  const summary =
    activeSelected?.seed ||
    detailChannels.find((row) => row.channel_id === detailChannel);

  const openError = (fingerprint, seed, channelId = null) => {
    if (transitioning) return;
    setSelected({ fingerprint, seed, generation: generationKey });
    setDetailChannel(channelId);
    setRecordPage(1);
  };

  if (mainLoading && !errors.length && !matrixCells.length) {
    return (
      <Card bodyStyle={{ padding: 24 }}>
        <Spin tip={t('加载错误统计…')} />
      </Card>
    );
  }
  if (error && !errors.length && !matrixCells.length) {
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
  if (!errors.length && !matrixCells.length && !errorsReady && !matrixReady) {
    return (
      <Card bodyStyle={{ padding: 24 }}>
        <Text type='tertiary'>
          {t('当前筛选没有记录到报错。零记录不等于已证明渠道可靠。')}
        </Text>
      </Card>
    );
  }

  return (
    <div className='flex flex-col gap-3'>
      {focusChannel && (
        <Button
          onClick={() => {
            focus('');
            setSelected(null);
          }}
        >
          #{focusChannel} · {t('Back')}
        </Button>
      )}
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
          <Input
            value={search}
            onChange={setSearch}
            placeholder={t('搜索脱敏摘要或错误码')}
            style={{ width: 240 }}
          />
          <Select
            value={issueType || 'all'}
            onChange={(value) => setIssueType(value === 'all' ? '' : value)}
            style={{ width: 170 }}
            optionList={[
              { value: 'all', label: t('全部问题类型') },
              ...ISSUE_OPTIONS.map((option) => ({
                ...option,
                label: t(option.label),
              })),
            ]}
          />
          <Tag>{groupName || t('全部分组')}</Tag>
          <Tag color={coverage?.complete ? 'green' : 'amber'}>
            {coverage?.complete ? t('统计范围内完整') : t('已记录子集')}
          </Tag>
          <ButtonGroup>
            <Button
              theme={mode === 'errors' ? 'solid' : 'light'}
              type={mode === 'errors' ? 'primary' : 'tertiary'}
              onClick={() => setMode('errors')}
            >
              {t('按报错查渠道')}
            </Button>
            <Button
              theme={mode === 'channels' ? 'solid' : 'light'}
              type={mode === 'channels' ? 'primary' : 'tertiary'}
              onClick={() => setMode('channels')}
            >
              {t('按渠道看报错')}
            </Button>
          </ButtonGroup>
        </div>
        {insightWindow ? (
          <Text type='tertiary' size='small'>
            {t('统计窗口')}：{formatDateTime(insightWindow.start)} –{' '}
            {formatDateTime(insightWindow.end)} ·{' '}
            {t('矩阵、趋势与明细复用同一窗口。')}
          </Text>
        ) : null}
        <div className='cq-conclusion' style={{ marginTop: 8 }}>
          <div className='cq-coverage-grid'>
            <div>
              <span>{t('记录到的失败')}</span>
              <strong>
                {formatInteger(coverage?.recorded_failure_count || 0)}
              </strong>
            </div>
            <div>
              <span>{t('终态失败')}</span>
              <strong>
                {coverage?.terminal_failure_count === null ||
                coverage?.terminal_failure_count === undefined
                  ? '—'
                  : formatInteger(coverage.terminal_failure_count)}
              </strong>
            </div>
            <div>
              <span>{t('已分类记录')}</span>
              <strong>
                {coverage?.classified_failure_count === null ||
                coverage?.classified_failure_count === undefined
                  ? '—'
                  : formatInteger(coverage.classified_failure_count)}
              </strong>
            </div>
            <div>
              <span>{t('覆盖')}</span>
              <strong>{formatRatio(coverage?.coverage_rate)}</strong>
            </div>
          </div>
          <p className='text-xs text-[var(--semi-color-text-2)]'>
            {t(
              '次数来自已保存失败记录；覆盖不全时精确全量比例显示“暂不可计算”，不填 0，也不当作渠道健康。',
            )}
          </p>
        </div>
      </Card>

      {mode === 'errors' ? (
        <>
          <Card bodyStyle={{ padding: 0 }}>
            <div
              style={{ padding: 12 }}
              className='flex flex-wrap items-center justify-between gap-2'
            >
              <Text strong>{t('报错 × 渠道')}</Text>
              <ButtonGroup>
                <Button
                  theme={matrixMetric === 'count' ? 'solid' : 'light'}
                  type={matrixMetric === 'count' ? 'primary' : 'tertiary'}
                  onClick={() => setMatrixMetric('count')}
                >
                  {t('出现次数')}
                </Button>
                <Button
                  theme={matrixMetric === 'share' ? 'solid' : 'light'}
                  type={matrixMetric === 'share' ? 'primary' : 'tertiary'}
                  onClick={() => setMatrixMetric('share')}
                >
                  {t('占该报错')}
                </Button>
              </ButtonGroup>
            </div>
            {!matrixReady && (mainLoading || filterReady) ? (
              <div style={{ padding: 16 }}>
                <Text type='tertiary'>{t('正在按当前窗口加载矩阵…')}</Text>
              </div>
            ) : null}
            {matrixError ? (
              <div style={{ padding: 16 }}>
                <Text type='danger'>{matrixError}</Text>
              </div>
            ) : null}
            {matrixCells.length ? (
              <div className='cq-table-wrap'>
                <table className='cq-table cq-matrix'>
                  <thead>
                    <tr>
                      <th>{t('具体报错')}</th>
                      {matrixChannels.map(([channelId, name]) => (
                        <th key={channelId} className='cq-num'>
                          {name}
                        </th>
                      ))}
                      <th className='cq-num'>{t('合计')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fingerprints.map((fingerprint) => {
                      const rowCells = matrixCells.filter(
                        (cell) => cell.fingerprint === fingerprint,
                      );
                      const seed = rowCells[0];
                      const total = seed?.error_denominator;
                      return (
                        <tr key={fingerprint}>
                          <td>
                            <button
                              type='button'
                              className='cq-link'
                              onClick={() => openError(fingerprint, seed)}
                            >
                              {seed?.error_summary ||
                                seed?.error_code ||
                                t('记录到的报错')}
                            </button>
                            <div className='cq-code'>
                              {seed?.error_code || '—'} ·{' '}
                              {shortenFingerprint(fingerprint)}
                            </div>
                          </td>
                          {matrixChannels.map(([channelId]) => {
                            const cell = cellLookup.get(
                              `${fingerprint}:${channelId}`,
                            );
                            if (!cell) {
                              return (
                                <td
                                  key={channelId}
                                  className='cq-num cq-cell-missing'
                                >
                                  <span className='cq-cell'>
                                    <strong>{t('未加载')}</strong>
                                    <small>{t('未知')}</small>
                                  </span>
                                </td>
                              );
                            }
                            const share =
                              cell.error_denominator &&
                              cell.error_denominator > 0
                                ? cell.count / cell.error_denominator
                                : null;
                            return (
                              <td key={channelId} className='cq-num'>
                                <button
                                  type='button'
                                  className='cq-cell'
                                  onClick={() => openError(fingerprint, seed)}
                                >
                                  <strong>
                                    {matrixMetric === 'count'
                                      ? `${formatInteger(cell.count)} 次`
                                      : formatRatio(share)}
                                  </strong>
                                  <small>
                                    {matrixMetric === 'count'
                                      ? formatRatio(share)
                                      : `${cell.count} / ${cell.error_denominator ?? '—'}`}
                                  </small>
                                </button>
                              </td>
                            );
                          })}
                          <td className='cq-num'>
                            {total == null ? '—' : formatInteger(total)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ padding: 16 }}>
                <Text type='tertiary'>
                  {t('当前筛选未采集到报错。未返回的格子不代表没有错误。')}
                </Text>
              </div>
            )}
            <div className='cq-pager'>
              <span className='text-xs text-[var(--semi-color-text-2)]'>
                {t('已加载 {{loaded}} / {{total}} 个矩阵单元', {
                  loaded: matrixCells.length,
                  total: matrixTotal,
                })}
              </span>
              <Space>
                <Button
                  size='small'
                  disabled={!matrixReady || matrixPage <= 1}
                  onClick={() => {
                    if (matrixReady) setMatrixPage(Math.max(1, matrixPage - 1));
                  }}
                >
                  {t('上一页')}
                </Button>
                <Button
                  size='small'
                  disabled={!matrixReady || matrixPage >= matrixPages}
                  onClick={() => {
                    if (matrixReady) setMatrixPage(matrixPage + 1);
                  }}
                >
                  {t('下一页')}
                </Button>
              </Space>
            </div>
          </Card>

          <div className='flex flex-wrap items-center justify-between gap-2'>
            <Text strong>{t('出现过的具体报错')}</Text>
            <Select
              value={sort}
              onChange={setSort}
              style={{ width: 140 }}
              optionList={[
                { value: 'count', label: t('次数最多') },
                { value: 'recent', label: t('最近发生') },
              ]}
            />
          </div>
          <div className='cq-cards'>
            {errors.map((item) => {
              const status = statusSemantics(
                item.upstream_status_present,
                item.upstream_status_code,
              );
              return (
                <article key={item.fingerprint} className='cq-card'>
                  <div className='cq-card-head'>
                    <div style={{ minWidth: 0 }}>
                      <h3>{item.error_summary || item.error_code}</h3>
                      <p className='cq-code'>
                        {item.error_code || '—'} ·{' '}
                        {shortenFingerprint(item.fingerprint)}
                      </p>
                    </div>
                    <Tag>{t(issueLabel(item.issue_type))}</Tag>
                  </div>
                  <div className='cq-error-stat'>
                    <strong>{formatInteger(item.count)}</strong>
                    <span>{t('次')}</span>
                    <span className='text-xs text-[var(--semi-color-text-2)]'>
                      {t('占全部失败')} {formatRatio(item.failure_share)}
                    </span>
                  </div>
                  <p className='cq-sub'>
                    {status.label} · {status.explanation}
                  </p>
                  <div className='cq-card-foot'>
                    <span>
                      {t('首次')} {formatDateTime(item.first_seen_at)} ·{' '}
                      {t('最近')} {formatDateTime(item.last_seen_at)}
                    </span>
                    <Button
                      theme='borderless'
                      size='small'
                      onClick={() => openError(item.fingerprint, item)}
                    >
                      {t('渠道分布与记录')}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
          <Pagination
            currentPage={page}
            pageSize={ERROR_PAGE_SIZE}
            total={errorsTotal}
            onPageChange={(next) => {
              if (errorsReady) setPage(next);
            }}
            showSizeChanger={false}
          />
        </>
      ) : (
        <>
          <Text type='tertiary' size='small'>
            {t(
              '每张卡片一条渠道。比例以该渠道全部尝试为分母；客户端原因不计为上游故障。',
            )}
          </Text>
          {cardError ? <Text type='danger'>{cardError}</Text> : null}
          {matrixTotal > MATRIX_PAGE_SIZE && (
            <Pagination
              currentPage={matrixPage}
              pageSize={MATRIX_PAGE_SIZE}
              total={matrixTotal}
              onPageChange={setMatrixPage}
              showSizeChanger={false}
            />
          )}
          {loadedIds.length > CHANNEL_CARD_LIMIT && (
            <Pagination
              currentPage={cardPage}
              pageSize={CHANNEL_CARD_LIMIT}
              total={loadedIds.length}
              onPageChange={(page) =>
                setCardOffset({ scope: matrixIdentity, page })
              }
              showSizeChanger={false}
            />
          )}
          <div className='cq-cards'>
            {channelCards.map(({ channelId, items, total, complete }) => {
              const first = items[0];
              const attempts = first?.attempt_denominator ?? null;
              const recorded = items.reduce(
                (sum, item) => sum + (item.count || 0),
                0,
              );
              return (
                <article key={channelId} className='cq-card'>
                  <div className='cq-card-head'>
                    <div>
                      <h3>{first?.channel_name || `#${channelId}`}</h3>
                      <p className='text-xs text-[var(--semi-color-text-2)]'>
                        {t('{{count}} 种报错', {
                          count: `${items.length}/${total}`,
                        })}
                      </p>
                    </div>
                    <Tag
                      color={
                        attempts !== null && attempts < 30 ? 'amber' : 'blue'
                      }
                    >
                      {attempts !== null && attempts < 30
                        ? t('样本不足')
                        : t('{{count}} 次尝试', { count: attempts ?? '—' })}
                    </Tag>
                  </div>
                  <div className='cq-error-stat'>
                    <strong>
                      {formatRatio(
                        attempts &&
                          complete &&
                          total === items.length &&
                          !first?.low_sample
                          ? recorded / attempts
                          : null,
                      )}
                    </strong>
                    <span>{t('记录到的错误率')}</span>
                  </div>
                  <p className='cq-sub'>
                    {t('{{recorded}} 次记录 / {{attempts}} 次渠道尝试', {
                      recorded,
                      attempts: attempts ?? '—',
                    })}
                  </p>
                  {items.map((item) => (
                    <div className='cq-kv' key={item.fingerprint}>
                      <span>
                        {item.error_summary || item.error_code}
                        <small>{t(issueLabel(item.issue_type))}</small>
                      </span>
                      <button
                        type='button'
                        className='cq-link'
                        onClick={() =>
                          openError(item.fingerprint, item, channelId)
                        }
                      >
                        {item.count} ·{' '}
                        {formatRatio(item.channel_incidence_rate)}
                      </button>
                    </div>
                  ))}
                  <div className='cq-card-foot'>
                    <span>{t('这张卡片不给渠道打分。')}</span>
                    <Button
                      theme='borderless'
                      size='small'
                      onClick={() => {
                        if (!transitioning) {
                          focus(String(channelId));
                          setMode('errors');
                          setSelected(null);
                        }
                      }}
                    >
                      {t('Error statistics')}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {activeSelected && !transitioning ? (
        <Card className='cq-detail' bodyStyle={{ padding: 16 }}>
          <div className='flex flex-wrap items-start justify-between gap-2'>
            <div style={{ minWidth: 0 }}>
              <Text strong>
                {summary?.error_summary ||
                  summary?.error_code ||
                  t('记录到的报错')}
              </Text>
              <div className='cq-code'>
                {summary?.error_code || '—'} ·{' '}
                {shortenFingerprint(activeSelected.fingerprint)}
              </div>
            </div>
            <Space>
              {detailChannel ? (
                <Button size='small' onClick={() => setDetailChannel(null)}>
                  {t('查看全部渠道')}
                </Button>
              ) : null}
              <Button size='small' onClick={() => setSelected(null)}>
                {t('收起详情')}
              </Button>
            </Space>
          </div>
          {detailError ? <Text type='danger'>{detailError}</Text> : null}
          <div className='cq-detail-grid' style={{ marginTop: 10 }}>
            <div>
              <span>{t('记录次数')}</span>
              <strong>{summary ? formatInteger(summary.count) : '—'}</strong>
            </div>
            <div>
              <span>{t('占全部失败')}</span>
              <strong>
                {formatRatio(summary?.failure_share)}{' '}
                <small>{summary?.failure_denominator ?? '—'}</small>
              </strong>
            </div>
            <div>
              <span>{t('占此报错')}</span>
              <strong>
                {formatRatio(summary?.error_share)}{' '}
                <small>{summary?.error_denominator ?? '—'}</small>
              </strong>
            </div>
            <div>
              <span>{t('出现渠道')}</span>
              <strong>{formatInteger(distributionTotal)}</strong>
            </div>
          </div>
          <p className='cq-guidance' style={{ marginTop: 10 }}>
            {t(
              '该记录是排查证据，不代表已确认根因；比例为“—”表示分母无法证明或最新数据仍在统计。',
            )}
          </p>
          <Text strong>{t('当前窗口趋势')}</Text>
          {trend.length ? (
            <Sparkline
              values={trend.map((point) => point.count)}
              label={t('报错次数趋势')}
            />
          ) : (
            <Text type='tertiary' size='small'>
              {t('当前窗口没有趋势点。')}
            </Text>
          )}
          <Text strong>{t('出现在哪些渠道')}</Text>
          <div className='cq-table-wrap'>
            <table className='cq-table'>
              <thead>
                <tr>
                  <th>{t('渠道')}</th>
                  <th className='cq-num'>{t('次数')}</th>
                  <th className='cq-num'>{t('占此报错')}</th>
                  <th className='cq-num'>{t('全部尝试')}</th>
                  <th className='cq-num'>{t('渠道发生率')}</th>
                  <th>{t('首次 / 最近')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {detailChannels.map((row) => (
                  <tr
                    key={row.channel_id}
                    className={
                      row.channel_id === detailChannel
                        ? 'cq-row-selected'
                        : undefined
                    }
                  >
                    <td>{row.channel_name || `#${row.channel_id}`}</td>
                    <td className='cq-num'>{formatInteger(row.count)}</td>
                    <td className='cq-num'>{formatRatio(row.error_share)}</td>
                    <td className='cq-num'>{row.attempt_denominator ?? '—'}</td>
                    <td className='cq-num'>
                      {formatRatio(row.channel_incidence_rate)}
                    </td>
                    <td>
                      {formatDateTime(row.first_seen_at)} /{' '}
                      {formatDateTime(row.last_seen_at)}
                    </td>
                    <td>
                      <Button
                        theme='borderless'
                        size='small'
                        onClick={() => {
                          setDetailChannel(row.channel_id);
                          setRecordPage(1);
                        }}
                      >
                        {t('查看记录')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {distributionTotal > 100 && (
            <Pagination
              currentPage={distributionPage}
              pageSize={100}
              total={distributionTotal}
              showSizeChanger={false}
              onPageChange={(page) =>
                setDistribution({ key: distributionKey, page })
              }
            />
          )}
          <Text strong>{t('发生记录')}</Text>
          <div className='cq-table-wrap'>
            <table className='cq-table'>
              <thead>
                <tr>
                  <th>{t('时间')}</th>
                  <th>{t('渠道 / 模型')}</th>
                  <th>{t('状态 / 阶段')}</th>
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
                        {record.channel_name || `#${record.channel_id}`}
                        <br />
                        <small>
                          {record.requested_model || record.upstream_model}
                        </small>
                      </td>
                      <td title={status.explanation}>
                        {status.label}
                        <br />
                        <small>
                          {t(STAGE_LABELS[record.error_stage] || '未知阶段')}
                        </small>
                      </td>
                      <td className='cq-wrap'>{record.error_summary || '—'}</td>
                      <td className='cq-code'>
                        {record.request_id || '—'} / #{record.attempt_seq || 1}
                      </td>
                    </tr>
                  );
                })}
                {!records.length ? (
                  <tr>
                    <td colSpan={5}>{t('没有符合条件的记录。')}</td>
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

      <Card bodyStyle={{ padding: 12 }}>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div>
            <Text strong>{t('历史未分类失败')}</Text>
            <div className='text-xs text-[var(--semi-color-text-2)]'>
              {t('没有指纹的旧记录单独保留，不能当作已知错误类型。')}
            </div>
          </div>
          <Button
            size='small'
            onClick={() => {
              setShowUnclassified(!showUnclassified);
              setUnclassifiedPage(1);
            }}
          >
            {showUnclassified ? t('收起记录') : t('查看记录')}
          </Button>
        </div>
        {showUnclassified ? (
          <>
            <div className='cq-table-wrap'>
              <table className='cq-table'>
                <thead>
                  <tr>
                    <th>{t('时间')}</th>
                    <th>{t('渠道 / 模型')}</th>
                    <th>{t('结果')}</th>
                    <th>{t('脱敏摘要')}</th>
                    <th>{t('追踪编号')}</th>
                  </tr>
                </thead>
                <tbody>
                  {unclassified.map((record) => (
                    <tr key={record.event_id}>
                      <td>{formatDateTime(record.created_at)}</td>
                      <td>
                        {record.channel_name || `#${record.channel_id}`}
                        <br />
                        <small>
                          {record.requested_model || record.upstream_model}
                        </small>
                      </td>
                      <td>{record.outcome || '—'}</td>
                      <td className='cq-wrap'>{record.error_summary || '—'}</td>
                      <td className='cq-code'>{record.request_id || '—'}</td>
                    </tr>
                  ))}
                  {!unclassified.length ? (
                    <tr>
                      <td colSpan={5}>{t('没有历史未分类记录。')}</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {unclassifiedTotal > 0 ? (
              <Pagination
                currentPage={unclassifiedPage}
                pageSize={RECORD_PAGE_SIZE}
                total={unclassifiedTotal}
                onPageChange={setUnclassifiedPage}
                showSizeChanger={false}
              />
            ) : null}
          </>
        ) : null}
      </Card>
    </div>
  );
};

export default ErrorsView;
