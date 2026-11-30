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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AuthenticatedLayout } from '@/components/layout/components/authenticated-layout'
import { SectionPageLayout } from '@/components/layout/components/section-page-layout'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuthStore } from '@/stores/auth-store'

import { SupplierApplicationForm } from './application-form'
import { SupplierApplicationsGuestLayout } from './guest-layout'
import { MySupplierSubmissions } from './my-submissions'

export function SupplierApplications() {
  const { t } = useTranslation()
  const auth = useAuthStore((state) => state.auth)
  const [tab, setTab] = useState('submit')
  const isAuthenticated = Boolean(auth.user && auth.accessToken)

  const panels = (
    <>
      <Alert variant='destructive' className='mb-4'>
        <AlertTitle>{t('Do not enter API keys here')}</AlertTitle>
        <AlertDescription>
          {t('Supplier applications do not require API keys, passwords, or access credentials.')}
        </AlertDescription>
      </Alert>
      {isAuthenticated ? <Tabs value={tab} onValueChange={setTab} className='space-y-6'>
        <TabsList className='max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto'>
          <TabsTrigger value='submit'>
            {t('Submit application')}
          </TabsTrigger>
          <TabsTrigger value='mine'>{t('My submissions')}</TabsTrigger>
        </TabsList>
        {/* Keep the form mounted so a half-filled draft survives tab switches. */}
        <TabsContent value='submit' keepMounted>
          <SupplierApplicationForm onSubmitted={() => setTab('mine')} />
        </TabsContent>
        <TabsContent value='mine'>
          <MySupplierSubmissions />
        </TabsContent>
      </Tabs> : <SupplierApplicationForm onSubmitted={() => undefined} />}
    </>
  )

  // Anonymous visitors keep the public navigation in the same console shell.
  // The signed-in app shell pulls account-scoped sidebar data, so it only
  // mounts after authentication.
  if (!isAuthenticated) {
    return (
      <SupplierApplicationsGuestLayout>
        <SectionPageLayout>
          <SectionPageLayout.Title>
            {t('Supplier Application')}
          </SectionPageLayout.Title>
          <SectionPageLayout.Content>
            <div className='space-y-4'>
              <Card>
                <CardContent>{panels}</CardContent>
              </Card>
            </div>
          </SectionPageLayout.Content>
        </SectionPageLayout>
      </SupplierApplicationsGuestLayout>
    )
  }

  return (
    <AuthenticatedLayout>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          {t('Supplier Application')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='space-y-4'>
            <Card>
              <CardContent>{panels}</CardContent>
            </Card>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>
    </AuthenticatedLayout>
  )
}
