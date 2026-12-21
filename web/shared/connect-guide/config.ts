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
import { isClaude, type Target } from './catalog'
import type { Option } from './host'

export type Provider = {
  name: string
  homepage: string
  base: string
}

export function providerFor(
  name: string,
  addresses: { apiAddress: string; homepage: string },
  valid: (url: string) => boolean
): Provider {
  const homepage =
    addresses.homepage && valid(addresses.homepage)
      ? addresses.homepage
      : window.location.origin
  const address =
    addresses.apiAddress && valid(addresses.apiAddress)
      ? addresses.apiAddress
      : homepage
  const base = new URL(address).href.replace(/\/+$/, '').replace(/\/v1$/i, '')
  return { name: name.trim() || 'NewAPI-Mao', homepage, base }
}

export function clientEndpoint(base: string, target: Target) {
  return isClaude(target) ? base : `${base}/v1`
}

export function defaultModel(target: Target, options: Option[]) {
  // 只在该令牌返回的模型中优先匹配客户端，保留自定义别名和原始顺序。
  const patterns = {
    'claude-code': /claude/i,
    'claude-desktop': /claude/i,
    codex: /codex|gpt-/i,
    'deepseek-harness': /deepseek/i,
    pi: /deepseek|gpt-/i,
  }
  const match = options.find((option) => patterns[target].test(option.value))
  return match?.value ?? options[0]?.value ?? ''
}

const appIds = {
  'claude-code': 'claude',
  'claude-desktop': 'claude-desktop',
  codex: 'codex',
  'deepseek-harness': 'dsh',
  pi: 'pi',
}

export function ccSwitchOptions(
  provider: Provider,
  target: Target,
  model: string,
  apiKey: string
) {
  return {
    name: provider.name,
    app: appIds[target],
    apiKey,
    models: { model },
    status: {
      server_address: provider.homepage,
      cc_switch_api_address: clientEndpoint(provider.base, target),
    },
  }
}

export function magpieLink(provider: Provider, keyPath: string, key?: string) {
  const params = new URLSearchParams({
    name: [...provider.name].slice(0, 80).join(''),
    chat: `${provider.base}/v1`,
    responses: `${provider.base}/v1`,
    anthropic: provider.base,
    gemini: `${provider.base}/v1beta`,
  })
  if (provider.homepage.startsWith('https://')) {
    params.set('website', provider.homepage)
    params.set('keys', provider.homepage + keyPath)
  }
  // 省略 key 时由用户在客户端填写，省略 models 让客户端从本站发现全部可用模型。
  if (key) params.set('key', key)
  return `magpie://import?${params.toString().replaceAll('+', '%20')}`
}

function environment(values: Record<string, string>, powershell: boolean) {
  // 模型标识、网关子路径都可能包含引号或 Shell 特殊字符。
  return Object.entries(values)
    .map(([key, value]) => {
      if (powershell) return `$env:${key} = '${value.replaceAll("'", "''")}'`
      return `export ${key}='${value.replaceAll("'", "'\\''")}'`
    })
    .join('\n')
}

export function manualConfig(
  target: Target,
  provider: Provider,
  model: string,
  key: string
): Record<string, string> {
  const url = clientEndpoint(provider.base, target)
  const apiKey = key || 'YOUR_API_KEY'
  const modelId = model || 'YOUR_MODEL_ID'
  switch (target) {
    case 'claude-code': {
      const env = {
        ANTHROPIC_BASE_URL: url,
        ANTHROPIC_AUTH_TOKEN: apiKey,
        ANTHROPIC_MODEL: modelId,
      }
      return {
        Shell: environment(env, false),
        'settings.json': JSON.stringify({ env }, null, 2),
        PowerShell: environment(env, true),
      }
    }
    case 'claude-desktop':
      return {
        'Claude Desktop': `Provider: ${provider.name}\nBase URL: ${url}\nAPI Key: ${apiKey}\nModel: ${modelId}`,
      }
    case 'codex':
      return {
        'config.toml': [
          'model_provider = "newapi"',
          `model = ${JSON.stringify(modelId)}`,
          '',
          '[model_providers.newapi]',
          `name = ${JSON.stringify(provider.name)}`,
          `base_url = ${JSON.stringify(url)}`,
          'wire_api = "responses"',
          'requires_openai_auth = true',
        ].join('\n'),
        'auth.json': JSON.stringify({ OPENAI_API_KEY: apiKey }, null, 2),
      }
    case 'deepseek-harness': {
      const env = {
        OPENAI_BASE_URL: url,
        OPENAI_API_KEY: apiKey,
        MODEL: modelId,
      }
      return {
        Shell: environment(env, false),
        PowerShell: environment(env, true),
      }
    }
    case 'pi':
      return {
        'models.json': JSON.stringify(
          {
            providers: {
              newapi: {
                baseUrl: url,
                apiKey,
                api: 'openai-completions',
                models: [{ id: modelId, name: modelId }],
              },
            },
          },
          null,
          2
        ),
      }
  }
}
