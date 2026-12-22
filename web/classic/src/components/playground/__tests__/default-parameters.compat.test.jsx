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

import { beforeEach, expect, test } from 'vitest';
import {
  DEFAULT_CONFIG,
  STORAGE_KEYS,
} from '../../../constants/playground.constants';
import { buildApiPayload } from '../../../helpers/api';
import { loadConfig, saveConfig } from '../configStorage';

const allParameterKeys = [
  'temperature',
  'top_p',
  'max_tokens',
  'frequency_penalty',
  'presence_penalty',
  'seed',
];

beforeEach(() => {
  localStorage.clear();
});

test('默认关闭操练场所有可选参数且请求不发送它们', () => {
  for (const key of allParameterKeys) {
    expect(DEFAULT_CONFIG.parameterEnabled[key]).toBe(false);
  }

  const payload = buildApiPayload(
    [],
    '',
    DEFAULT_CONFIG.inputs,
    DEFAULT_CONFIG.parameterEnabled,
  );

  for (const key of allParameterKeys) {
    expect(payload).not.toHaveProperty(key);
  }
});

test('升级后忽略旧配置中已启用的参数并保留用户输入值', () => {
  localStorage.setItem(
    STORAGE_KEYS.CONFIG,
    JSON.stringify({
      inputs: {
        model: 'claude-sonnet-5-6',
        top_p: 0.9,
        stream: false,
      },
      parameterEnabled: {
        temperature: true,
        top_p: true,
        frequency_penalty: true,
        presence_penalty: true,
      },
    }),
  );

  const config = loadConfig();

  expect(config.inputs.model).toBe('claude-sonnet-5-6');
  expect(config.inputs.top_p).toBe(0.9);
  expect(config.inputs.stream).toBe(false);
  expect(config.parameterEnabled).toEqual(DEFAULT_CONFIG.parameterEnabled);
});

test('用户升级后主动启用的参数在重新加载时保留', () => {
  localStorage.setItem(
    STORAGE_KEYS.CONFIG,
    JSON.stringify({
      inputs: { model: 'claude-sonnet-5-6' },
      parameterEnabled: { top_p: true, temperature: true },
    }),
  );

  const migrated = loadConfig();
  saveConfig({
    ...migrated,
    parameterEnabled: { ...migrated.parameterEnabled, top_p: true },
  });

  const reloaded = loadConfig();
  expect(reloaded.parameterEnabled.top_p).toBe(true);
  expect(reloaded.parameterEnabled.temperature).toBe(false);
});
