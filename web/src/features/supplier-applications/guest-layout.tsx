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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { LanguageSwitcher } from '@/components/language-switcher'
import { Header } from '@/components/layout/components/header'
import { NavGroup } from '@/components/layout/components/nav-group'
import { SystemBrand } from '@/components/layout/components/system-brand'
import { TopNav } from '@/components/layout/components/top-nav'
import { ThemeSwitch } from '@/components/theme-switch'
import { Button } from '@/components/ui/button'
import {
  Sidebar,
  SidebarContent,
  SidebarInset,
  SidebarProvider,
  SidebarRail,
} from '@/components/ui/sidebar'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'
import { getCustomNavIcon } from '@/lib/custom-nav'
import { cn } from '@/lib/utils'

/**
 * Account console and management routes. Public navigation can be configured
 * with custom targets, so `requiresAuth` alone is not enough: a private target
 * that was never flagged would still surface in the guest navigation.
 */
const PRIVATE_NAV_PREFIXES = [
  '/admin',
  '/affiliate',
  '/affiliate-management',
  '/benefits',
  '/canvas',
  '/channels',
  '/chat',
  '/chat2link',
  '/console',
  '/dashboard',
  '/errors',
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
]

/**
 * Signed-out shell for the public supplier application page.
 *
 * It reuses the console header and sidebar components so the page keeps the
 * site navigation and the familiar layout, but it only feeds them the public
 * top navigation. Account-scoped entries (console, links flagged
 * `requiresAuth`, known private targets) stay hidden, so mounting the shell
 * never asks the account APIs for data and never redirects to sign in.
 */
export function SupplierApplicationsGuestLayout(props: {
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const links = useTopNavLinks()
  const publicLinks = links.filter((link) => {
    if (link.requiresAuth) return false
    let target: URL
    try {
      target = new URL(link.href, window.location.origin)
    } catch {
      return true
    }
    // `external` is presentation only (custom nav also sets it for
    // openInNewTab), so same-origin targets always follow the path rules,
    // whether the URL was written as a relative path or an absolute one.
    if (target.origin !== window.location.origin) return true
    // Routes match case-insensitively, so the comparison must too.
    const pathname = target.pathname.toLowerCase()
    return !PRIVATE_NAV_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )
  })

  return (
    <SidebarProvider className='flex-col'>
      <Header>
        <div className='max-w-24 min-w-0 sm:max-w-52 [&>a]:max-w-full [&>a]:min-w-0 [&>a>div]:shrink-0'>
          <SystemBrand variant='inline' />
        </div>
        <div className='ms-auto flex min-w-0 flex-1 items-center justify-end gap-1 sm:gap-2 [&>button]:shrink-0'>
          <div className='min-w-0 shrink-0 lg:flex-1 lg:shrink'>
            <TopNav links={publicLinks} />
          </div>
          <LanguageSwitcher />
          <ThemeSwitch />
          <Button
            size='sm'
            className='h-8 rounded-lg px-3.5 text-xs font-medium'
            render={<Link to='/sign-in' />}
          >
            {t('Sign in')}
          </Button>
        </div>
      </Header>
      <div className='flex min-h-0 w-full flex-1'>
        <Sidebar collapsible='icon' variant='inset'>
          <SidebarContent className='py-2'>
            <NavGroup
              title={t('Navigation')}
              items={publicLinks.map((link) => ({
                title: t(link.title),
                url: link.href,
                icon: getCustomNavIcon(link.icon) ?? undefined,
                external: link.external === true,
              }))}
            />
          </SidebarContent>
          <SidebarRail />
        </Sidebar>
        <SidebarInset
          className={cn(
            '@container/content',
            'h-[calc(100svh-var(--app-header-height,0px))]',
            'min-h-0 overflow-hidden',
            'peer-data-[variant=inset]:h-[calc(100svh-var(--app-header-height,0px)-(var(--spacing)*4))]'
          )}
        >
          {props.children}
        </SidebarInset>
      </div>
    </SidebarProvider>
  )
}
