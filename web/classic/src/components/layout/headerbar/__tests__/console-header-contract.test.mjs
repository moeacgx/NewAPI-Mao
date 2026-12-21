import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  getConsoleSidebarToggleState,
  isConsolePath,
  isConsoleHomePath,
  isPublicConsolePath,
  shouldRenderConsoleSidebar,
  shouldRenderConsoleSidebarToggle,
} from '../consoleHeaderBehavior.js';

const readSource = (relativePath) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

test('控制台首页识别 /console、/console/，且 query/hash 由 pathname 自然忽略', () => {
  assert.equal(isConsoleHomePath('/console'), true);
  assert.equal(isConsoleHomePath('/console/'), true);

  const queryLocation = new URL('https://example.test/console?tab=usage');
  const hashLocation = new URL('https://example.test/console/#overview');

  assert.equal(isConsoleHomePath(queryLocation.pathname), true);
  assert.equal(isConsoleHomePath(hashLocation.pathname), true);
  assert.equal(isConsoleHomePath('/console/channel'), false);
});

test('控制台路由按路径段匹配，避免误判相邻路径', () => {
  assert.equal(isConsolePath('/console'), true);
  assert.equal(isConsolePath('/console/'), true);
  assert.equal(isConsolePath('/console/channel'), true);
  assert.equal(isConsolePath('/console/extensions/module/page'), true);
  assert.equal(isConsolePath('/consolex'), false);
  assert.equal(isConsolePath('/console-preview'), false);
});

test('侧栏按钮在桌面和移动端使用各自的打开状态', () => {
  assert.deepEqual(
    getConsoleSidebarToggleState({
      isMobile: false,
      drawerOpen: false,
      collapsed: true,
    }),
    { isOpen: false, ariaLabel: '打开侧边栏' },
  );
  assert.deepEqual(
    getConsoleSidebarToggleState({
      isMobile: false,
      drawerOpen: false,
      collapsed: false,
    }),
    { isOpen: true, ariaLabel: '关闭侧边栏' },
  );
  assert.deepEqual(
    getConsoleSidebarToggleState({
      isMobile: true,
      drawerOpen: true,
      collapsed: true,
    }),
    { isOpen: true, ariaLabel: '关闭侧边栏' },
  );
});

test('桌面不渲染侧栏入口，移动端保持默认入口', () => {
  assert.equal(
    shouldRenderConsoleSidebarToggle({
      isConsoleRoute: true,
      isMobile: false,
      showOnDesktop: false,
    }),
    false,
  );
  assert.equal(
    shouldRenderConsoleSidebarToggle({
      isConsoleRoute: true,
      isMobile: false,
      showOnDesktop: true,
    }),
    false,
  );
  assert.equal(
    shouldRenderConsoleSidebarToggle({
      isConsoleRoute: true,
      isMobile: true,
      showOnDesktop: false,
    }),
    true,
  );
});

