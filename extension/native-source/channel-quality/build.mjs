import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// channel-quality 原生扩展构建入口：把可读的 Default/Classic 页面打包为 native v1 入口，
// 并把 Tailwind 产物与语义样式限定在 .channel-quality-native 根节点内。
// 原生样式会作为文档级 <link> 注入宿主页面，未限定作用域时 .w-full/.flex/.block 等同名工具类会覆盖全局顶栏。
// 用法：bun extension/native-source/channel-quality/build.mjs [输出目录]
const scope = '.channel-quality-native'
const directory = path.dirname(fileURLToPath(import.meta.url))
const outputDirectory = path.resolve(
  process.argv[2] ||
    path.join(directory, '../../builtin/channel-quality/public/native')
)
const repoRoot = path.resolve(directory, '../../..')

// 与 web/src/features/extensions/native-sdk.ts 的模块表保持一致；新增导出必须同步增量扩展 SDK。
const DEFAULT_SDK = {
  react: [
    'createElement',
    'Fragment',
    'useCallback',
    'useEffect',
    'useMemo',
    'useRef',
    'useState',
  ],
  'react/jsx-runtime': ['Fragment', 'jsx', 'jsxs'],
  '@tanstack/react-query': ['useQuery', 'useQueries'],
  '@hugeicons/core-free-icons': [
    'Alert02Icon',
    'Analytics01Icon',
    'ArrowDown01Icon',
    'ArrowRight01Icon',
    'ChartRelationshipIcon',
    'Database01Icon',
    'FilterHorizontalIcon',
    'FilterResetIcon',
    'InformationCircleIcon',
    'Loading03Icon',
    'RefreshIcon',
    'Router01Icon',
    'Search01Icon',
    'TestTube01Icon',
  ],
  '@hugeicons/react': ['HugeiconsIcon'],
  'react-i18next': ['useTranslation'],
  recharts: [
    'Bar',
    'BarChart',
    'CartesianGrid',
    'Line',
    'LineChart',
    'Tooltip',
    'XAxis',
    'YAxis',
  ],
  sonner: ['toast'],
  '@/lib/api': ['api'],
  '@/lib/utils': ['cn'],
  '@/components/layout': ['SectionPageLayout'],
  '@/components/ui/alert': ['Alert', 'AlertDescription', 'AlertTitle'],
  '@/components/ui/badge': ['Badge'],
  '@/components/ui/button': ['Button'],
  '@/components/ui/card': [
    'Card',
    'CardContent',
    'CardDescription',
    'CardHeader',
    'CardTitle',
  ],
  '@/components/ui/chart': [
    'ChartContainer',
    'ChartLegend',
    'ChartLegendContent',
    'ChartTooltip',
    'ChartTooltipContent',
  ],
  '@/components/ui/collapsible': ['Collapsible', 'CollapsibleContent'],
  '@/components/ui/empty': [
    'Empty',
    'EmptyContent',
    'EmptyDescription',
    'EmptyHeader',
    'EmptyMedia',
    'EmptyTitle',
  ],
  '@/components/ui/field': ['Field', 'FieldGroup', 'FieldLabel'],
  '@/components/ui/input': ['Input'],
  '@/components/ui/input-group': [
    'InputGroup',
    'InputGroupAddon',
    'InputGroupInput',
  ],
  '@/components/ui/progress': ['Progress', 'ProgressLabel', 'ProgressValue'],
  '@/components/ui/select': [
    'Select',
    'SelectContent',
    'SelectGroup',
    'SelectItem',
    'SelectTrigger',
    'SelectValue',
  ],
  '@/components/ui/skeleton': ['Skeleton'],
  '@/components/ui/switch': ['Switch'],
  '@/components/ui/table': [
    'Table',
    'TableBody',
    'TableCell',
    'TableHead',
    'TableHeader',
    'TableRow',
  ],
  '@/components/ui/tabs': ['Tabs', 'TabsContent', 'TabsList', 'TabsTrigger'],
  '@/components/ui/toggle-group': ['ToggleGroup', 'ToggleGroupItem'],
}

