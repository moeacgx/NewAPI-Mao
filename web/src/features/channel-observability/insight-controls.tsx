/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

import { healthMeta, formatRatio } from './insights'
import type { HealthLevel } from './types'

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div
      className='flex flex-wrap items-center gap-1'
      role='group'
      aria-label={label}
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <Button
            key={String(option.value)}
            type='button'
            size='sm'
            variant={active ? 'secondary' : 'ghost'}
            aria-pressed={active}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        )
      })}
    </div>
  )
}

export function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  return (
    <Input
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      className='w-full sm:w-64'
    />
  )
}

export function HealthBadge({ level }: { level?: HealthLevel }) {
  const { t } = useTranslation()
  const meta = healthMeta(level)
  return (
    <Badge variant='outline' className={`cq-health cq-health-${meta.tone}`}>
      <span className='cq-dot' aria-hidden='true' />
      {t(meta.label)}
    </Badge>
  )
}

export function RatioBadge({
  value,
  numerator,
  denominator,
  name,
}: {
  value: number | null | undefined
  numerator?: number | null
  denominator?: number | null
  name: string
}) {
  const { t } = useTranslation()
  const known =
    value !== null && value !== undefined && Number.isFinite(value)
  return (
    <span
      className='cq-ratio'
      title={
        known
          ? t('{{name}}: {{value}} ({{numerator}} / {{denominator}})', {
              name,
              value: formatRatio(value),
              numerator: numerator ?? '—',
              denominator: denominator ?? '—',
            })
          : t('{{name}}: denominator unknown', { name })
      }
    >
      <span className='cq-ratio-value'>{formatRatio(value)}</span>
      <span className='cq-ratio-denom'>
        {numerator ?? '—'} / {denominator ?? '—'}
      </span>
    </span>
  )
}
