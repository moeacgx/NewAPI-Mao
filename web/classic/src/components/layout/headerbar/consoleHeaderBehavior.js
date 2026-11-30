export const isConsolePath = (pathname) =>
  pathname === '/console' || pathname.startsWith('/console/');

export const isConsoleHomePath = (pathname) =>
  pathname === '/console' || pathname === '/console/';

export const shouldRenderConsoleSidebarToggle = ({
  isConsoleRoute,
  isMobile,
}) => Boolean(isConsoleRoute && isMobile);

// 允许匿名访问的公开控制台路由（供货商申请）。访客在这些路由上也保留侧栏外观，
// 但只渲染公开导航，不挂载 SiderBar 的账号级数据请求。
export const isPublicConsolePath = (pathname) =>
  pathname === '/console/supplier-applications' ||
  pathname === '/console/supplier-applications/';

export const shouldRenderConsoleSidebar = ({
  isConsoleRoute,
  isMobile,
  drawerOpen,
  hasUser,
  allowGuest = false,
}) =>
  Boolean(
    isConsoleRoute && (hasUser || allowGuest) && (!isMobile || drawerOpen),
  );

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
