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
import Claude from '@lobehub/icons/es/Claude/components/Mono'
import DeepSeek from '@lobehub/icons/es/DeepSeek/components/Mono'
import OpenAI from '@lobehub/icons/es/OpenAI/components/Mono'
import { ArrowRightLeft, Bird, Pi } from 'lucide-react'

export const guides = {
  'cc-switch': {
    name: 'CC Switch',
    icon: ArrowRightLeft,
    site: 'https://ccswitch.io/zh/',
  },
  magpie: { name: 'magpie', icon: Bird, site: 'https://usemagpie.ai/' },
  'claude-code': {
    name: 'Claude Code/Desktop',
    icon: Claude,
    site: 'https://code.claude.com/docs/overview',
  },
  codex: {
    name: 'Codex',
    icon: OpenAI,
    site: 'https://developers.openai.com/codex/cli/',
  },
  'deepseek-harness': {
    name: 'DeepSeek Harness',
    icon: DeepSeek,
    site: 'https://ccswitch.io/zh/',
  },
  pi: { name: 'pi', icon: Pi, site: 'https://github.com/badlogic/pi-mono' },
} as const

export type Guide = keyof typeof guides
export type Tool = 'cc-switch' | 'magpie'
export type Client = Exclude<Guide, Tool>
export type Target = Client | 'claude-desktop'
export const guideIds = Object.keys(guides) as Guide[]
export const clients: Client[] = [
  'claude-code',
  'codex',
  'deepseek-harness',
  'pi',
]
export const targets: Target[] = [
  'claude-code',
  'claude-desktop',
  'codex',
  'deepseek-harness',
  'pi',
]

export function isGuide(value: string): value is Guide {
  return Object.hasOwn(guides, value)
}

export function targetName(target: Target) {
  if (target === 'claude-code') return 'Claude Code'
  if (target === 'claude-desktop') return 'Claude Desktop'
  return guides[target].name
}

export function isClaude(target: Target) {
  return target === 'claude-code' || target === 'claude-desktop'
}

export const installCommands: Record<Target, Record<string, string>> = {
  'claude-code': {
    Homebrew: 'brew install --cask claude-code',
    WinGet: 'winget install --id Anthropic.ClaudeCode -e',
    npm: 'npm install -g @anthropic-ai/claude-code',
  },
  'claude-desktop': {
    Homebrew: 'brew install --cask claude',
    WinGet: 'winget install --id Anthropic.Claude -e',
  },
  codex: {
    npm: 'npm install -g @openai/codex',
    Homebrew: 'brew install --cask codex',
  },
  'deepseek-harness': {},
  pi: { npm: 'npm install -g @mariozechner/pi-coding-agent' },
}

export const launchCommands = {
  'claude-code': 'claude',
  codex: 'codex',
  'deepseek-harness': 'dsh',
  pi: 'pi',
}
