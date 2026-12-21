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
import { Database } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { formatPercent } from '@/lib/format'

export function CachePercentageBadge(props: { percentage: number | null }) {
  return (
    <Badge
      variant='default'
      className='h-5 gap-[3px] rounded-full border border-info/30 bg-info/10 px-1.5 py-0 text-[10px] leading-none font-semibold text-info'
    >
      <Database aria-hidden='true' className='size-3 shrink-0' />
      <span>
        {props.percentage == null ? '—' : formatPercent(props.percentage)}
      </span>
    </Badge>
  )
}
