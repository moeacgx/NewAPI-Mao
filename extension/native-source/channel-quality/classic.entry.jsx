import { createElement } from 'react'

import ChannelObservability from '../../../web/classic/src/pages/ChannelObservability/index'
import ChannelsView from '../../../web/classic/src/pages/ChannelObservability/ChannelsView'
import OperationsView from '../../../web/classic/src/pages/ChannelObservability/OperationsView'
import { normalizeChannel } from '../../../web/classic/src/pages/ChannelObservability/utils'

// 测试可用的稳定命名导出；宿主只使用 default。
export { ChannelsView, OperationsView, normalizeChannel }

// 原生扩展入口：把可读的 Classic 页面打包为 Semi UI 宿主可加载的 ESM。
// Classic 只能使用 Classic 宿主 SDK 暴露的模块，不能复用 Default 的组件别名。
const UNSUPPORTED_MESSAGE =
  '当前宿主版本缺少渠道可观测性所需的原生组件，请升级宿主后重试。'

const REQUIRED_MODULES = [
  'react',
  'react/jsx-runtime',
  'react-i18next',
  '@douyinfe/semi-ui',
  'lucide-react',
  '@visactor/react-vchart',
  '@visactor/vchart-semi-theme',
  '../../helpers',
  '../../constants/dashboard.constants',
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
  if (!sdk || sdk.sdk !== 'v1' || sdk.platform !== 'classic') {
    return createElement(Unsupported)
  }
  const missing = REQUIRED_MODULES.filter((name) => !sdk.modules?.[name])
  if (missing.length > 0) {
    return createElement(Unsupported)
  }
  return createElement(
    'div',
    { className: 'channel-quality-native' },
    createElement(ChannelObservability)
  )
}

export default Root
