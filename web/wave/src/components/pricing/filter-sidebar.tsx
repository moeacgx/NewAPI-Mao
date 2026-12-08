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

import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  BILLING_ORDER,
  CONTEXT_BUCKETS,
  countFor,
  getBillingKind,
  getBillingLabelKey,
  getContextBucket,
  getEndpointGroups,
  getVendorGroups,
  type BillingKind,
  type ContextBucketKey,
  type SquareFilters,
} from '../../lib/catalog'
import type { PricingData, PricingModel } from '../../lib/pricing'

export type FilterSidebarProps = {
  data: PricingData
  models: PricingModel[]
  filters: SquareFilters
  onChange: (next: SquareFilters) => void
  onReset: () => void
  idPrefix: string
  /** The drawer already renders its own title and reset row. */
  showHead?: boolean
}

function useEndpointLabel() {
  const { t } = useTranslation()
  return (endpoint: string) => {
    switch (endpoint) {
      case 'openai':
        return t('Chat')
      case 'openai-response':
        return t('Response')
      case 'image-generation':
        return t('Image')
      case 'embeddings':
        return t('Embeddings')
      case 'openai-video':
        return t('Video')
      case 'jina-rerank':
        return t('Rerank')
      default:
        // Unknown dashboard endpoint keys are still readable when capitalised.
        return endpoint.charAt(0).toUpperCase() + endpoint.slice(1)
    }
  }
}

function toggle(list: string[], value: string): string[] {
  return list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value]
}

export function FilterSidebar(props: FilterSidebarProps) {
  const { t } = useTranslation()
  const endpointLabel = useEndpointLabel()
  const { data, models, filters } = props

  const vendors = useMemo(() => getVendorGroups(data), [data])
  const endpoints = useMemo(() => getEndpointGroups(data), [data])

  const [vendorFilter, setVendorFilter] = useState('')
  const [vendorsOpen, setVendorsOpen] = useState(true)

  const visibleVendors = useMemo(() => {
    const needle = vendorFilter.trim().toLowerCase()
    if (!needle) return vendors
    return vendors.filter((vendor) => vendor.name.toLowerCase().includes(needle))
  }, [vendors, vendorFilter])

  const billingCounts = useMemo(() => {
    const result = new Map<BillingKind, number>()
    for (const kind of BILLING_ORDER) {
      result.set(
        kind,
        countFor(models, filters, 'billing', (model) => getBillingKind(model) === kind)
      )
    }
    return result
  }, [models, filters])

  const contextCounts = useMemo(() => {
    const result = new Map<ContextBucketKey, number>()
    for (const bucket of CONTEXT_BUCKETS) {
      result.set(
        bucket.key,
        countFor(
          models,
          filters,
          'context',
          (model) => getContextBucket(model.context_length) === bucket.key
        )
      )
    }
    return result
  }, [models, filters])

  const set = (patch: Partial<SquareFilters>) =>
    props.onChange({ ...filters, ...patch })

  const sectionIds = (key: string) => `${props.idPrefix}-${key}`

  return (
    <div className="wave-square-filters">
      {props.showHead === false ? null : (
        <div className="wave-square-filters-head">
          <span>{t('Filter')}</span>
          <button type="button" className="wave-square-reset" onClick={props.onReset}>
            {t('Reset')}
          </button>
        </div>
      )}

      <fieldset className="wave-square-fieldset">
        <legend>{t('Vendor')}</legend>
        <div className="wave-square-vendor-search">
          <input
            type="search"
            value={vendorFilter}
            placeholder={t('Search vendors')}
            aria-label={t('Search vendors')}
            onChange={(event) => setVendorFilter(event.target.value)}
          />
        </div>
        <ul className={vendorsOpen ? '' : 'is-collapsed'} id={sectionIds('vendors')}>
          {visibleVendors.map((vendor) => {
            const checked = filters.vendors.includes(vendor.name)
            return (
              <li key={vendor.name}>
                <label>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      set({ vendors: toggle(filters.vendors, vendor.name) })
                    }
                  />
                  <span>{vendor.name}</span>
                  <small>{vendor.count}</small>
                </label>
              </li>
            )
          })}
        </ul>
        {visibleVendors.length === 0 ? (
          <p className="wave-square-missing">
            {vendorFilter.trim()
              ? t('No vendors match this search.')
              : t('No vendors available yet.')}
          </p>
        ) : null}
        {visibleVendors.length > 8 ? (
          <button
            type="button"
            className="wave-square-more"
            aria-expanded={vendorsOpen}
            aria-controls={sectionIds('vendors')}
            onClick={() => setVendorsOpen((open) => !open)}
          >
            {vendorsOpen ? t('Show less') : t('Show all')}
          </button>
        ) : null}
      </fieldset>

      <fieldset className="wave-square-fieldset">
        <legend>{t('Pricing type')}</legend>
        <ul>
          <li>
            <label>
              <input
                type="radio"
                name={sectionIds('billing')}
                checked={filters.billing === 'all'}
                onChange={() => set({ billing: 'all' })}
              />
              <span>{t('All Models')}</span>
              <small>{models.length}</small>
            </label>
          </li>
          {BILLING_ORDER.map((kind) => (
            <li key={kind}>
              <label>
                <input
                  type="radio"
                  name={sectionIds('billing')}
                  checked={filters.billing === kind}
                  onChange={() => set({ billing: kind })}
                />
                <span>{t(getBillingLabelKey(kind))}</span>
                <small>{billingCounts.get(kind) ?? 0}</small>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="wave-square-fieldset">
        <legend>{t('Context window')}</legend>
        <ul>
          {CONTEXT_BUCKETS.map((bucket) => (
            <li key={bucket.key}>
              <label>
                <input
                  type="radio"
                  name={sectionIds('context')}
                  checked={filters.context === bucket.key}
                  onChange={() => set({ context: bucket.key })}
                />
                <span>{bucket.label}</span>
                <small>{contextCounts.get(bucket.key) ?? 0}</small>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="wave-square-fieldset">
        <legend>{t('Endpoint type')}</legend>
        <ul>
          {endpoints.map((endpoint) => (
            <li key={endpoint.key}>
              <label>
                <input
                  type="checkbox"
                  checked={filters.endpoints.includes(endpoint.key)}
                  onChange={() =>
                    set({ endpoints: toggle(filters.endpoints, endpoint.key) })
                  }
                />
                <span>{endpointLabel(endpoint.key)}</span>
                <small>{endpoint.count}</small>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
    </div>
  )
}
