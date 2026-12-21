/*
Copyright (C) 2023-2026 QuantumNous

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
import React, { useId } from 'react';
import { Button, Card, Input, Modal, Switch, Table, TabPane, Tabs, Toast } from '@douyinfe/semi-ui';
import { useTranslation } from 'react-i18next';
import { API, showSuccess } from '../../helpers';
import { DatabaseManagement } from '../../../../shared/database-management';

const host = {
  request: (options) => API.request(options),
  success: showSuccess,
  error: (message) => Toast.error(message),
  Card: (props) => (
    <Card bordered>
      <div className='dbm-stack'>{props.children}</div>
    </Card>
  ),
  Button: (props) => (
    <Button
      htmlType='button'
      type={props.kind || 'tertiary'}
      theme={props.kind ? 'solid' : 'outline'}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <span className='dbm-button'>{props.children}</span>
    </Button>
  ),
  Field: function DatabaseField(props) {
    const id = useId();
    return (
      <div className='dbm-field'>
        <label htmlFor={id}>{props.label}</label>
        <Input
          id={id}
          type={props.type || 'text'}
          autoComplete={props.type === 'password' ? 'new-password' : 'off'}
          min={props.min}
          max={props.max}
          validateStatus={props.invalid ? 'error' : 'default'}
          aria-invalid={props.invalid}
          disabled={props.disabled}
          placeholder={props.placeholder}
          value={props.value}
          onChange={props.onChange}
        />
      </div>
    );
  },
  Switch: (props) => (
    <Switch
      aria-label={props.label}
      checked={props.checked}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  Tabs: (props) => (
    <Tabs
      type='button'
      activeKey={props.value}
      aria-label={props.label}
      onChange={props.onChange}
      collapsible
    >
      {props.options.map((option) => (
        <TabPane itemKey={option.value} tab={option.label} key={option.value}>
          {props.value === option.value && <div className='pt-3'>{props.children}</div>}
        </TabPane>
      ))}
    </Tabs>
  ),
  Table: (props) => (
    <div className='dbm-table'>
      <Table
        columns={props.headings.map((title, index) => ({
          title,
          key: title,
          render: (_, row) => row.cells[index],
        }))}
        dataSource={props.rows}
        pagination={false}
        rowKey='key'
        size='small'
      />
    </div>
  ),
  Confirm: function CleanupConfirmation(props) {
    const { t } = useTranslation();
    return (
      <Modal
        visible
        centered
        title={props.title}
        width='min(480px, calc(100vw - 28px))'
        okButtonProps={{ type: 'danger' }}
        okText={props.confirmText}
        cancelText={t('Cancel')}
        onCancel={props.onCancel}
        onOk={props.onConfirm}
      >
        {props.description}
      </Modal>
    );
  },
};

export default function DatabaseSetting() {
  return (
    <div className='py-3'>
      <DatabaseManagement host={host} />
    </div>
  );
}