test('PageLayout 将唯一侧栏状态传给 HeaderBar 和 SiderBar', () => {
  const headerBarSource = readSource('../index.jsx');
  const templateSource = readSource('../PricingTemplateHeader.jsx');
  const pageLayoutSource = readSource('../../PageLayout.jsx');
  const siderBarSource = readSource('../../SiderBar.jsx');
  const headerHookSource = readSource(
    '../../../../hooks/common/useHeaderBar.js',
  );

  assert.match(
    headerBarSource,
    /location\.pathname === '\/pricing' \|\| isConsoleShellRoute/,
  );
  assert.match(headerBarSource, /consoleSidebarToggle=\{/);
  assert.doesNotMatch(headerBarSource, /showOnDesktop/);
  assert.match(headerBarSource, /isConsoleMode=\{isConsoleShellRoute\}/);
  assert.match(
    headerBarSource,
    /location\.pathname\.toLowerCase\(\) === '\/notification-center'/,
  );
  const headerHookResult = headerBarSource.match(
    /const \{([\s\S]*?)\} = useHeaderBar\(/,
  );
  assert.ok(headerHookResult);
  assert.doesNotMatch(headerHookResult[1], /\bcollapsed\b/);
  assert.match(
    templateSource,
    /const \[mobileOpen, setMobileOpen\] = React\.useState\(false\)/,
  );
  assert.match(templateSource, /setMobileOpen\(\(open\) => !open\)/);
  assert.match(templateSource, /isConsoleMode && consoleSidebarToggle/);
  assert.match(
    pageLayoutSource,
    /const \[collapsed, toggleCollapsed, setCollapsed\] = useSidebarCollapsed\(\);/,
  );
  assert.match(pageLayoutSource, /<HeaderBar[\s\S]*?collapsed=\{collapsed\}/);
  assert.match(
    pageLayoutSource,
    /<SiderBar[\s\S]*?collapsed=\{collapsed\}[\s\S]*?onSidebarToggle=\{toggleCollapsed\}/,
  );
  assert.match(pageLayoutSource, /isConsolePath\(location\.pathname\)/);
  assert.match(headerHookSource, /isConsolePath\(location\.pathname\)/);
  assert.doesNotMatch(pageLayoutSource, /startsWith\('\/console'\)/);
  assert.doesNotMatch(headerHookSource, /startsWith\('\/console'\)/);
  assert.doesNotMatch(siderBarSource, /useSidebarCollapsed/);
  assert.doesNotMatch(headerHookSource, /useSidebarCollapsed/);
});

test('公开控制台路径只匹配供货商申请页，且与路由一样不区分大小写', () => {
  assert.equal(isPublicConsolePath('/console/supplier-applications'), true);
  assert.equal(isPublicConsolePath('/console/supplier-applications/'), true);
  assert.equal(isPublicConsolePath('/Console/Supplier-Applications'), true);
  assert.equal(isPublicConsolePath('/Console/Supplier-Applications/'), true);
  assert.equal(
    isPublicConsolePath('/console/supplier-application-management'),
    false,
  );
  assert.equal(isPublicConsolePath('/console/token'), false);
  assert.equal(isPublicConsolePath('/console'), false);
  // 控制台路径判断同样跟随实际路由的大小写语义。
  assert.equal(isConsolePath('/Console'), true);
  assert.equal(isConsolePath('/Console/Token'), true);
  assert.equal(isConsoleHomePath('/Console/'), true);
  assert.equal(isConsolePath('/consolex'), false);
});

test('访客在公开控制台路由上保留侧栏，登录后沿用既有桌面/移动规则', () => {
  // 匿名访客在公开路由桌面常驻，移动端仅在抽屉展开时出现。
  assert.equal(
    shouldRenderConsoleSidebar({
      isConsoleRoute: true,
      isMobile: false,
      drawerOpen: false,
      hasUser: false,
      allowGuest: true,
    }),
    true,
  );
  assert.equal(
    shouldRenderConsoleSidebar({
      isConsoleRoute: true,
      isMobile: true,
      drawerOpen: false,
      hasUser: false,
      allowGuest: true,
    }),
    false,
  );
  assert.equal(
    shouldRenderConsoleSidebar({
      isConsoleRoute: true,
      isMobile: true,
      drawerOpen: true,
      hasUser: false,
      allowGuest: true,
    }),
    true,
  );
  // 其它控制台路由没有访客许可，匿名时不挂载侧栏。
  assert.equal(
    shouldRenderConsoleSidebar({
      isConsoleRoute: true,
      isMobile: false,
      drawerOpen: false,
      hasUser: false,
      allowGuest: false,
    }),
    false,
  );
  // 登录后与原规则一致。
  assert.equal(
    shouldRenderConsoleSidebar({
      isConsoleRoute: true,
      isMobile: false,
      drawerOpen: false,
      hasUser: true,
    }),
    true,
  );
  assert.equal(
    shouldRenderConsoleSidebar({
      isConsoleRoute: true,
      isMobile: true,
      drawerOpen: false,
      hasUser: true,
    }),
    false,
  );
  assert.equal(
    shouldRenderConsoleSidebar({
      isConsoleRoute: false,
      isMobile: false,
      drawerOpen: false,
      hasUser: true,
    }),
    false,
  );
});

test('PageLayout 在公开路由切换访客侧栏，HeaderBar 保持控制台页头', () => {
  const pageLayoutSource = readSource('../../PageLayout.jsx');
  const headerBarSource = readSource('../index.jsx');
  const guestSiderSource = readSource('../../GuestSiderBar.jsx');

  assert.match(pageLayoutSource, /shouldRenderConsoleSidebar\(\{/);
  assert.match(pageLayoutSource, /allowGuest: isGuestConsoleRoute/);
  assert.match(
    pageLayoutSource,
    /!hasUser && isPublicConsolePath\(location\.pathname\)/,
  );
  assert.match(pageLayoutSource, /<SiderBar[\s\S]*?<GuestSiderBar/);
  // 访客侧栏不挂载账号侧栏，因此没有用户、扩展等账号级请求。
  assert.doesNotMatch(guestSiderSource, /helpers\/api/i);
  assert.doesNotMatch(guestSiderSource, /\bAPI\.(get|post|put|delete)\b/);
  assert.doesNotMatch(guestSiderSource, /useSidebar\b/);
  assert.doesNotMatch(guestSiderSource, /useUserPermissions/);
  assert.match(
    headerBarSource,
    /const isConsoleShellRoute =\s*isConsoleRoute \|\|\s*location\.pathname\.toLowerCase\(\) === '\/notification-center';/,
  );
  // 移动开关只在确实会渲染侧栏时出现：登录用户，或允许匿名的公开控制台页。
  assert.match(
    headerBarSource,
    /const hasConsoleSidebar =\s*isConsoleRoute &&\s*\(Boolean\(userState\?\.user\) \|\| isPublicConsolePath\(location\.pathname\)\);/,
  );
  assert.match(headerBarSource, /isConsoleRoute=\{hasConsoleSidebar\}/);
  assert.doesNotMatch(
    headerBarSource,
    /isConsoleRoute=\{isConsoleShellRoute\}/,
  );
});
