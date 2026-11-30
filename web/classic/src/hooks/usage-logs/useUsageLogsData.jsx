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

import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@douyinfe/semi-ui';
import {
  API,
  getTodayStartTimestamp,
  isAdmin,
  showError,
  showSuccess,
  timestamp2string,
  renderQuota,
  renderNumber,
  getLogOther,
  getLogSkillUsage,
  describeLogSkillUsage,
  copy,
  renderClaudeLogContent,
  renderLogContent,
  renderAudioModelPrice,
  renderClaudeModelPrice,
  renderModelPrice,
  renderTieredModelPrice,
  renderTaskBillingProcess,
} from '../../helpers';
import { ITEMS_PER_PAGE } from '../../constants';
import { useTableCompactMode } from '../common/useTableCompactMode';
import ParamOverrideEntry from '../../components/table/usage-logs/components/ParamOverrideEntry';
import { buildChannelAffinityUsageCacheTarget } from '../../components/table/usage-logs/modals/channel-affinity-usage-cache';
import {
  getLoginLogDetailItems,
  LOG_TYPE_LOGIN,
} from '../../components/table/usage-logs/login-log-presenter';

export const useLogsData = () => {
  const { t } = useTranslation();

  // Define column keys for selection
  const COLUMN_KEYS = {
    TIME: 'time',
    CHANNEL: 'channel',
    USERNAME: 'username',
    TOKEN: 'token',
    GROUP: 'group',
    TYPE: 'type',
    MODEL: 'model',
    UPSTREAM_RESPONSE_MODEL: 'upstream_response_model',
    USE_TIME: 'use_time',
    PROMPT: 'prompt',
    COMPLETION: 'completion',
    COST: 'cost',
    RETRY: 'retry',
    IP: 'ip',
    DETAILS: 'details',
  };

  // Basic state
  const [logs, setLogs] = useState([]);
  const [expandData, setExpandData] = useState({});
  const [showStat, setShowStat] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingStat, setLoadingStat] = useState(false);
  const [activePage, setActivePage] = useState(1);
  const [logCount, setLogCount] = useState(0);
  const [pageSize, setPageSize] = useState(ITEMS_PER_PAGE);
  const [logType, setLogType] = useState(0);
  const [activeRequestSubject, setActiveRequestSubject] = useState(null);
  const querySequence = useRef(0);
  const statSequence = useRef(0);
  const statQuery = useRef(null);

  // User and admin
  const isAdminUser = isAdmin();
  // Role-specific storage key to prevent different roles from overwriting each other
  const STORAGE_KEY = isAdminUser
    ? 'logs-table-columns-admin'
    : 'logs-table-columns-user';
  const BILLING_DISPLAY_MODE_STORAGE_KEY = isAdminUser
    ? 'logs-billing-display-mode-admin'
    : 'logs-billing-display-mode-user';

  // Statistics state
  const [stat, setStat] = useState({
    quota: 0,
    token: 0,
  });

  // Form state
  const [formApi, setFormApi] = useState(null);
  let now = new Date();
  const formInitValues = {
    username: '',
    userSearchType: 'username',
    token_name: '',
    model_name: '',
    channel: '',
    group: '',
    request_id: '',
    dateRange: [
      timestamp2string(getTodayStartTimestamp()),
      timestamp2string(now.getTime() / 1000 + 3600),
    ],
    logType: '0',
  };

  // Get default column visibility based on user role
  const getDefaultColumnVisibility = () => {
    return {
      [COLUMN_KEYS.TIME]: true,
      [COLUMN_KEYS.CHANNEL]: isAdminUser,
      [COLUMN_KEYS.USERNAME]: isAdminUser,
      [COLUMN_KEYS.TOKEN]: true,
      [COLUMN_KEYS.GROUP]: true,
      [COLUMN_KEYS.TYPE]: true,
      [COLUMN_KEYS.MODEL]: true,
      [COLUMN_KEYS.UPSTREAM_RESPONSE_MODEL]: isAdminUser,
      [COLUMN_KEYS.USE_TIME]: true,
      [COLUMN_KEYS.PROMPT]: true,
      [COLUMN_KEYS.COMPLETION]: true,
      [COLUMN_KEYS.COST]: true,
      [COLUMN_KEYS.RETRY]: isAdminUser,
      [COLUMN_KEYS.IP]: true,
      [COLUMN_KEYS.DETAILS]: true,
    };
  };

  const getInitialVisibleColumns = () => {
    const defaults = getDefaultColumnVisibility();
    const savedColumns = localStorage.getItem(STORAGE_KEY);

    if (!savedColumns) {
      return defaults;
    }

    try {
      const parsed = JSON.parse(savedColumns);
      const merged = { ...defaults, ...parsed };

      if (!isAdminUser) {
        merged[COLUMN_KEYS.CHANNEL] = false;
        merged[COLUMN_KEYS.USERNAME] = false;
        merged[COLUMN_KEYS.RETRY] = false;
        merged[COLUMN_KEYS.UPSTREAM_RESPONSE_MODEL] = false;
      }

      return merged;
    } catch (e) {
      console.error('Failed to parse saved column preferences', e);
      return defaults;
    }
  };

  const getInitialBillingDisplayMode = () => {
    const savedMode = localStorage.getItem(BILLING_DISPLAY_MODE_STORAGE_KEY);
    if (savedMode === 'price' || savedMode === 'ratio') {
      return savedMode;
    }
    return localStorage.getItem('quota_display_type') === 'TOKENS'
      ? 'ratio'
      : 'price';
  };

  // Column visibility state
  const [visibleColumns, setVisibleColumns] = useState(
    getInitialVisibleColumns,
  );
  const [showColumnSelector, setShowColumnSelector] = useState(false);
  const [billingDisplayMode, setBillingDisplayMode] = useState(
    getInitialBillingDisplayMode,
  );

  // Compact mode
  const [compactMode, setCompactMode] = useTableCompactMode('logs');

  // User info modal state
  const [showUserInfo, setShowUserInfoModal] = useState(false);
  const [userInfoData, setUserInfoData] = useState(null);

  // Channel affinity usage cache stats modal state (admin only)
  const [
    showChannelAffinityUsageCacheModal,
    setShowChannelAffinityUsageCacheModal,
  ] = useState(false);
  const [channelAffinityUsageCacheTarget, setChannelAffinityUsageCacheTarget] =
    useState(null);
  const [showParamOverrideModal, setShowParamOverrideModal] = useState(false);
  const [paramOverrideTarget, setParamOverrideTarget] = useState(null);
  const [showExportModal, setShowExportModal] = useState(false);

  // Initialize default column visibility
  const initDefaultColumns = () => {
    const defaults = getDefaultColumnVisibility();
    setVisibleColumns(defaults);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(defaults));
  };

  // Handle column visibility change
  const handleColumnVisibilityChange = (columnKey, checked) => {
    const updatedColumns = { ...visibleColumns, [columnKey]: checked };
    setVisibleColumns(updatedColumns);
  };

  // Handle "Select All" checkbox
  const handleSelectAll = (checked) => {
    const allKeys = Object.keys(COLUMN_KEYS).map((key) => COLUMN_KEYS[key]);
    const updatedColumns = {};

    allKeys.forEach((key) => {
      if (
        (key === COLUMN_KEYS.CHANNEL ||
          key === COLUMN_KEYS.USERNAME ||
          key === COLUMN_KEYS.RETRY ||
          key === COLUMN_KEYS.UPSTREAM_RESPONSE_MODEL) &&
        !isAdminUser
      ) {
        updatedColumns[key] = false;
      } else {
        updatedColumns[key] = checked;
      }
    });

    setVisibleColumns(updatedColumns);
  };

  // Persist column settings to the role-specific STORAGE_KEY
  useEffect(() => {
    if (Object.keys(visibleColumns).length > 0) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(visibleColumns));
    }
  }, [visibleColumns]);

  useEffect(() => {
    localStorage.setItem(BILLING_DISPLAY_MODE_STORAGE_KEY, billingDisplayMode);
  }, [BILLING_DISPLAY_MODE_STORAGE_KEY, billingDisplayMode]);

  // 获取表单值的辅助函数，确保所有值都是字符串
  const getFormValues = () => {
    const formValues = formApi ? formApi.getValues() : {};

    let start_timestamp = timestamp2string(getTodayStartTimestamp());
    let end_timestamp = timestamp2string(now.getTime() / 1000 + 3600);

    if (
      formValues.dateRange &&
      Array.isArray(formValues.dateRange) &&
      formValues.dateRange.length === 2
    ) {
      start_timestamp = formValues.dateRange[0];
      end_timestamp = formValues.dateRange[1];
    }

    return {
      username: formValues.username || '',
      userSearchType: formValues.userSearchType || 'username',
      token_name: formValues.token_name || '',
      model_name: formValues.model_name || '',
      start_timestamp,
      end_timestamp,
      channel: formValues.channel || '',
      group: formValues.group || '',
      // “技能”是类型菜单的虚拟项：提交为 type=0 + skill=used，不把非数值发给后端。
      skill: formValues.logType === 'skill' ? 'used' : '',
      request_id: formValues.request_id || '',
      logType:
        formValues.logType && formValues.logType !== 'skill'
          ? parseInt(formValues.logType)
          : 0,
    };
  };

  // Statistics functions
  const getLogSelfStat = async (values) => {
    const {
      token_name,
      model_name,
      start_timestamp,
      end_timestamp,
      group,
      skill,
      logType: formLogType,
    } = values;
    const currentLogType = formLogType !== undefined ? formLogType : logType;
    const params = {
      type: currentLogType,
      token_name,
      model_name,
      start_timestamp: Date.parse(start_timestamp) / 1000,
      end_timestamp: Date.parse(end_timestamp) / 1000,
      group,
      ...(skill ? { skill } : {}),
    };
    const res = await API.get('/api/log/self/stat', { params });
    return res.data;
  };

  const getLogStat = async (values) => {
    const {
      username,
      userSearchType,
      token_name,
      model_name,
      start_timestamp,
      end_timestamp,
      channel,
      group,
      skill,
      logType: formLogType,
    } = values;
    const currentLogType = formLogType !== undefined ? formLogType : logType;
    const userFilter =
      username === '' || userSearchType !== 'id'
        ? { username }
        : { user_id: username };
    const params = {
      type: currentLogType,
      ...userFilter,
      token_name,
      model_name,
      start_timestamp: Date.parse(start_timestamp) / 1000,
      end_timestamp: Date.parse(end_timestamp) / 1000,
      channel,
      group,
      ...(skill ? { skill } : {}),
    };
    const res = await API.get('/api/log/stat', { params });
    return res.data;
  };

  const handleEyeClick = async (
    values = getFormValues(),
    submittedQuery = querySequence.current,
  ) => {
    const requestSequence = ++statSequence.current;
    setLoadingStat(true);
    try {
      const { success, message, data } = await (isAdminUser
        ? getLogStat(values)
        : getLogSelfStat(values));
      if (
        submittedQuery !== querySequence.current ||
        requestSequence !== statSequence.current
      ) {
        return false;
      }
      if (success) {
        statQuery.current = values;
        setStat(data);
        setShowStat(true);
      } else {
        showError(message);
      }
      return success;
    } catch {
      // API 拦截器负责展示请求错误；这里仅确保后续查询不会被 loading 锁住。
      return false;
    } finally {
      if (requestSequence === statSequence.current) setLoadingStat(false);
    }
  };

  // User info function
  const showUserInfoFunc = async (userId) => {
    if (!isAdminUser) {
      return;
    }
    const res = await API.get(`/api/user/${userId}`);
    const { success, message, data } = res.data;
    if (success) {
      setUserInfoData(data);
      setShowUserInfoModal(true);
    } else {
      showError(message);
    }
  };

  const openChannelAffinityUsageCacheModal = (affinity) => {
    setChannelAffinityUsageCacheTarget(
      buildChannelAffinityUsageCacheTarget(affinity),
    );
    setShowChannelAffinityUsageCacheModal(true);
  };

  const openParamOverrideModal = (log, other) => {
    const lines = Array.isArray(other?.po) ? other.po.filter(Boolean) : [];
    if (lines.length === 0) {
      return;
    }
    setParamOverrideTarget({
      lines,
      modelName: log?.model_name || '',
      requestId: log?.request_id || '',
      requestPath: other?.request_path || '',
    });
    setShowParamOverrideModal(true);
  };

  // Format logs data
  const setLogsFormat = (logs) => {
    const requestConversionDisplayValue = (conversionChain) => {
      const chain = Array.isArray(conversionChain)
        ? conversionChain.filter(Boolean)
        : [];
      if (chain.length <= 1) {
        return t('原生格式');
      }
      return `${chain.join(' -> ')}`;
    };

    let expandDatesLocal = {};
    for (let i = 0; i < logs.length; i++) {
      logs[i].timestamp2string = timestamp2string(logs[i].created_at);
      logs[i].key = logs[i].id;
      let other = getLogOther(logs[i].other);
      let expandDataLocal = [];

      if (
        isAdminUser &&
        (logs[i].type === 0 || logs[i].type === 2 || logs[i].type === 6)
      ) {
        expandDataLocal.push({
          key: t('渠道信息'),
          value: `${logs[i].channel} - ${logs[i].channel_name || '[未知]'}`,
        });
      }
      if (logs[i].request_id) {
        expandDataLocal.push({
          key: t('Request ID'),
          value: logs[i].request_id,
        });
      }
      if (logs[i].type === LOG_TYPE_LOGIN) {
        expandDataLocal.push(...getLoginLogDetailItems(logs[i], other, t));
      }
      if (other?.ws || other?.audio) {
        expandDataLocal.push({
          key: t('语音输入'),
          value: other.audio_input,
        });
        expandDataLocal.push({
          key: t('语音输出'),
          value: other.audio_output,
        });
        expandDataLocal.push({
          key: t('文字输入'),
          value: other.text_input,
        });
        expandDataLocal.push({
          key: t('文字输出'),
          value: other.text_output,
        });
      }
      if (other?.cache_tokens > 0) {
        expandDataLocal.push({
          key: t('缓存 Tokens'),
          value: other.cache_tokens,
        });
      }
      if (other?.cache_creation_tokens > 0) {
        expandDataLocal.push({
          key: t('缓存创建 Tokens'),
          value: other.cache_creation_tokens,
        });
      }
      if (other?.image_output_count > 0) {
        expandDataLocal.push({
          key: t('输出图片'),
          value: `${other.image_output_count} ${t('张图片')}`,
        });
      }
      if (other?.image_token_usage_synthetic) {
        expandDataLocal.push({
          key: t('计费标记'),
          value: t('图片接口未返回 tokens，已按可交付图片数生成占位 tokens'),
        });
      }
      if (other?.task_submit_time) {
        expandDataLocal.push({
          key: t('任务提交时间'),
          value: timestamp2string(other.task_submit_time),
        });
      }
      if (other?.task_start_time) {
        expandDataLocal.push({
          key: t('任务开始时间'),
          value: timestamp2string(other.task_start_time),
        });
      }
      if (other?.task_finish_time) {
        expandDataLocal.push({
          key: t('任务结束时间'),
          value: timestamp2string(other.task_finish_time),
        });
      }
      [
        { field: 'billing_resolution', label: t('计费分辨率') },
        { field: 'billing_quality', label: t('计费质量') },
        {
          field: 'billing_variant_price_status',
          label: t('规格价格状态'),
        },
      ].forEach(({ field, label }) => {
        const value = other?.[field];
        if (value !== undefined && value !== null && value !== '') {
          expandDataLocal.push({
            key: label,
            value,
          });
        }
      });
      if (logs[i].type === 2) {
        if (other?.billing_mode !== 'tiered_expr') {
          expandDataLocal.push({
            key: t('日志详情'),
            value: other?.claude
              ? renderClaudeLogContent({
                  ...other,
                  displayMode: billingDisplayMode,
                })
              : renderLogContent({ ...other, displayMode: billingDisplayMode }),
          });
        }
        if (logs[i]?.content) {
          expandDataLocal.push({
            key: t('其他详情'),
            value: logs[i].content,
          });
        }
        if (isAdminUser && other?.reject_reason) {
          expandDataLocal.push({
            key: t('拦截原因'),
            value: other.reject_reason,
          });
        }
      }
      if (logs[i].type === 2) {
        let modelMapped =
          other?.is_model_mapped &&
          other?.upstream_model_name &&
          other?.upstream_model_name !== '';
        if (modelMapped) {
          expandDataLocal.push({
            key: t('请求并计费模型'),
            value: logs[i].model_name,
          });
          expandDataLocal.push({
            key: t('实际模型'),
            value: other.upstream_model_name,
          });
        }
        if (isAdminUser && other?.upstream_response_model_name) {
          expandDataLocal.push({
            key: t('上游模型'),
            value: other.upstream_response_model_name,
          });
        }

        const isViolationFeeLog =
          other?.violation_fee === true ||
          Boolean(other?.violation_fee_code) ||
          Boolean(other?.violation_fee_marker);

        let content = '';
        if (!isViolationFeeLog && other?.billing_mode !== 'tiered_expr') {
          const logOpts = {
            ...other,
            prompt_tokens: logs[i].prompt_tokens,
            completion_tokens: logs[i].completion_tokens,
            quota: logs[i].quota,
            displayMode: billingDisplayMode,
          };
          const isTaskLog = other?.is_task === true || other?.task_id != null;
          const isRouteFormula =
            other?.billing_mode === 'route_formula' ||
            other?.billing_route_price_status === 'formula';
          const hasVariantBillingDetails = [
            other?.billing_resolution,
            other?.billing_quality,
            other?.billing_variant_price_status,
          ].some(
            (value) => value !== undefined && value !== null && value !== '',
          );
          if (isRouteFormula || hasVariantBillingDetails) {
            content = renderModelPrice(logOpts);
          } else if (isTaskLog && other?.model_price === -1) {
            content = renderTaskBillingProcess(other, logs[i].content);
          } else if (other?.ws || other?.audio) {
            content = renderAudioModelPrice(logOpts);
          } else if (other?.claude) {
            content = renderClaudeModelPrice(logOpts);
          } else {
            content = renderModelPrice(logOpts);
          }
          expandDataLocal.push({
            key: t('计费过程'),
            value: content,
          });
        }
        if (other?.reasoning_effort) {
          expandDataLocal.push({
            key: t('Reasoning Effort'),
            value: other.reasoning_effort,
          });
        }
        if (other?.billing_mode === 'tiered_expr' && other?.expr_b64) {
          expandDataLocal.push({
            key: t('计费过程'),
            value: renderTieredModelPrice({
              ...other,
              prompt_tokens: logs[i].prompt_tokens,
              completion_tokens: logs[i].completion_tokens,
              displayMode: billingDisplayMode,
            }),
          });
        }
      }
      const skillUsage = getLogSkillUsage(other);
      if (skillUsage) {
        const skillText = describeLogSkillUsage(skillUsage, t);
        expandDataLocal.push({
          key: t('技能'),
          value: (
            <div style={{ lineHeight: 1.6 }}>
              {[skillText.label, ...skillText.lines].map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
          ),
        });
      }
      if (isAdminUser && other?.upstream_error) {
        expandDataLocal.push({
          key: t('上游原始错误'),
          value: (
            <div
              style={{
                maxWidth: 600,
                whiteSpace: 'pre-line',
                wordBreak: 'break-word',
                lineHeight: 1.6,
              }}
            >
              {other.upstream_error}
            </div>
          ),
        });
      }
      if (logs[i].type === 6) {
        if (other?.task_id) {
          expandDataLocal.push({
            key: t('任务ID'),
            value: other.task_id,
          });
        }
        if (other?.reason) {
          expandDataLocal.push({
            key: t('失败原因'),
            value: (
              <div
                style={{
                  maxWidth: 600,
                  whiteSpace: 'normal',
                  wordBreak: 'break-word',
                  lineHeight: 1.6,
                }}
              >
                {other.reason}
              </div>
            ),
          });
        }
      }
      if (other?.request_path) {
        expandDataLocal.push({
          key: t('请求路径'),
          value: other.request_path,
        });
      }
      if (isAdminUser && other?.stream_status) {
        const ss = other.stream_status;
        const isOk = ss.status === 'ok';
        const statusLabel = isOk ? '✓ ' + t('正常') : '✗ ' + t('异常');
        let streamValue =
          statusLabel + ' (' + (ss.end_reason || 'unknown') + ')';
        if (ss.error_count > 0) {
          streamValue += ` [${t('软错误')}: ${ss.error_count}]`;
        }
        if (ss.end_error) {
          streamValue += ` - ${ss.end_error}`;
        }
        expandDataLocal.push({
          key: t('流状态'),
          value: streamValue,
        });
        if (Array.isArray(ss.errors) && ss.errors.length > 0) {
          expandDataLocal.push({
            key: t('流错误详情'),
            value: (
              <div
                style={{
                  maxWidth: 600,
                  whiteSpace: 'pre-line',
                  wordBreak: 'break-word',
                  lineHeight: 1.6,
                }}
              >
                {ss.errors.join('\n')}
              </div>
            ),
          });
        }
      }
      if (Array.isArray(other?.po) && other.po.length > 0) {
        expandDataLocal.push({
          key: t('参数覆盖'),
          value: (
            <ParamOverrideEntry
              count={other.po.length}
              t={t}
              onOpen={(event) => {
                event.stopPropagation();
                openParamOverrideModal(logs[i], other);
              }}
            />
          ),
        });
      }
      if (other?.billing_source === 'subscription') {
        const planId = other?.subscription_plan_id;
        const planTitle = other?.subscription_plan_title || '';
        const subscriptionId = other?.subscription_id;
        const unit = t('额度');
        const pre = other?.subscription_pre_consumed ?? 0;
        const postDelta = other?.subscription_post_delta ?? 0;
        const finalConsumed = other?.subscription_consumed ?? pre + postDelta;
        const remain = other?.subscription_remain;
        const total = other?.subscription_total;
        // Use multiple Description items to avoid an overlong single line.
        if (planId) {
          expandDataLocal.push({
            key: t('订阅套餐'),
            value: `#${planId} ${planTitle}`.trim(),
          });
        }
        if (subscriptionId) {
          expandDataLocal.push({
            key: t('订阅实例'),
            value: `#${subscriptionId}`,
          });
        }
        const settlementLines = [
          `${t('预扣')}：${pre} ${unit}`,
          `${t('结算差额')}：${postDelta > 0 ? '+' : ''}${postDelta} ${unit}`,
          `${t('最终抵扣')}：${finalConsumed} ${unit}`,
        ]
          .filter(Boolean)
          .join('\n');
        expandDataLocal.push({
          key: t('订阅结算'),
          value: (
            <div style={{ whiteSpace: 'pre-line' }}>{settlementLines}</div>
          ),
        });
        if (remain !== undefined && total !== undefined) {
          expandDataLocal.push({
            key: t('订阅剩余'),
            value: `${remain}/${total} ${unit}`,
          });
        }
        expandDataLocal.push({
          key: t('订阅说明'),
          value: t(
            'token 会按倍率换算成“额度/次数”，请求结束后再做差额结算（补扣/返还）。',
          ),
        });
      }
      if (isAdminUser && logs[i].type !== 6 && logs[i].type !== 1) {
        expandDataLocal.push({
          key: t('请求转换'),
          value: requestConversionDisplayValue(other?.request_conversion),
        });
      }
      if (isAdminUser && logs[i].type !== 6 && logs[i].type !== 1) {
        let localCountMode = '';
        if (other?.admin_info?.local_count_tokens) {
          localCountMode = t('本地计费');
        } else {
          localCountMode = t('上游返回');
        }
        expandDataLocal.push({
          key: t('计费模式'),
          value: localCountMode,
        });
      }
      if (isAdminUser && logs[i].type === 1) {
        const adminInfo = other?.admin_info;
        if (adminInfo) {
          if (adminInfo.trade_no) {
            expandDataLocal.push({
              key: t('订单号'),
              value: adminInfo.trade_no,
            });
          }
          if (adminInfo.payment_method) {
            expandDataLocal.push({
              key: t('订单支付方式'),
              value: adminInfo.payment_method,
            });
          }
          if (adminInfo.callback_payment_method) {
            expandDataLocal.push({
              key: t('回调支付方式'),
              value: adminInfo.callback_payment_method,
            });
          }
          if (adminInfo.request_ip || adminInfo.caller_ip) {
            expandDataLocal.push({
              key: t('付款请求IP'),
              value: adminInfo.request_ip || adminInfo.caller_ip,
            });
          }
          if (adminInfo.balance_before !== undefined) {
            expandDataLocal.push({
              key: t('充值前余额'),
              value: renderQuota(adminInfo.balance_before),
            });
          }
          if (adminInfo.credited_quota !== undefined) {
            expandDataLocal.push({
              key: t('到账额度'),
              value: renderQuota(adminInfo.credited_quota),
            });
          }
          if (adminInfo.balance_after !== undefined) {
            expandDataLocal.push({
              key: t('充值后余额'),
              value: renderQuota(adminInfo.balance_after),
            });
          }
          if (adminInfo.paid_amount_cny !== undefined) {
            expandDataLocal.push({
              key: t('实付金额（人民币）'),
              value: `¥${Number(adminInfo.paid_amount_cny).toFixed(2)}`,
            });
          }
        } else {
          expandDataLocal.push({
            key: t('审计信息'),
            value: (
              <span style={{ color: 'var(--semi-color-warning)' }}>
                {t(
                  '该记录写入时尚未记录充值审计详情，因此无法查看订单号和余额快照。',
                )}
              </span>
            ),
          });
        }
      }
      if (isAdminUser && logs[i].type === 3 && other?.admin_info) {
        const adminInfo = other.admin_info;
        const hasUsername =
          adminInfo.admin_username !== undefined &&
          adminInfo.admin_username !== null &&
          adminInfo.admin_username !== '';
        const hasId =
          adminInfo.admin_id !== undefined &&
          adminInfo.admin_id !== null &&
          adminInfo.admin_id !== '';
        if (hasUsername || hasId) {
          let operatorValue = '';
          if (hasUsername && hasId) {
            operatorValue = `${adminInfo.admin_username} (ID: ${adminInfo.admin_id})`;
          } else if (hasUsername) {
            operatorValue = String(adminInfo.admin_username);
          } else {
            operatorValue = `ID: ${adminInfo.admin_id}`;
          }
          expandDataLocal.push({
            key: t('操作管理员'),
            value: operatorValue,
          });
        }
      }
      expandDatesLocal[logs[i].key] = expandDataLocal;
    }

    setExpandData(expandDatesLocal);
    setLogs(logs);
  };

  // Load logs function
  const commitActiveRequestSubject = ({ username, userSearchType }) => {
    let subject = null;
    if (isAdminUser && username !== '') {
      subject =
        userSearchType === 'id'
          ? { userId: String(username) }
          : { username: String(username) };
    }
    setActiveRequestSubject((current) => {
      if (
        current?.userId === subject?.userId &&
        current?.username === subject?.username
      ) {
        return current;
      }
      return subject;
    });
  };

  const loadLogs = async (
    startIdx,
    pageSize,
    customLogType = null,
    submittedFormValues = null,
    submittedQuery = null,
  ) => {
    if (submittedQuery !== null && submittedQuery !== querySequence.current)
      return false;
    const requestSequence = submittedQuery ?? ++querySequence.current;
    setLoading(true);

    const values = submittedFormValues ?? getFormValues();
    // 提交即切换对象，历史日志请求失败也不能误显示本人的连接。
    // refresh 已在点击时提交，稍后完成的旧统计不能覆盖新的查询对象。
    if (submittedFormValues === null) {
      // 新提交使旧统计与列表失效，迟到响应不得混入另一用户的结果。
      ++statSequence.current;
      setLoadingStat(false);
      setShowStat(
        statQuery.current !== null &&
          Object.entries(values).every(
            ([key, value]) => statQuery.current[key] === value,
          ) &&
          (customLogType === null ||
            customLogType === statQuery.current.logType),
      );
      commitActiveRequestSubject(values);
    }
    const {
      username,
      userSearchType,
      token_name,
      model_name,
      start_timestamp,
      end_timestamp,
      channel,
      group,
      request_id,
      skill,
      logType: formLogType,
    } = values;

    const currentLogType =
      customLogType !== null
        ? customLogType
        : formLogType !== undefined
          ? formLogType
          : logType;

    const userFilter =
      username === '' || userSearchType !== 'id'
        ? { username }
        : { user_id: username };
    const params = {
      p: startIdx,
      page_size: pageSize,
      type: currentLogType,
      ...(isAdminUser ? userFilter : {}),
      token_name,
      model_name,
      start_timestamp: Date.parse(start_timestamp) / 1000,
      end_timestamp: Date.parse(end_timestamp) / 1000,
      ...(isAdminUser ? { channel } : {}),
      group,
      request_id,
      ...(skill ? { skill } : {}),
    };

    try {
      const res = await API.get(isAdminUser ? '/api/log/' : '/api/log/self/', {
        params,
      });
      if (requestSequence !== querySequence.current) return false;
      const { success, message, data } = res.data;
      if (success) {
        const newPageData = data.items;
        setActivePage(data.page);
        setPageSize(data.page_size);
        setLogCount(data.total);

        setLogsFormat(newPageData);
        return true;
      } else {
        showError(message);
        return false;
      }
    } catch {
      // API 拦截器负责展示请求错误；这里保证查询按钮可再次使用。
      return false;
    } finally {
      if (requestSequence === querySequence.current) setLoading(false);
    }
  };

  // Page handlers
  const handlePageChange = (page) => {
    setActivePage(page);
    loadLogs(page, pageSize).then((r) => {});
  };

  const handlePageSizeChange = async (size) => {
    localStorage.setItem('page-size', size + '');
    setPageSize(size);
    setActivePage(1);
    loadLogs(activePage, size)
      .then()
      .catch((reason) => {
        showError(reason);
      });
  };

  // Refresh function
  const refresh = async () => {
    const submittedFormValues = getFormValues();
    const submittedQuery = ++querySequence.current;
    setLoading(false);
    setShowStat(false);
    commitActiveRequestSubject(submittedFormValues);
    setActivePage(1);
    const statLoaded = await handleEyeClick(
      submittedFormValues,
      submittedQuery,
    );
    if (!statLoaded || submittedQuery !== querySequence.current) {
      return;
    }
    await loadLogs(1, pageSize, null, submittedFormValues, submittedQuery);
  };

  // Copy text function
  const copyText = async (e, text) => {
    e.stopPropagation();
    if (await copy(text)) {
      showSuccess('已复制：' + text);
    } else {
      Modal.error({ title: t('无法复制到剪贴板，请手动复制'), content: text });
    }
  };

  // Initialize data
  useEffect(() => {
    const localPageSize =
      parseInt(localStorage.getItem('page-size')) || ITEMS_PER_PAGE;
    setPageSize(localPageSize);
    loadLogs(activePage, localPageSize)
      .then()
      .catch((reason) => {
        showError(reason);
      });
  }, []);

  // Initialize statistics when formApi is available
  useEffect(() => {
    if (formApi) {
      handleEyeClick();
    }
  }, [formApi]);

  // Check if any record has expandable content
  const hasExpandableRows = () => {
    return logs.some(
      (log) => expandData[log.key] && expandData[log.key].length > 0,
    );
  };

  return {
    // Basic state
    logs,
    expandData,
    showStat,
    loading,
    loadingStat,
    activePage,
    logCount,
    pageSize,
    logType,
    stat,
    isAdminUser,
    activeRequestSubject,

    // Form state
    formApi,
    setFormApi,
    formInitValues,
    getFormValues,

    // Column visibility
    visibleColumns,
    showColumnSelector,
    setShowColumnSelector,
    billingDisplayMode,
    setBillingDisplayMode,
    handleColumnVisibilityChange,
    handleSelectAll,
    initDefaultColumns,
    COLUMN_KEYS,

    // Compact mode
    compactMode,
    setCompactMode,

    // User info modal
    showUserInfo,
    setShowUserInfoModal,
    userInfoData,
    showUserInfoFunc,

    // Channel affinity usage cache stats modal
    showChannelAffinityUsageCacheModal,
    setShowChannelAffinityUsageCacheModal,
    channelAffinityUsageCacheTarget,
    openChannelAffinityUsageCacheModal,
    showParamOverrideModal,
    setShowParamOverrideModal,
    paramOverrideTarget,
    showExportModal,
    setShowExportModal,

    // Functions
    loadLogs,
    handlePageChange,
    handlePageSizeChange,
    refresh,
    copyText,
    handleEyeClick,
    setLogsFormat,
    hasExpandableRows,
    setLogType,
    openParamOverrideModal,

    // Translation
    t,
  };
};
