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

import React, { useContext, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  API,
  getAuthErrorMessage,
  showError,
  showSuccess,
  updateAPI,
  setUserData,
} from '../../helpers';
import { UserContext } from '../../context/User';
import Loading from '../common/ui/Loading';

const OAuth2Callback = (props) => {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const [, userDispatch] = useContext(UserContext);
  const navigate = useNavigate();

  // 防止 React 18 Strict Mode 下重复执行
  const hasExecuted = useRef(false);

  // 最大重试次数
  const MAX_RETRIES = 3;

  const sendCode = async (code, state, retry = 0) => {
    const bindingKey = `oauth:bind:${props.type}:${state}`;
    let isBinding = false;
    try {
      isBinding = sessionStorage.getItem(bindingKey) === 'bind';
    } catch {
      // 普通登录无需绑定标记；存储受限时，绑定发起端已拒绝跳转。
    }
    try {
      const { data: resData } = await API.get(`/api/oauth/${props.type}`, {
        params: {
          code: code || undefined,
          state,
          error: searchParams.get('error') || undefined,
          error_description: searchParams.get('error_description') || undefined,
        },
        skipErrorHandler: true,
      });

      const { success, message, data } = resData;

      if (!success) {
        if (isBinding) sessionStorage.removeItem(bindingKey);
        // 业务错误不重试，直接显示错误
        showError(message || t('授权失败'));
        return;
      }

      if (isBinding && data?.action !== 'bind') {
        sessionStorage.removeItem(bindingKey);
        showError(t('授权失败'));
        navigate('/console/personal');
        return;
      }

      if (data?.action === 'bind') {
        if (isBinding) sessionStorage.removeItem(bindingKey);
        showSuccess(t('绑定成功！'));
        navigate('/console/personal');
      } else {
        userDispatch({ type: 'login', payload: data });
        localStorage.setItem('user', JSON.stringify(data));
        setUserData(data);
        updateAPI();
        showSuccess(t('登录成功！'));
        let postLoginPath = '/console/token';
        try {
          const redirectKey = 'oauth:login:redirect:' + props.type + ':' + state;
          const savedRedirect = sessionStorage.getItem(redirectKey);
          sessionStorage.removeItem(redirectKey);
          if (savedRedirect?.startsWith('/') && !savedRedirect.startsWith('//')) {
            const target = new URL(savedRedirect, window.location.origin);
            if (target.origin === window.location.origin) {
              postLoginPath = target.pathname + target.search + target.hash;
            }
          }
        } catch {
          // OAuth falls back to its normal destination when storage is unavailable.
        }
        navigate(postLoginPath);
      }
    } catch (error) {
      const authErrorMessage = getAuthErrorMessage(error, t);
      if (authErrorMessage) {
        showError(authErrorMessage);
        navigate('/login');
        return;
      }

      // 网络错误等可重试
      if (retry < MAX_RETRIES) {
        // 递增的退避等待
        await new Promise((resolve) => setTimeout(resolve, (retry + 1) * 2000));
        return sendCode(code, state, retry + 1);
      }

      // 重试次数耗尽，提示错误并返回设置页面
      if (isBinding) sessionStorage.removeItem(bindingKey);
      showError(error.message || t('授权失败'));
      navigate('/console/personal');
    }
  };

  useEffect(() => {
    // 防止 React 18 Strict Mode 下重复执行
    if (hasExecuted.current) {
      return;
    }
    hasExecuted.current = true;

    const telegramResult = searchParams.get('telegram_bind');
    if (
      props.type === 'telegram' &&
      (telegramResult === 'success' || telegramResult === 'error')
    ) {
      const flowToken = searchParams.get('flow_token');
      if (flowToken && window.opener && !window.opener.closed) {
        window.opener.postMessage(
          {
            type: 'telegram:binding:result',
            flow_token: flowToken,
            success: telegramResult === 'success',
            code: searchParams.get('error_code') || undefined,
          },
          window.location.origin,
        );
        window.close();
      } else {
        if (flowToken && telegramResult === 'success')
          showSuccess(t('绑定成功！'));
        else showError(t('授权失败'));
        navigate('/console/personal');
      }
      return;
    }

    const code = searchParams.get('code');
    const state = searchParams.get('state');

    // 参数缺失直接返回
    if (!code && !searchParams.get('error')) {
      showError(t('未获取到授权码'));
      navigate('/console/personal');
      return;
    }

    sendCode(code, state);
  }, []);

  return <Loading />;
};

export default OAuth2Callback;
