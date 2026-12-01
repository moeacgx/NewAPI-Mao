/*
Copyright (C) 2025 QuantumNous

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

import React, { useContext, useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Nav, Button } from '@douyinfe/semi-ui';
import { ChevronLeft } from 'lucide-react';
import { StatusContext } from '../../context/Status';
import { useNavigation } from '../../hooks/common/useNavigation';
import { getLucideIcon } from '../../helpers/render';
import { getCustomNavIcon } from '../../helpers/customNav';
import SkeletonWrapper from './components/SkeletonWrapper';
import { isPublicConsolePath } from './headerbar/consoleHeaderBehavior';

const SELECTED_COLOR = 'var(--semi-color-primary)';

// 账号控制台与管理路由。自定义导航可以指向任意地址，只信任 requireAuth 标记
// 会让未标记的私有目标重新出现在访客侧栏，因此按路径段再排除已知私有入口。
const PRIVATE_NAV_PREFIXES = [
  '/admin',
  '/affiliate',
  '/benefits',
  '/canvas',
  '/channels',
  '/chat',
  '/chat2link',
  '/console',
  '/dashboard',
  '/extensions',
  '/game-center',
  '/game-management',
  '/invoice-management',
  '/invoices',
  '/keys',
  '/log',
  '/mcp-management',
  '/model-deployment',
  '/models',
  '/notification-center',
  '/personal',
  '/playground',
  '/profile',
  '/prompt-center',
  '/redemption',
  '/redemption-codes',
  '/security-audit',
  '/settings',
  '/subscriptions',
  '/supplier-application-management',
  '/system-info',
  '/system-settings',
  '/task-plugins',
  '/ticket-management',
  '/tickets',
  '/token',
  '/usage-logs',
  '/user',
  '/users',
  '/wallet',
];

const isPrivateNavTarget = (link) => {
  // isExternal 同时覆盖绝对 URL 与“新标签打开”的内部链接，只能用来选择展示
  // 目标，不能当作公开/私有的权限判断。
  const target = link.isExternal ? link.externalLink : link.to;
  if (!target) return false;
  let url;
  try {
    url = new URL(String(target), window.location.origin);
  } catch {
    return false;
  }
  if (url.origin !== window.location.origin) return false;
  // 实际路由匹配不区分大小写，比较值同样规范化。
  const pathname = url.pathname.toLowerCase();
  // 供货商申请本身位于 /console 下，但它是允许匿名的公开页，不能按前缀排除。
  if (isPublicConsolePath(pathname)) return false;
  return PRIVATE_NAV_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
};

const parseJson = (value, label) => {
  if (!value) return null;
  try {
    return typeof value === 'string' ? JSON.parse(value) : value;
  } catch (error) {
    console.error(label, error);
    return null;
  }
};

/**
 * 访客侧边栏：用于允许匿名访问的公开控制台路由（供货商申请）。
 *
 * 沿用控制台侧栏的外观与折叠行为，只渲染公开导航；不挂载 SiderBar，
 * 因而不请求 /api/user/self、/api/extensions 等账号级接口。
 */
