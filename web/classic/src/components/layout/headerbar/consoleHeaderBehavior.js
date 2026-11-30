export const isConsolePath = (pathname) =>
  pathname === '/console' || pathname.startsWith('/console/');

export const isConsoleHomePath = (pathname) =>
  pathname === '/console' || pathname === '/console/';

export const shouldRenderConsoleSidebarToggle = ({
  isConsoleRoute,
  isMobile,
}) => Boolean(isConsoleRoute && isMobile);

// 公开的控制台路由（供货商申请）允许匿名访问。没有登录态时不挂载侧栏，
// 避免匿名浏览触发 /api/user/self、/api/extensions 等账号级请求。
export const shouldRenderConsoleSidebar = ({
  isConsoleRoute,
  isMobile,
  drawerOpen,
  hasUser,
}) => Boolean(isConsoleRoute && hasUser && (!isMobile || drawerOpen));

export const getConsoleSidebarToggleState = ({
  isMobile,
  drawerOpen,
  collapsed,
}) => {
  const isOpen = isMobile ? drawerOpen : !collapsed;

  return {
    isOpen,
    ariaLabel: isOpen ? '关闭侧边栏' : '打开侧边栏',
  };
};