// 与 web/classic/src/pages/Extensions/native-sdk.js 的模块表保持一致。
const CLASSIC_SDK = {
  react: [
    'default',
    'createElement',
    'Fragment',
    'useCallback',
    'useEffect',
    'useMemo',
    'useRef',
    'useState',
  ],
  'react/jsx-runtime': ['Fragment', 'jsx', 'jsxs'],
  'react-i18next': ['useTranslation'],
  '@douyinfe/semi-ui': [
    'Banner',
    'Button',
    'ButtonGroup',
    'Card',
    'Checkbox',
    'Collapsible',
    'DatePicker',
    'Empty',
    'Input',
    'Pagination',
    'Progress',
    'Select',
    'Space',
    'Spin',
    'Table',
    'Tabs',
    'Tag',
    'Toast',
    'Typography',
  ],
  'lucide-react': [
    'Activity',
    'BadgeDollarSign',
    'CheckCircle2',
    'ChevronDown',
    'ChevronRight',
    'Clock3',
    'Database',
    'ExternalLink',
    'Layers3',
    'Play',
    'RefreshCw',
    'RotateCcw',
    'Search',
    'Server',
    'Sigma',
    'SlidersHorizontal',
    'TriangleAlert',
  ],
  '@visactor/react-vchart': ['VChart'],
  '@visactor/vchart-semi-theme': ['initVChartSemiTheme'],
  '../../helpers': ['API', 'getAPI'],
  '../../constants/dashboard.constants': ['CHART_CONFIG'],
}

const TARGETS = [
  {
    name: 'default',
    entry: 'default.entry.tsx',
    platform: 'default',
    sdk: DEFAULT_SDK,
  },
  {
    name: 'classic',
    entry: 'classic.entry.jsx',
    platform: 'classic',
    sdk: CLASSIC_SDK,
  },
]

// 生成虚拟模块：从宿主注入的 SDK 读取组件，不在构建期打包应用依赖。
// 缺失模块时返回空对象而不是抛错，入口会显式渲染“宿主能力不足”，避免直接白屏。
function virtualModule(name, platform, sdk) {
  const names = sdk[name] || []
  const body = names
    .filter((key) => key !== 'default')
    .map(
      (key) =>
        `export const ${key} = mod[${JSON.stringify(key)}];`
    )
    .join('\n')
  const defaultExport = names.includes('default')
    ? 'export default mod.default;'
    : ''
  return [
    `const sdk = globalThis.__NEW_API_EXTENSION_NATIVE_SDK__ || {};`,
    `const mod = (sdk.sdk === 'v1' && sdk.platform === ${JSON.stringify(platform)} && sdk.modules && sdk.modules[${JSON.stringify(name)}]) || {};`,
    body,
    defaultExport,
  ]
    .filter(Boolean)
    .join('\n')
}

async function buildEntry({ name, entry, platform, sdk }) {
  const result = await Bun.build({
    entrypoints: [path.join(directory, entry)],
    target: 'browser',
    format: 'esm',
    minify: true,
    jsx: { runtime: 'automatic', importSource: 'react', development: false },
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: `channel-quality-native-sdk-${name}`,
        setup(build) {
          build.onResolve({ filter: /.*/ }, (args) => {
            if (Object.prototype.hasOwnProperty.call(sdk, args.path)) {
              return { path: args.path, namespace: 'channel-quality-sdk' }
            }
            if (args.path.startsWith('@/')) {
              return {
                path: path.join(repoRoot, 'web/src', args.path.slice(2)),
              }
            }
            return undefined
          })
          build.onLoad(
            { filter: /.*/, namespace: 'channel-quality-sdk' },
            (args) => ({
              contents: virtualModule(args.path, platform, sdk),
              loader: 'js',
            })
          )
        },
      },
    ],
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error(`Failed to build native entry: ${name}`)
  }
  const output = result.outputs.find((item) => /\.(m?js)$/.test(item.path))
  if (!output) throw new Error(`No JavaScript output produced for ${name}`)
  return output.text()
}

