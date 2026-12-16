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
  Banner,
  Button,
  Card,
  Checkbox,
  Input,
  Select,
  Table,
  Toast,
  Typography,
} from '@douyinfe/semi-ui';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { API } from '../../helpers';

const { Text, Title } = Typography;

const fallbackConfig = {
  enabled: false,
  model_dimension: 'requested',
  output_speed_red_yellow: 10,
  output_speed_yellow_green: 25,
  output_speed_green_deep: 50,
  ttft_deep_green_seconds: 1,
  ttft_green_yellow_seconds: 2,
  ttft_yellow_red_seconds: 5,
  alert_output_speed_below: 10,
  alert_ttft_above_seconds: 2,
  alert_window_minutes: 5,
  alert_sustain_minutes: 10,
  alert_minimum_samples: 5,
  alert_cooldown_minutes: 30,
  scopes: [{ type: 'all' }],
};

const boundsValid = (values) =>
  values.every(
    (value) => Number.isFinite(Number(value)) && Number(value) >= 0,
  ) &&
  Number(values[0]) < Number(values[1]) &&
  Number(values[1]) < Number(values[2]);

function metricTone(value, kind, config, enough, reliable) {
  if (value === null || value === undefined || !enough || !reliable)
    return 'unknown';
  if (kind === 'speed') {
    if (value < config.output_speed_red_yellow) return 'red';
    if (value < config.output_speed_yellow_green) return 'yellow';
    if (value < config.output_speed_green_deep) return 'green';
    return 'deep-green';
  }
  const seconds = value / 1000;
  if (seconds < config.ttft_deep_green_seconds) return 'deep-green';
  if (seconds < config.ttft_green_yellow_seconds) return 'green';
  if (seconds < config.ttft_yellow_red_seconds) return 'yellow';
  return 'red';
}

