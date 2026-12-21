// 实际路由匹配不区分大小写（react-router 默认 caseSensitive: false），
// 路径判断必须使用同一语义，否则混合大小写的公开页/控制台页会误判。
const normalizePathname = (pathname) => String(pathname || '').toLowerCase();

export const isConsolePath = (pathname) => {
  const normalized = normalizePathname(pathname);
  return normalized === '/console' || normalized.startsWith('/console/');
};

export const isConsoleHomePath = (pathname) => {
  const normalized = normalizePathname(pathname);
  return normalized === '/console' || normalized === '/console/';
};

export const shouldRenderConsoleSidebarToggle = ({
  isConsoleRoute,
  isMobile,
}) => Boolean(isConsoleRoute && isMobile);

// 允许匿名访问的公开控制台路由（供货商申请）。访客在这些路由上也保留侧栏外观，
// 但只渲染公开导航，不挂载 SiderBar 的账号级数据请求。
export const isPublicConsolePath = (pathname) => {
  const normalized = normalizePathname(pathname);
  return (
    normalized === '/console/supplier-applications' ||
    normalized === '/console/supplier-applications/'
  );
};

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
