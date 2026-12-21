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
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import {
  isValidCCSwitchAddress,
  resolveCCSwitchAddresses,
} from '@/features/keys/lib/cc-switch'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { useAuthStore } from '@/stores/auth-store'

import { ConnectGuide } from '../../../shared/connect-guide'
import type { Guide, Tool } from '../../../shared/connect-guide/catalog'
import { providerFor } from '../../../shared/connect-guide/config'
import { guideHost } from './host'

export function ConnectionGuide(props: { page: Guide; tool: Tool }) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const { systemName } = useSystemConfig()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const provider = providerFor(
    systemName,
    resolveCCSwitchAddresses(status),
    isValidCCSwitchAddress
  )
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Connection guide')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <ConnectGuide
          key={userId}
          page={props.page}
          tool={props.tool}
          provider={provider}
          host={guideHost}
        />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