const SpeedMonitorView = ({ onConfigSaved }) => {
  const { t } = useTranslation();
  const [config, setConfig] = useState(fallbackConfig);
  const [data, setData] = useState(null);
  const [options, setOptions] = useState({
    groups: [],
    channels: [],
    models: [],
  });
  const [scopeType, setScopeType] = useState('all');
  const [groupId, setGroupId] = useState('');
  const [modelHash, setModelHash] = useState('');
  const [channelId, setChannelId] = useState('');
  const [filterModel, setFilterModel] = useState('');
  const [filterChannel, setFilterChannel] = useState('');
  const changeGroup = (value) => {
    setGroupId(String(value || ''));
    setModelHash('');
    setChannelId('');
    setFilterModel('');
    setFilterChannel('');
    setPage(1);
    setOptionPage(1);
  };
  const [modelQuery, setModelQuery] = useState('');
  const [tick, setTick] = useState(0);
  const snapshot = useRef({ key: '', end: 0 });
  const [page, setPage] = useState(1);
  const [configError, setConfigError] = useState('');
  const [optionPage, setOptionPage] = useState(1);
  const [optionTotal, setOptionTotal] = useState(0);
  useEffect(() => {
    if (page !== 1) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), 60000);
    return () => window.clearInterval(timer);
  }, [page]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [optionError, setOptionError] = useState('');
  const [scopes, setScopes] = useState([{ type: 'all' }]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const configResponse = await API.get(
          '/api/channel-analytics/speed-monitor/config',
        );
        if (!configResponse.data?.data) throw new Error(t('加载失败'));
        if (!active) return;
        const nextConfig = configResponse.data?.data || fallbackConfig;
        setConfig(nextConfig);
        setScopes(nextConfig.scopes ?? []);
        setError('');
      } catch (loadError) {
        if (active)
          setConfigError(
            loadError?.response?.data?.message ||
              loadError?.message ||
              t('加载失败'),
          );
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [t]);

  useEffect(() => {
    let active = true;
    if (!config.revision) return;
    setLoading(true);
    setData(null);
    const params = {
      page,
      page_size: 100,
      model_dimension: config.model_dimension,
    };
    if (filterModel) params.model_hash = filterModel;
    if (filterChannel) params.channel_id = filterChannel;
    if (groupId) params.group_id = Number(groupId);
    if (modelQuery.trim()) params.q = modelQuery.trim();
    const key = JSON.stringify([
      tick,
      config.model_dimension,
      config.revision,
      groupId,
      filterModel,
      filterChannel,
      modelQuery,
    ]);
    if (snapshot.current.key === key) params.window_end = snapshot.current.end;
    API.get('/api/channel-analytics/speed-monitor', { params })
      .then((response) => {
        if (!active) return;
        if (response.data?.success === false)
          throw new Error(response.data?.message || t('加载失败'));
        if (response.data?.data?.config?.revision !== config.revision)
          throw new Error(t('加载失败'));
        snapshot.current = { key, end: response.data.data.window_end };
        setData(response.data.data);
        setError('');
      })
      .catch((loadError) => {
        if (active)
          setError(
            loadError?.response?.data?.message ||
              loadError?.message ||
              t('加载失败'),
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    page,
    groupId,
    modelQuery,
    filterModel,
    filterChannel,
    tick,
    config.revision,
    config.model_dimension,
    t,
  ]);

  useEffect(() => {
    let active = true;
    const params = {
      model_dimension: config.model_dimension,
      q: modelQuery,
      page: optionPage,
      page_size: 100,
    };
    if (groupId) params.group_id = groupId;
    API.get('/api/channel-analytics/speed-monitor/options', {
      params,
    })
      .then((response) => {
        if (!active) return;
        setOptionTotal(response.data?.data?.total || 0);
        setOptions(
          response.data?.data || { groups: [], channels: [], models: [] },
        );
        setOptionError('');
      })
      .catch((loadError) => {
        if (active)
          setOptionError(loadError?.response?.data?.message || t('加载失败'));
      });
    return () => {
      active = false;
    };
  }, [groupId, optionPage, modelQuery, config.model_dimension, t]);

  const addScope = () => {
    let next = null;
    if (scopeType === 'all') next = { type: 'all' };
    const group = options.groups.find((item) => String(item.id) === groupId);
    if (scopeType === 'group' && group)
      next = { type: 'group', group_id: group.id, group_name: group.name };
    if (scopeType === 'model' && group) {
      const model = options.models.find(
        (item) => item.model_hash === modelHash,
      );
      if (model)
        next = {
          type: 'model',
          group_id: group.id,
          group_name: group.name,
          model_dimension: config.model_dimension,
          model_hash: model.model_hash,
          model_name: model.model_name,
        };
    }
    if (scopeType === 'channel' && group) {
      const channel = options.channels.find(
        (item) => String(item.id) === channelId,
      );
      if (channel)
        next = {
          type: 'channel',
          group_id: group.id,
          group_name: group.name,
          channel_id: channel.id,
          channel_name: channel.name,
        };
    }
    if (!next) return;
    if (next.type === 'all') setScopes([next]);
    else
      setScopes((current) =>
        current.some((scope) => JSON.stringify(scope) === JSON.stringify(next))
          ? current
          : [...current.filter((scope) => scope.type !== 'all'), next],
      );
  };

  const save = async () => {
    if (
      !config.bucket_seconds ||
      (config.alert_window_minutes * 60) % config.bucket_seconds !== 0
    ) {
      Toast.error(
        t('Window must be a multiple of {{seconds}} seconds', {
          seconds: config.bucket_seconds,
        }),
      );
      return;
    }
    if (
      !boundsValid([
        config.output_speed_red_yellow,
        config.output_speed_yellow_green,
        config.output_speed_green_deep,
      ]) ||
      !boundsValid([
        config.ttft_deep_green_seconds,
        config.ttft_green_yellow_seconds,
        config.ttft_yellow_red_seconds,
      ]) ||
      ![config.alert_output_speed_below, config.alert_ttft_above_seconds].every(
        (value) => Number.isFinite(value) && value >= 0,
      ) ||
      !scopes.length ||
      scopes.some(
        (scope) =>
          scope.type === 'model' &&
          scope.model_dimension !== config.model_dimension,
      ) ||
      ![
        config.alert_window_minutes,
        config.alert_sustain_minutes,
        config.alert_minimum_samples,
        config.alert_cooldown_minutes,
      ].every((n) => Number.isInteger(n) && n > 0) ||
      config.alert_window_minutes > 1440 ||
      config.alert_sustain_minutes > 10080 ||
      config.alert_minimum_samples > 100000 ||
      config.alert_cooldown_minutes > 10080
    ) {
      Toast.error(t('请检查阈值和监控范围'));
      return;
    }
    setSaving(true);
    try {
      const response = await API.put(
        '/api/channel-analytics/speed-monitor/config',
        { ...config, scopes },
      );
      if (response.data?.success === false)
        throw new Error(response.data.message || t('保存失败'));
      const saved = response.data?.data;
      if (!saved) throw new Error(t('保存失败'));
      setPage(1);
      setConfig(saved);
      setScopes(saved.scopes || scopes);
      snapshot.current = { key: '', end: 0 };
      onConfigSaved?.();
      Toast.success(t('渠道速度监控设置已保存'));
    } catch (saveError) {
      Toast.error(
        saveError?.response?.data?.message ||
          saveError?.message ||
          t('保存失败'),
      );
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    {
      title: t('分组 / 渠道'),
      dataIndex: 'channel_name',
      render: (_, row) => (
        <div>
          <Text strong>{row.channel_name || `#${row.channel_id}`}</Text>
          <div className='text-xs'>
            {row.group_name} · #{row.channel_id}
          </div>
        </div>
      ),
    },
    {
      title: t('模型'),
      dataIndex: 'model_name',
      render: (_, row) => (
        <div>
          {row.model_name}
          <div className='text-xs'>{row.stream ? t('流式') : t('非流式')}</div>
        </div>
      ),
    },
    {
      title: t('首字等待'),
      dataIndex: 'avg_ttft_ms',
      render: (_, row) => {
        const tone = metricTone(
          row.avg_ttft_ms,
          'ttft',
          config,
          row.ttft_sample_sufficient,
          data?.reliable,
        );
        const label = {
          unknown: Number.isFinite(row.avg_ttft_ms)
            ? t('Reference only')
            : t('No first-token timing'),
          red: t('首字很慢'),
          yellow: t('需要关注'),
          green: t('良好'),
          'deep-green': t('很快'),
        }[tone];
        return (
          <div className={`csm-value csm-${tone}`}>
            {row.stream
              ? row.avg_ttft_ms == null
                ? '—'
                : `${(row.avg_ttft_ms / 1000).toFixed(2)} s`
              : t('非流式不采集真实首字')}
            {row.stream && (
              <div className='csm-sub'>
                {label} ·{' '}
                {t('{{count}} 个有效样本', { count: row.ttft_sample_count })}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: t('输出速度'),
      dataIndex: 'stream_tps',
      render: (_, row) => {
        const value = row.stream ? row.stream_tps : row.nonstream_tps;
        const tone = metricTone(
          value,
          'speed',
          config,
          row.speed_sample_sufficient,
          data?.reliable,
        );
        const label = {
          unknown: Number.isFinite(value)
            ? t('Reference only')
            : t('No paired generation timing'),
          red: t('很慢'),
          yellow: t('需要关注'),
          green: t('良好'),
          'deep-green': t('很快'),
        }[tone];
        return (
          <div>
            <div className={`csm-value csm-${tone}`}>
              {value == null
                ? '—'
                : `${Number(value).toFixed(1)} ${row.stream ? 'token/s' : t('token/s · end-to-end')}`}
            </div>
            <div className='csm-bar'>
              <span
                className={`csm-bar-fill csm-${tone}`}
                style={{
                  width:
                    value == null
                      ? 0
                      : `${Math.max(2, Math.min(100, (Number(value) / Math.max(config.output_speed_green_deep * 1.5, 1)) * 100))}%`,
                }}
              />
            </div>
            <div className='csm-sub'>
              {label} ·{' '}
              {t('{{count}} 个生成样本', {
                count: row.generation_sample_count,
              })}
            </div>
          </div>
        );
      },
    },
    {
      title: t('窗口样本'),
      dataIndex: 'generation_sample_count',
      render: (_, row) => (
        <div>
          {t('生成 {{samples}} / {{candidates}}', {
            samples: row.generation_sample_count,
            candidates: row.generation_candidate_count,
          })}
          <div className='text-xs'>
            {t('首字 {{count}}', { count: row.ttft_sample_count })}
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className='csm-root space-y-4'>
      {configError || error ? (
        <Banner type='danger' description={configError || error} />
      ) : null}
      {optionError && <Banner type='warning' description={optionError} />}
      <Card className='csm-module' title={t('渠道速度与首字等待')}>
        <Text type='tertiary'>
          {t(
            '首字延迟与生成阶段速度独立统计；缺失、低样本或过期数据不会显示为健康。',
          )}
        </Text>
        <div className='csm-filters'>
          <label>
            {t('分组')}
            <Select
              showClear
              value={groupId || undefined}
              onChange={changeGroup}
              optionList={options.groups.map((g) => ({
                value: String(g.id),
                label: g.name,
              }))}
            />
          </label>
          <label>
            {t('模型维度')}
            <Select
              value={config.model_dimension}
              onChange={(model_dimension) => {
                changeGroup(groupId);
                setConfig((c) => ({ ...c, model_dimension }));
              }}
              optionList={[
                { value: 'requested', label: t('请求模型') },
                { value: 'upstream', label: t('上游模型') },
              ]}
            />
          </label>
          {groupId && (
            <label>
              {t('模型')}
              <Select
                showClear
                value={filterModel || undefined}
                onChange={(value) => {
                  setFilterModel(value || '');
                  setPage(1);
                }}
                optionList={options.models.map((m) => ({
                  value: m.model_hash,
                  label: m.model_name,
                }))}
              />
            </label>
          )}
          <label>
            {t('渠道')}
            <Select
              showClear
              value={filterChannel || undefined}
              onChange={(value) => {
                setFilterChannel(value || '');
                setPage(1);
              }}
              optionList={options.channels.map((c) => ({
                value: c.id,
                label: c.name,
              }))}
            />
          </label>
          {groupId && optionTotal > 100 && (
            <div className='csm-pagination'>
              <Button
                disabled={optionPage <= 1}
                onClick={() => {
                  setModelHash('');
                  setFilterModel('');
                  setPage(1);
                  setOptionPage((p) => p - 1);
                }}
              >
                {t('上一页')}
              </Button>
              <span>
                {t('模型')} · {optionPage} /{' '}
                {Math.max(1, Math.ceil(optionTotal / 100))}
              </span>
              <Button
                disabled={optionPage * 100 >= optionTotal}
                onClick={() => {
                  setModelHash('');
                  setFilterModel('');
                  setPage(1);
                  setOptionPage((p) => p + 1);
                }}
              >
                {t('下一页')}
              </Button>
            </div>
          )}
          <Input
            value={modelQuery}
            onChange={(v) => {
              setModelHash('');
              setFilterModel('');
              setModelQuery(v);
              setPage(1);
              setOptionPage(1);
            }}
            placeholder={t('搜索模型、渠道或编号')}
          />
        </div>
        <div className='csm-window'>
          {t('统计窗口')}：
          {data?.window_start
            ? new Date(data.window_start * 1000).toLocaleString()
            : '—'}{' '}
          –{' '}
          {data?.window_end
            ? new Date(data.window_end * 1000).toLocaleString()
            : '—'}{' '}
          · {t('数据更新时间')}：
          {data?.updated_at
            ? new Date(data.updated_at * 1000).toLocaleString()
            : '—'}
        </div>
        {!error && !configError && (
          <Table
            columns={columns}
            dataSource={data?.items || []}
            rowKey={(row) =>
              `${row.group}-${row.model_hash}-${row.channel_id}-${row.stream}`
            }
            loading={loading}
            pagination={false}
            scroll={{ x: 900 }}
            empty={
              <div className='p-8 text-center'>
                {t('当前窗口没有可用的速度样本')}
              </div>
            }
          />
        )}
        <div className='mt-3 flex items-center justify-between'>
          <Button
            size='small'
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            {t('上一页')}
          </Button>
          <Text type='tertiary'>
            {t('第 {{page}} 页 · 共 {{total}} 行', {
              page,
              total: data?.total || 0,
            })}
          </Text>
          <Button
            size='small'
            disabled={page * 100 >= (data?.total || 0)}
            onClick={() => setPage((value) => value + 1)}
          >
            {t('下一页')}
          </Button>
        </div>
      </Card>
      {config.can_edit ? (
        <Card className='csm-module' title={t('速度监控设置')}>
          <Text type='tertiary'>
            {t('颜色分界与告警门槛分开；系统只监控并通知，不改变渠道或路由。')}
          </Text>
          <div className='mt-3'>
            <Checkbox
              checked={config.enabled}
              onChange={(event) => {
                const enabled = event.target.checked;
                setConfig((current) => ({ ...current, enabled }));
              }}
            >
              {t('启用持续速度告警')}
            </Checkbox>
          </div>
          <div className='csm-config-block'>
            <Title heading={6}>{t('输出速度颜色分界 · token/s')}</Title>
            <div className='csm-number-grid'>
              {[
                ['output_speed_red_yellow', '红 / 黄'],
                ['output_speed_yellow_green', '黄 / 绿'],
                ['output_speed_green_deep', '绿 / 深绿'],
              ].map(([key, label]) => (
                <label key={key}>
                  <Text>{t(label)}</Text>
                  <Input
                    type='number'
                    min={0}
                    value={Number.isFinite(config[key]) ? config[key] : ''}
                    onChange={(value) => {
                      const raw = String(value);
                      setConfig((current) => ({
                        ...current,
                        [key]: raw.trim() ? Number(raw) : Number.NaN,
                      }));
                    }}
                  />
                </label>
              ))}
            </div>
          </div>
          <div className='csm-config-block'>
            <Title heading={6}>{t('首字等待颜色分界 · 秒')}</Title>
            <div className='csm-number-grid'>
              {[
                ['ttft_deep_green_seconds', '深绿 / 绿'],
                ['ttft_green_yellow_seconds', '绿 / 黄'],
                ['ttft_yellow_red_seconds', '黄 / 红'],
              ].map(([key, label]) => (
                <label key={key}>
                  <Text>{t(label)}</Text>
                  <Input
                    type='number'
                    min={0}
                    value={Number.isFinite(config[key]) ? config[key] : ''}
                    onChange={(value) => {
                      const raw = String(value);
                      setConfig((current) => ({
                        ...current,
                        [key]: raw.trim() ? Number(raw) : Number.NaN,
                      }));
                    }}
                  />
                </label>
              ))}
            </div>
          </div>
          <div className='csm-config-block'>
            <Title heading={6}>{t('告警条件')}</Title>
            <div className='csm-number-grid'>
              {[
                ['alert_output_speed_below', '输出低于 token/s'],
                ['alert_ttft_above_seconds', '首字高于秒'],
                ['alert_window_minutes', '平均窗口分钟'],
                ['alert_sustain_minutes', '持续分钟'],
                ['alert_minimum_samples', '最少样本'],
                ['alert_cooldown_minutes', '重复冷却分钟'],
              ].map(([key, label]) => (
                <label key={key}>
                  <Text>{t(label)}</Text>
                  <Input
                    type='number'
                    min={0}
                    value={Number.isFinite(config[key]) ? config[key] : ''}
                    onChange={(value) => {
                      const raw = String(value);
                      setConfig((current) => ({
                        ...current,
                        [key]: raw.trim() ? Number(raw) : Number.NaN,
                      }));
                    }}
                  />
                </label>
              ))}
            </div>
          </div>
          <div className='csm-config-block'>
            <Title heading={6}>{t('监控范围')}</Title>
            <div className='csm-number-grid'>
              <label>
                <Text>{t('范围类型')}</Text>
                <Select
                  value={scopeType}
                  onChange={setScopeType}
                  optionList={[
                    { value: 'all', label: t('全部') },
                    { value: 'group', label: t('分组') },
                    { value: 'model', label: t('分组内模型') },
                    { value: 'channel', label: t('分组内渠道') },
                  ]}
                />
              </label>
              <label>
                <Text>{t('分组')}</Text>
                <Select
                  value={groupId || undefined}
                  onChange={changeGroup}
                  optionList={(options.groups || []).map((group) => ({
                    value: String(group.id),
                    label: group.name,
                  }))}
                />
              </label>
              {scopeType === 'model' ? (
                <label>
                  <Text>{t('模型')}</Text>
                  <Select
                    value={modelHash || undefined}
                    onChange={setModelHash}
                    optionList={(options.models || []).map((item) => ({
                      value: item.model_hash,
                      label: item.model_name,
                    }))}
                  />
                </label>
              ) : null}
              {scopeType === 'channel' ? (
                <label>
                  <Text>{t('渠道')}</Text>
                  <Select
                    value={channelId || undefined}
                    onChange={(value) => setChannelId(String(value || ''))}
                    optionList={(options.channels || []).map((item) => ({
                      value: String(item.id),
                      label: item.name,
                    }))}
                  />
                </label>
              ) : null}
              <Button size='small' onClick={addScope}>
                {t('添加范围')}
              </Button>
            </div>
            <ul className='csm-scope-list'>
              {scopes.map((scope, index) => (
                <li
                  key={`${scope.type}-${scope.group_id}-${scope.model_hash}-${scope.channel_id}`}
                >
                  {scope.type === 'all'
                    ? t('全部分组')
                    : `${scope.group_name || t('Unknown')} · ${scope.type === 'group' ? t('全部渠道和模型') : scope.type === 'model' ? scope.model_name : scope.channel_name}`}
                  <Button
                    size='small'
                    theme='borderless'
                    onClick={() =>
                      setScopes((current) =>
                        current.filter((_, i) => i !== index),
                      )
                    }
                  >
                    {t('移除')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
          <Button type='primary' loading={saving} onClick={save}>
            {t('保存速度监控设置')}
          </Button>
        </Card>
      ) : null}
    </div>
  );
};

export default SpeedMonitorView;
