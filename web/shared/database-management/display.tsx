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
import { ChevronLeft, ChevronRight, LoaderCircle, type LucideIcon } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useDatabaseHost, type TableRow } from './host'

export function useDisplay() {
  const { i18n } = useTranslation()
  const language = i18n.resolvedLanguage || i18n.language
  return useMemo(() => {
    const locale = language?.replace('zhCN', 'zh-CN').replace('zhTW', 'zh-TW')
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
    const date = new Intl.DateTimeFormat(locale, {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    })
    function bytes(value: number) {
      if (!(value >= 0)) return '—'
      const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
      let index = 0
      while (value >= 1024 && index < units.length - 1) {
        value /= 1024
        index++
      }
      return number.format(value) + ' ' + units[index]
    }
    function duration(ms: number) {
      if (!(ms >= 0)) return '—'
      const units = [
        ['day', 86400000], ['hour', 3600000], ['minute', 60000], ['second', 1000], ['millisecond', 1],
      ] as const
      const [unit, divisor] = units.find(([, size]) => ms >= size) || units[4]
      return (ms / divisor).toLocaleString(locale, { style: 'unit', unit, maximumFractionDigits: 2 })
    }
    return {
      bytes, duration,
      time: (seconds?: number) => seconds && seconds > 0 ? date.format(seconds * 1000) : '—',
      count: (value?: number) => value != null && value >= 0 ? number.format(value) : '—',
      percent: (value: number) => value.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 2 }),
    }
  }, [language])
}

export function Metric(props: {
  icon: LucideIcon
  label: string
  children: ReactNode
  warning?: boolean
}) {
  return (
    <div className='dbm-metric' data-warning={props.warning}>
      <span className='dbm-symbol'><props.icon size={17} aria-hidden /></span>
      <div>
        <span className='dbm-muted'>{props.label}</span>
        <strong>{props.children}</strong>
      </div>
    </div>
  )
}

export function Notice(props: { children: ReactNode; error?: boolean; loading?: boolean }) {
  return (
    <div className='dbm-notice' role={props.error ? 'alert' : 'status'}>
      {props.loading && <LoaderCircle className='dbm-spin' size={16} aria-hidden />}
      {props.children}
    </div>
  )
}

// 只创建当页的单元格，避免短间隔备份产生大量同时挂载的校验按钮。
export function PagedTable<T>(props: {
  headings: string[]
  data: T[]
  row: (item: T) => TableRow
}) {
  const { t } = useTranslation()
  const { Table, Button } = useDatabaseHost()
  const [page, setPage] = useState(0)
  const pageSize = 15
  const pages = Math.ceil(props.data.length / pageSize)
  const current = Math.min(page, Math.max(0, pages - 1))
  const first = current * pageSize
  if (!props.data.length) return <Notice>{t('No data')}</Notice>
  return (
    <>
      <Table
        headings={props.headings}
        rows={props.data.slice(first, first + pageSize).map(props.row)}
      />
      {pages > 1 && (
        <div className='dbm-row dbm-pager'>
          <Button disabled={current === 0} onClick={() => setPage(current - 1)}>
            <ChevronLeft size={15} aria-hidden />{t('Previous')}
          </Button>
          <span className='dbm-muted'>{current + 1} / {pages}</span>
          <Button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>
            {t('Next')}<ChevronRight size={15} aria-hidden />
          </Button>
        </div>
      )}
    </>
  )
}