function parse(css) {
  const nodes = []
  let index = 0
  while (index < css.length) {
    const open = css.indexOf('{', index)
    const semicolon = css.indexOf(';', index)
    if (open < 0) break
    if (semicolon >= 0 && semicolon < open) {
      nodes.push({ prelude: css.slice(index, semicolon).trim() })
      index = semicolon + 1
      continue
    }
    let depth = 1
    let end = open + 1
    for (; depth > 0 && end < css.length; end++) {
      if (css[end] === '{') depth++
      if (css[end] === '}') depth--
    }
    nodes.push({
      prelude: css.slice(index, open).trim(),
      body: css.slice(open + 1, end - 1),
    })
    index = end
  }
  return nodes
}

function splitSelectors(prelude) {
  const list = []
  let depth = 0
  let current = ''
  for (let i = 0; i < prelude.length; i++) {
    const char = prelude[i]
    if (char === '\\') {
      current += char + (prelude[++i] ?? '')
      continue
    }
    if (char === '(' || char === '[') depth++
    if (char === ')' || char === ']') depth--
    if (char === ',' && depth === 0) {
      list.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  list.push(current.trim())
  return list
}

function scopeNodes(nodes, defaults, lines) {
  for (const { prelude, body } of nodes) {
    if (body === undefined || prelude === '@layer properties') continue
    if (prelude === '@layer utilities') {
      scopeNodes(parse(body), defaults, lines)
      continue
    }
    if (prelude === '@layer theme') {
      for (const rule of parse(body))
        lines.push(
          `:where(${scope}) {${rule.body.replace(': spin ', ': channel-quality-spin ')}}`
        )
      continue
    }
    if (prelude.startsWith('@property')) {
      const initial = body.match(/initial-value:\s*([^;]+);/)
      if (initial)
        defaults.push(
          `  ${prelude.slice('@property'.length).trim()}: ${initial[1].trim()};`
        )
      continue
    }
    if (prelude.startsWith('@keyframes')) {
      lines.push(
        `@keyframes channel-quality-${prelude.slice('@keyframes'.length).trim()} {${body}}`
      )
      continue
    }
    if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
      const inner = []
      scopeNodes(parse(body), defaults, inner)
      lines.push(`${prelude} {\n${inner.join('\n')}\n}`)
      continue
    }
    if (prelude.startsWith('@font-face') || prelude.startsWith('@import')) {
      continue
    }
    lines.push(
      `${splitSelectors(prelude)
        .map((selector) => `:where(${scope}) ${selector}`)
        .join(', ')} {${body}}`
    )
  }
}

function scopeStylesheet(source, target) {
  const defaults = []
  const lines = []
  scopeNodes(parse(source.replace(/\/\*[\s\S]*?\*\//g, '')), defaults, lines)
  const head = [`${scope} {\n  min-width: 0;\n}`]
  if (target === 'default') head.push(`${scope}.cq-default-root { display:flex; flex-direction:column; flex:1 1 0%; min-height:0; }`)
  if (defaults.length)
    head.push(
      `@layer properties {\n:where(${scope}), :where(${scope}) *, :where(${scope}) ::before, :where(${scope}) ::after {\n${defaults.join('\n')}\n}\n}`
    )
  return `/* Generated by extension/native-source/channel-quality/build.mjs. Do not edit. */\n${head.concat(['@layer utilities {'], lines, ['}']).join('\n')}\n`
}

async function readOptional(file) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

await fs.mkdir(outputDirectory, { recursive: true })
const insightsCss = await readOptional(path.join(directory, 'insights.css'))
for (const target of TARGETS) {
  const code = await buildEntry(target)
  await fs.writeFile(
    path.join(outputDirectory, `${target.name}.mjs`),
    code,
    'utf8'
  )
  const utilities = await fs.readFile(
    path.join(directory, `${target.name}.tailwind.css`),
    'utf8'
  )
  await fs.writeFile(
    path.join(outputDirectory, `${target.name}.css`),
    scopeStylesheet(`${utilities}\n${insightsCss}`, target.name),
    'utf8'
  )
}
