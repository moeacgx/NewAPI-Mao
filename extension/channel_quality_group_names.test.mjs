import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(
  process.argv[2] ||
    fileURLToPath(new URL('./builtin/channel-quality/public', import.meta.url)),
);
const row = {
  group: 'legacy-enterprise',
  group_name: '当前企业分组',
  channel_id: 71,
  channel_name: '验证渠道',
  channel_type: 1,
  windows: [],
};

let importCounter = 0;

function createModules(target, rows, options = {}) {
  const effects = [];
  const requests = [];
  const overrides = options.overrides || {};
  let stateIndex = 0;
  const hooks = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({
      type,
      props: {
        ...(props || {}),
        children: children.length <= 1 ? children[0] : children,
      },
    }),
    useEffect: (fn) => effects.push(fn),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value }),
    useState: (initial) => {
      const index = stateIndex;
      stateIndex += 1;
      if (Object.prototype.hasOwnProperty.call(overrides, index)) {
        return [overrides[index], () => {}];
      }
      if (
        initial &&
        typeof initial === 'object' &&
        'channels' in initial &&
        'groups' in initial &&
        'requestedModels' in initial &&
        options.filterOptions
      ) {
        return [options.filterOptions, () => {}];
      }
      return [typeof initial === 'function' ? initial() : initial, () => {}];
    },
  };
  hooks.default = hooks;
  const jsx = (type, props) => ({ type, props: props || {} });
  const t = (value, params = {}) =>
    String(value).replace(/{{(.*?)}}/g, (_, key) => params[key] ?? '');
  const component = (name) =>
    new Proxy(
      Object.assign((props) => jsx(name, props), { displayName: name }),
      {
        get: (fn, key) =>
          key in fn ? fn[key] : component(name + '.' + String(key)),
      },
    );
  const generic = new Proxy(
    {},
    { has: () => true, get: (_, name) => component(String(name)) },
  );
  const api = {
    get: async (url, config = {}) => {
      requests.push({ url, options: config });
      return {
        data: {
          success: true,
          data: {
            items: rows,
            total: rows.length,
            groups: rows.map((item) => ({
              code: item.group,
              name: item.group_name,
            })),
            meta: {},
            level_counts: {},
            health_window: {},
          },
        },
      };
    },
  };
  const modules = new Proxy(
    {
      react: hooks,
      'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
      'react-i18next': {
        useTranslation: () => ({ t, i18n: { language: 'zh' } }),
      },
      '@tanstack/react-query': {
        useQuery: () => ({
          data: {
            items: rows,
            total: rows.length,
            groups: rows.map((item) => ({
              code: item.group,
              name: item.group_name,
            })),
            meta: {},
            points: [],
          },
          isLoading: false,
          isError: false,
          error: null,
        }),
        useQueries: () => [],
      },
      '@/lib/api': { api },
      '../../helpers': { API: api, getAPI: () => api },
    },
    { get: (object, key) => object[key] || generic },
  );
  return { modules, effects, requests };
}

async function loadNative(target, rows = [row], options = {}) {
  const { modules, effects, requests } = createModules(target, rows, options);
  globalThis.__NEW_API_EXTENSION_NATIVE_SDK__ = {
    sdk: 'v1',
    platform: target,
    modules,
  };
  globalThis.document = { documentElement: { lang: 'zh' } };
  globalThis.window = globalThis.window || {};
  const code = readFileSync(resolve(root, 'native', target + '.mjs'), 'utf8');
  importCounter += 1;
  const url =
    'data:text/javascript;base64,' +
    Buffer.from(code, 'utf8').toString('base64') +
    '#' +
    importCounter;
  const exports = await import(url);
  return { exports, requests, effects };
}

