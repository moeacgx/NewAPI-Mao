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
import { Link } from 'react-router-dom';
import { Button, Modal, Select, Tabs, TabPane } from '@douyinfe/semi-ui';
import { API } from '../../helpers/api';
import { copy, showError, showSuccess } from '../../helpers/utils';
import { fetchTokenKey } from '../../helpers/token';
import { buildCCSwitchURL } from '../../helpers/ccSwitch';
import EditTokenModal from '../../components/table/tokens/modals/EditTokenModal';

export const guideHost = {
  keyPath: '/console/token',
  logPath: '/console/log',
  async listKeys(page, signal) {
    const { data } = await API.get(
      `/api/token/search?status=1&p=${page}&size=100`,
      { signal, skipErrorHandler: true },
    );
    if (!data.success || !data.data) throw new Error(data.message);
    return data.data;
  },
  async getKey(id) {
    const { data } = await API.get(`/api/token/${id}`);
    if (!data.success || !data.data) throw new Error(data.message);
    return data.data;
  },
  readKey: fetchTokenKey,
  async getModels(id, signal) {
    const { data } = await API.get('/pg/token/models', {
      headers: { 'X-Playground-Token-Id': String(id) },
      signal,
      skipErrorHandler: true,
      // 令牌无效不能触发控制台会话清理。
      validateStatus: (status) =>
        status === 401 || (status >= 200 && status < 300),
    });
    if (data.success === false || data.error || !Array.isArray(data.data))
      throw new Error(data.message);
    return data.data.map((model) => ({ label: model.id, value: model.id }));
  },
  buildCCSwitchURL,
  copy,
  notify: (message, error) =>
    error ? showError(message) : showSuccess(message),
  Link: (props) => (
    <Link
      className={props.className}
      to={{
        pathname: '/console/connect/' + props.page,
        search: props.tool ? '?tool=' + props.tool : '',
      }}
    >
      {props.children}
    </Link>
  ),
  Button: (props) => (
    <Button
      theme={props.kind === 'link' ? 'borderless' : 'solid'}
      type={props.kind ? 'primary' : 'tertiary'}
      className={props.kind === 'link' ? 'cg-text-action' : 'cg-button'}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  ),
  Picker: (props) => (
    <Select
      aria-label={props.label}
      filter
      optionList={props.options}
      value={props.value || undefined}
      placeholder={props.label}
      onChange={props.onChange}
      style={{ width: '100%' }}
    />
  ),
  Tabs: (props) => (
    <Tabs
      type={props.line ? 'line' : 'button'}
      activeKey={props.value}
      onChange={props.onChange}
      aria-label={props.label}
      className='cg-tabs'
    >
      {props.options.map((item) => (
        <TabPane key={item.value} tab={item.label} itemKey={item.value}>
          {item.value === props.value && (
            <div className='cg-stack'>{props.children}</div>
          )}
        </TabPane>
      ))}
    </Tabs>
  ),
  Dialog: (props) => (
    <Modal
      visible
      title={props.title}
      onCancel={props.onClose}
      footer={<div className='cg-row cg-dialog-footer'>{props.footer}</div>}
      width='min(460px, calc(100vw - 28px))'
      centered
    >
      {props.children}
    </Modal>
  ),
  CreateKey: (props) => (
    <EditTokenModal
      visiable
      editingToken={{}}
      handleClose={props.onClose}
      onCreated={props.onCreated}
    />
  ),
};
