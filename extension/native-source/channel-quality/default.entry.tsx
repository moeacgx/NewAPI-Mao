import { createElement } from 'react'

import { createAnalyticsParams } from '../../../web/src/features/channel-observability/api'
import { ChannelsView } from '../../../web/src/features/channel-observability/channels-view'
import { ChannelObservability } from '../../../web/src/features/channel-observability/index'
import { defaultFilters } from '../../../web/src/features/channel-observability/insight-window'
import { StabilityView } from '../../../web/src/features/channel-observability/stability-view'

// 测试可用的稳定命名导出；宿主只使用 default。
export {
  ChannelObservability,
  ChannelsView,
  StabilityView,
  createAnalyticsParams,
  defaultFilters,
}

// 原生扩展入口：把可读的 Default 页面打包为宿主可加载的 ESM。
// 所有宿主能力都通过 globalThis.__NEW_API_EXTENSION_NATIVE_SDK__ 注入，构建时不再内联应用依赖。
const UNSUPPORTED_MESSAGE =
  '当前宿主版本缺少渠道可观测性所需的原生组件，请升级宿主后重试。'

const REQUIRED_MODULES = [
  'react',
  'react/jsx-runtime',
  '@tanstack/react-query',
  'react-i18next',
  '@hugeicons/core-free-icons',
  '@hugeicons/react',
  'recharts',
  'sonner',
  '@/lib/api',
  '@/lib/utils',
  '@/components/layout',
  '@/components/ui/alert',
  '@/components/ui/badge',
  '@/components/ui/button',
  '@/components/ui/card',
  '@/components/ui/chart',
  '@/components/ui/collapsible',
  '@/components/ui/empty',
  '@/components/ui/field',
  '@/components/ui/input',
  '@/components/ui/input-group',
  '@/components/ui/progress',
  '@/components/ui/select',
  '@/components/ui/skeleton',
  '@/components/ui/switch',
  '@/components/ui/table',
  '@/components/ui/tabs',
  '@/components/ui/toggle-group',
]

function Unsupported() {
  return createElement(
    'div',
    { className: 'channel-quality-native', role: 'alert' },
    UNSUPPORTED_MESSAGE
  )
}

function Root() {
  const sdk = globalThis.__NEW_API_EXTENSION_NATIVE_SDK__
  if (!sdk || sdk.sdk !== 'v1' || sdk.platform !== 'default') {
    return createElement(Unsupported)
  }
  const missing = REQUIRED_MODULES.filter((name) => !sdk.modules?.[name])
  if (missing.length > 0) {
    return createElement(Unsupported)
  }
  return createElement(
    'div',
    { className: 'channel-quality-native cq-default-root' },
    createElement(ChannelObservability)
  )
}

export default Root
