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
import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

import { ConnectionGuide } from '@/features/connect-guide'

import { isGuide } from '../../../../shared/connect-guide/catalog'

export const Route = createFileRoute('/_authenticated/connect/$guide')({
  validateSearch: z.object({
    tool: z.enum(['cc-switch', 'magpie']).optional().catch(undefined),
  }),
  beforeLoad: ({ params }) => {
    if (!isGuide(params.guide)) {
      throw redirect({
        to: '/connect/$guide',
        params: { guide: 'cc-switch' },
        replace: true,
      })
    }
    return { guide: params.guide }
  },
  component: GuideRoute,
})

function GuideRoute() {
  const { guide } = Route.useRouteContext()
  const { tool } = Route.useSearch()
  return (
    <ConnectionGuide
      page={guide}
      tool={
        guide === 'magpie' || guide === 'cc-switch'
          ? guide
          : (tool ?? 'cc-switch')
      }
    />
  )
}
