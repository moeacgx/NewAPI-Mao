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
import { describe, expect, test } from 'vitest'

import {
  buildCCSwitchURL,
  isValidCCSwitchAddress,
} from '@/features/keys/lib/cc-switch'

import {
  guideIds,
  isGuide,
  type Target,
} from '../../../../shared/connect-guide/catalog'
import {
  ccSwitchOptions,
  defaultModel,
  magpieLink,
  manualConfig,
  providerFor,
} from '../../../../shared/connect-guide/config'

const provider = providerFor(
  '云端 + 开发',
  {
    homepage: 'https://www.example.test',
    apiAddress: 'https://api.example.test/team/v1/',
  },
  isValidCCSwitchAddress
)

describe('接入指南的客户端配置', () => {
  test('优先选用匹配客户端的可用模型，保留自定义别名和空列表', () => {
    const options = [
      'any',
      'gpt-test',
      'team/claude-sonnet',
      'deepseek-test',
    ].map((value) => ({ label: value, value }))
    expect(defaultModel('claude-code', options)).toBe('team/claude-sonnet')
    expect(defaultModel('codex', options)).toBe('gpt-test')
    expect(defaultModel('deepseek-harness', options)).toBe('deepseek-test')
    expect(defaultModel('codex', options.slice(0, 1))).toBe('any')
    expect(defaultModel('pi', [])).toBe('')
  })

  test('六个入口按菜单顺序排列，未知名称不能当作客户端', () => {
    expect(guideIds).toEqual([
      'cc-switch',
      'magpie',
      'claude-code',
      'codex',
      'deepseek-harness',
      'pi',
    ])
    expect(isGuide('constructor')).toBe(false)
    expect(isGuide('claude-desktop')).toBe(false)
  })

  test.each<[Target, string, string]>([
    ['claude-code', 'claude', ''],
    ['claude-desktop', 'claude-desktop', ''],
    ['codex', 'codex', '/v1'],
    ['deepseek-harness', 'dsh', '/v1'],
    ['pi', 'pi', '/v1'],
  ])(
    'CC Switch 导入 %s 时保留子路径并使用准确的应用标识',
    (target, app, suffix) => {
      const options = ccSwitchOptions(
        provider,
        target,
        'tag/model+1',
        'sk-example+A'
      )
      const link = new URL(buildCCSwitchURL(options))
      expect(link.protocol).toBe('ccswitch:')
      expect(Object.fromEntries(link.searchParams)).toMatchObject({
        app,
        endpoint: `https://api.example.test/team${suffix}`,
        name: provider.name,
        homepage: provider.homepage,
        model: 'tag/model+1',
        apiKey: 'sk-example+A',
      })
    }
  )

  test('magpie 使用四个独立地址，稍后填写时省略密钥', () => {
    const link = new URL(magpieLink(provider, '/keys'))
    expect(link.protocol).toBe('magpie:')
    expect(link.host).toBe('import')
    expect(Object.fromEntries(link.searchParams)).toEqual({
      name: provider.name,
      website: provider.homepage,
      keys: 'https://www.example.test/keys',
      chat: 'https://api.example.test/team/v1',
      responses: 'https://api.example.test/team/v1',
      anthropic: 'https://api.example.test/team',
      gemini: 'https://api.example.test/team/v1beta',
    })
    const withKey = new URL(
      magpieLink(provider, '/console/token', 'sk-demo+&=')
    )
    expect(withKey.searchParams.get('key')).toBe('sk-demo+&=')
    expect(withKey.searchParams.get('keys')).toBe(
      'https://www.example.test/console/token'
    )
  })

  test('非法接口地址回退到站点，避免导出含查询参数的地址', () => {
    expect(
      providerFor(
        'site',
        {
          homepage: provider.homepage,
          apiAddress: 'https://other.example.test/?q=1',
        },
        isValidCCSwitchAddress
      ).base
    ).toBe(provider.homepage)
  })

  test('Codex 的模型和地址与密钥分文件导出', () => {
    const files = manualConfig('codex', provider, 'team/"model"', 'sk-example')
    expect(files['config.toml']).toContain(
      'base_url = "https://api.example.test/team/v1"'
    )
    expect(files['config.toml']).toContain('model = "team/\\"model\\""')
    expect(files['config.toml']).not.toContain('sk-example')
    expect(JSON.parse(files['auth.json'])).toEqual({
      OPENAI_API_KEY: 'sk-example',
    })
  })

  test('终端配置正确引用模型名，锁定时只有占位符', () => {
    const files = manualConfig('deepseek-harness', provider, "M'odel", '')
    expect(files.Shell).toContain("export MODEL='M'\\''odel'")
    expect(files.PowerShell).toContain("$env:MODEL = 'M''odel'")
    expect(files.Shell).toContain('YOUR_API_KEY')
    const claude = manualConfig('claude-code', provider, 'claude', '')
    expect(JSON.parse(claude['settings.json']).env).toMatchObject({
      ANTHROPIC_MODEL: 'claude',
      ANTHROPIC_BASE_URL: provider.base,
    })
    const pi = manualConfig('pi', provider, 'team/model', 'sk-example')
    expect(JSON.parse(pi['models.json']).providers.newapi).toMatchObject({
      apiKey: 'sk-example',
      api: 'openai-completions',
      models: [{ id: 'team/model' }],
    })
  })
})