const GuestSiderBar = ({ collapsed = false, onSidebarToggle = () => {} }) => {
  const { t } = useTranslation();
  const location = useLocation();
  const [statusState] = useContext(StatusContext);

  const docsLink = statusState?.status?.docs_link || '';
  const headerNavModules = useMemo(
    () =>
      parseJson(statusState?.status?.HeaderNavModules, '解析顶栏模块配置失败:'),
    [statusState?.status?.HeaderNavModules],
  );
  const sidebarNavModules = useMemo(
    () =>
      parseJson(
        statusState?.status?.SidebarModulesAdmin,
        '解析侧边栏模块配置失败:',
      ),
    [statusState?.status?.SidebarModulesAdmin],
  );
  const { mainNavLinks } = useNavigation(
    t,
    docsLink,
    headerNavModules,
    sidebarNavModules,
  );

  const pricingRequireAuth = useMemo(() => {
    const pricing = headerNavModules?.pricing;
    return typeof pricing === 'object' && pricing !== null
      ? pricing.requireAuth === true
      : false;
  }, [headerNavModules]);

  const items = useMemo(
    () =>
      mainNavLinks
        // 访客只保留公开入口：控制台、需登录的自定义项、按配置需登录的模型广场
        // 以及已知的账号/管理路由都不出现。
        .filter(
          (link) =>
            link.itemKey !== 'console' &&
            link.requiresAuth !== true &&
            !(link.itemKey === 'pricing' && pricingRequireAuth) &&
            !isPrivateNavTarget(link),
        )
        .map((link) => ({
          itemKey: link.itemKey,
          text: link.text,
          to: link.isExternal ? link.externalLink : link.to,
          external: link.isExternal === true,
          iconName: link.iconName,
        })),
    [mainNavLinks, pricingRequireAuth],
  );

  const selectedKeys = useMemo(() => {
    const match = items.find((item) => item.to === location.pathname);
    return [match?.itemKey || 'supplier_application'];
  }, [items, location.pathname]);

  // 与账号侧栏一致：折叠状态写入 body，页面宽度通过 --sidebar-current-width 收缩。
  useEffect(() => {
    if (collapsed) {
      document.body.classList.add('sidebar-collapsed');
    } else {
      document.body.classList.remove('sidebar-collapsed');
    }
  }, [collapsed]);

  const renderItem = (item) => {
    const isSelected = selectedKeys.includes(item.itemKey);
    const textColor = isSelected ? SELECTED_COLOR : 'inherit';
    const icon = item.iconName
      ? getCustomNavIcon(item.iconName, isSelected)
      : getLucideIcon(item.itemKey, isSelected);

    return (
      <a
        key={item.itemKey}
        style={{ textDecoration: 'none' }}
        href={item.to}
        target={item.external ? '_blank' : undefined}
        rel={item.external ? 'noopener noreferrer' : undefined}
      >
        <Nav.Item
          itemKey={item.itemKey}
          text={
            <span
              className='truncate font-medium text-sm'
              style={{ color: textColor }}
            >
              {item.text}
            </span>
          }
          icon={
            <div className='sidebar-icon-container flex-shrink-0'>{icon}</div>
          }
        />
      </a>
    );
  };

  return (
    <div
      className='sidebar-container'
      style={{ width: 'var(--sidebar-current-width)' }}
    >
      <SkeletonWrapper
        loading={false}
        type='sidebar'
        className=''
        collapsed={collapsed}
        showAdmin={false}
      >
        <Nav
          className='sidebar-nav'
          defaultIsCollapsed={collapsed}
          isCollapsed={collapsed}
          selectedKeys={selectedKeys}
          itemStyle='sidebar-nav-item'
          hoverStyle='sidebar-nav-item:hover'
          selectedStyle='sidebar-nav-item-selected'
        >
          <div>
            {!collapsed && (
              <div className='sidebar-group-label'>{t('导航')}</div>
            )}
            {items.map((item) => renderItem(item))}
          </div>
        </Nav>
      </SkeletonWrapper>

      <div className='sidebar-collapse-button'>
        <SkeletonWrapper
          loading={false}
          type='button'
          width={collapsed ? 36 : 156}
          height={24}
          className='w-full'
        >
          <Button
            theme='outline'
            type='tertiary'
            size='small'
            icon={
              <ChevronLeft
                size={16}
                strokeWidth={2.5}
                color='var(--semi-color-text-2)'
                style={{
                  transform: collapsed ? 'rotate(180deg)' : 'rotate(0deg)',
                }}
              />
            }
            onClick={onSidebarToggle}
            icononly={collapsed}
            style={
              collapsed
                ? { width: 36, height: 24, padding: 0 }
                : { padding: '4px 12px', width: '100%' }
            }
          >
            {!collapsed ? t('收起侧边栏') : null}
          </Button>
        </SkeletonWrapper>
      </div>
    </div>
  );
};

export default GuestSiderBar;
