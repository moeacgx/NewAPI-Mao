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

import { AppHeader } from '@/components/layout/components/app-header'
import { NavGroup } from '@/components/layout/components/nav-group'
import { LanguageSwitcher } from '@/components/language-switcher'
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

const CONSOLE_HOME_HREF = '/dashboard'

/**
 * Signed-out shell for the public supplier application page.
 *
 * It reuses the console header and sidebar components so the page keeps the
 * site navigation and the familiar layout, but it only feeds them the public
 * top navigation. Account-scoped entries (console, links flagged
 * `requiresAuth`) stay hidden, so mounting the shell never asks the account
 * APIs for data and never redirects to sign in.
 */
export function SupplierApplicationsGuestLayout(props: {
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const links = useTopNavLinks()
  const publicLinks = links.filter(
    (link) => !link.requiresAuth && link.href !== CONSOLE_HOME_HREF
  )

  return (
    <SidebarProvider className='flex-col'>
      <AppHeader
        navLinks={publicLinks}
        showSearch={false}
        showNotifications={false}
        showConfigDrawer={false}
        showProfileDropdown={false}
        rightContent={
          <div className='ms-auto flex min-w-0 flex-1 items-center justify-end gap-1 sm:gap-2'>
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
        }
      />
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