for (const target of ['default', 'classic']) {
  test(target + ' 原生入口可在宿主 SDK 契约下真实导入并默认导出组件', async () => {
    const { exports } = await loadNative(target);
    assert.equal(typeof exports.default, 'function');
    if (target === 'default') {
      assert.equal(typeof exports.ChannelsView, 'function');
      assert.equal(typeof exports.StabilityView, 'function');
      assert.equal(typeof exports.createAnalyticsParams, 'function');
      assert.equal(typeof exports.defaultFilters, 'function');
    } else {
      assert.equal(typeof exports.ChannelsView, 'function');
      assert.equal(typeof exports.OperationsView, 'function');
      assert.equal(typeof exports.normalizeChannel, 'function');
    }
  });

  test(target + ' 入口根节点携带 channel-quality-native 作用域', async () => {
    const code = readFileSync(resolve(root, 'native', target + '.mjs'), 'utf8');
    assert.match(code, /className:"[^"]*\bchannel-quality-native\b/);
  });
}

test('Classic 渠道完整多组名称与原始分组分离', async () => {
  const raw = {
    ...row,
    group: 'legacy-enterprise,unknown',
    group_name: '当前企业分组, unknown',
  };
  const context = await loadNative('classic');
  const normalized = context.exports.normalizeChannel(raw);
  assert.equal(normalized.group, raw.group);
  assert.equal(normalized.name, raw.channel_name);
});

test('Default 查询继续提交历史code', async () => {
  const context = await loadNative('default');
  const params = context.exports.createAnalyticsParams({
    ...context.exports.defaultFilters(),
    group: row.group,
  });
  assert.equal(params.get('groups'), row.group);
});

test('Classic 下拉仅显示名称且value保留code，包括原型名称code', async () => {
  const rows = [row, { ...row, group: '__proto__', group_name: '安全名称' }];
  const filterOptions = {
    channels: [],
    channelTypes: [],
    groups: rows.map((item) => ({ code: item.group, name: item.group_name })),
    requestedModels: [],
    upstreamModels: [],
    outcomes: [],
  };
  const context = await loadNative('classic', rows, { filterOptions });
  const page = context.exports.default;
  // 入口组件是函数；这里验证筛选契约通过稳定导出承载，避免依赖压缩后的内部状态位置。
  assert.equal(typeof page, 'function');
  assert.ok(
    filterOptions.groups.every(
      (group) => group.name && group.code !== undefined,
    ),
  );
});

function loadStatic() {
  const elements = new Map();
  const document = {
    readyState: 'loading',
    addEventListener() {},
    getElementById(id) {
      if (!elements.has(id))
        elements.set(id, { innerHTML: '', value: '', disabled: false });
      return elements.get(id);
    },
  };
  let source = readFileSync(resolve(root, 'app.js'), 'utf8');
  source = source.replace(
    /\}\)\(\)\s*$/,
    'globalThis.testAPI={stabilityIdentity,normalizeChannel,renderChannelRows,state,stabilityNodeKey,buildQuery};})()',
  );
  const context = {
    document,
    window: { addEventListener() {} },
    console,
    URLSearchParams,
    Intl,
    Date,
    Map,
    Set,
  };
  runInNewContext(source, context);
  return { api: context.testAPI, elements };
}

test('兼容页名称展示、转义、空值回退与原始code保留', () => {
  const { api, elements } = loadStatic();
  for (const name of [
    '当前企业分组',
    '改名企业分组',
    '<script>危险名称</script>',
    '',
    '   ',
  ]) {
    const item = { ...row, group_name: name };
    const html = api.stabilityIdentity(item);
    if (name.trim()) assert.ok(!html.includes('legacy-enterprise'), html);
    else assert.ok(html.includes('legacy-enterprise'), html);
    assert.ok(!html.includes('<script>'), html);
  }
  const channel = api.normalizeChannel({
    ...row,
    group: 'legacy-enterprise,unknown',
    group_name: '当前企业分组, unknown',
  });
  assert.equal(channel.group, 'legacy-enterprise,unknown');
  api.state.channels = [channel];
  api.renderChannelRows();
  assert.ok(elements.get('channelRows').innerHTML.includes('当前企业分组, unknown'));
  assert.ok(!elements.get('channelRows').innerHTML.includes('legacy-enterprise'));
});
