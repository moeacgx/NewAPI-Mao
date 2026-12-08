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

import { QUOTA_TYPE_VALUES } from '@/features/pricing/constants'
import { getModelPriceUnit } from '@/features/pricing/lib/model-helpers'

import {
  getModelModalities,
  getVendorName,
  type ModalityKey,
  type PricingData,
  type PricingModel,
} from './pricing'

/**
 * Catalog derivations for the model square.
 *
 * Every count, category and bucket is computed from the `/api/pricing`
 * payload the server sent. Nothing here invents a model, vendor, price or
 * availability number: a field the backend does not expose is simply absent.
 */

export type CategoryKey =
  | ModalityKey
  | 'other'

export const CATEGORY_ORDER: CategoryKey[] = [
  'text',
  'image',
  'video',
  'audio',
  'embedding',
  'rerank',
  'other',
]

/** A model belongs to one category: the primary modality it is sold for. */
export function getModelCategory(model: PricingModel): CategoryKey {
  const modalities = getModelModalities(model)
  if (modalities.length === 0) return 'other'
  const priority: ModalityKey[] = [
    'text',
    'image',
    'video',
    'audio',
    'embedding',
    'rerank',
  ]
  for (const key of priority) {
    if (modalities.includes(key)) return key
  }
  return 'other'
}

export function getCategoryLabelKey(category: CategoryKey): string {
  switch (category) {
    case 'image':
      return 'Image'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Audio'
    case 'embedding':
      return 'Vector'
    case 'rerank':
      return 'Rerank'
    case 'other':
      return 'Other'
    default:
      return 'Text'
  }
}

/** Label key for a raw modality coming from `getModelModalities`. */
export function getModalityLabelKey(modality: ModalityKey): string {
  switch (modality) {
    case 'image':
      return 'Image'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Audio'
    case 'embedding':
      return 'Embedding'
    case 'rerank':
      return 'Rerank'
    default:
      return 'Text'
  }
}

export type BillingKind = 'token' | 'request' | 'second' | 'dynamic'

/** How the site charges for a model, using the dashboard's own semantics. */
export function getBillingKind(model: PricingModel): BillingKind {
  if (model.billing_mode === 'tiered_expr' || Boolean(model.billing_expr)) {
    return 'dynamic'
  }
  if (model.quota_type === QUOTA_TYPE_VALUES.REQUEST) {
    return getModelPriceUnit(model) === 'second' ? 'second' : 'request'
  }
  return 'token'
}

export const BILLING_ORDER: BillingKind[] = [
  'token',
  'request',
  'second',
  'dynamic',
]

export function getBillingLabelKey(kind: BillingKind): string {
  switch (kind) {
    case 'request':
      return 'Per Request'
    case 'second':
      return 'Per-second'
    case 'dynamic':
      return 'Dynamic pricing'
    default:
      return 'Token-based'
  }
}

export const CONTEXT_BUCKETS = [
  { key: '64k', label: '≤64K', min: 0, max: 64_000 },
  { key: '128k', label: '64K–128K', min: 64_000, max: 128_000 },
  { key: '256k', label: '128K–256K', min: 128_000, max: 256_000 },
  { key: '1m', label: '256K–1M', min: 256_000, max: 1_000_000 },
  { key: 'beyond', label: '≥1M', min: 1_000_000, max: Number.POSITIVE_INFINITY },
] as const

export type ContextBucketKey = (typeof CONTEXT_BUCKETS)[number]['key']

export function getContextBucket(
  contextLength: number | undefined
): ContextBucketKey | null {
  if (typeof contextLength !== 'number' || !Number.isFinite(contextLength)) {
    return null
  }
  const bucket = CONTEXT_BUCKETS.find(
    (item) => contextLength >= item.min && contextLength < item.max
  )
  return bucket ? bucket.key : null
}

export function formatContextLength(value: number): string {
  if (value >= 1_000_000) {
    const millions = value / 1_000_000
    return `${Number(millions.toFixed(millions >= 10 ? 0 : 1))}M`
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}K`
  }
  return String(value)
}

export type VendorGroup = {
  name: string
  count: number
  modelNames: string[]
}

/** Vendors that actually own at least one model in the payload. */
export function getVendorGroups(data: PricingData): VendorGroup[] {
  const map = new Map<string, VendorGroup>()
  for (const model of data.data) {
    const name = getVendorName(model, data.vendors).trim()
    if (!name) continue
    const entry = map.get(name)
    if (entry) {
      entry.count += 1
      entry.modelNames.push(model.model_name)
    } else {
      map.set(name, { name, count: 1, modelNames: [model.model_name] })
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export type EndpointGroup = {
  key: string
  count: number
}

export function getEndpointGroups(data: PricingData): EndpointGroup[] {
  const counts = new Map<string, number>()
  for (const model of data.data) {
    const endpoints = Array.isArray(model.supported_endpoint_types)
      ? model.supported_endpoint_types
      : []
    for (const endpoint of new Set(endpoints)) {
      counts.set(endpoint, (counts.get(endpoint) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
}

export type SquareFilters = {
  search: string
  category: CategoryKey | 'all'
  vendors: string[]
  billing: BillingKind | 'all'
  context: ContextBucketKey | 'all'
  endpoints: string[]
}

export const EMPTY_FILTERS: SquareFilters = {
  search: '',
  category: 'all',
  vendors: [],
  billing: 'all',
  context: 'all',
  endpoints: [],
}

/** Count of models matching every filter except `skip`. */
export function countFor(
  models: PricingModel[],
  filters: SquareFilters,
  skip: keyof SquareFilters,
  match: (model: PricingModel) => boolean
): number {
  const scoped = applyFilters(
    models,
    filters,
    skip === 'search' ? '' : filters.search,
    skip
  )
  return scoped.filter(match).length
}

function applyFilters(
  models: PricingModel[],
  filters: SquareFilters,
  search: string,
  skip?: keyof SquareFilters
): PricingModel[] {
  const needle = search.trim().toLowerCase()
  return models.filter((model) => {
    if (skip !== 'category' && filters.category !== 'all') {
      if (getModelCategory(model) !== filters.category) return false
    }
    if (skip !== 'vendors' && filters.vendors.length > 0) {
      const vendor = model.vendor_name?.trim() ?? ''
      if (!vendor || !filters.vendors.includes(vendor)) return false
    }
    if (skip !== 'billing' && filters.billing !== 'all') {
      if (getBillingKind(model) !== filters.billing) return false
    }
    if (skip !== 'context' && filters.context !== 'all') {
      if (getContextBucket(model.context_length) !== filters.context) return false
    }
    if (skip !== 'endpoints' && filters.endpoints.length > 0) {
      const endpoints = model.supported_endpoint_types ?? []
      if (!filters.endpoints.some((endpoint) => endpoints.includes(endpoint))) {
        return false
      }
    }
    if (needle) {
      const haystack = [
        model.model_name,
        model.description ?? '',
        model.tags ?? '',
        model.vendor_name ?? '',
      ]
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(needle)) return false
    }
    return true
  })
}

export function filterModels(
  models: PricingModel[],
  filters: SquareFilters
): PricingModel[] {
  return applyFilters(models, filters, filters.search)
}

export type SortKey = 'recommended' | 'name' | 'price-low' | 'price-high'

export function getSortValue(model: PricingModel): number | null {
  if (model.quota_type === QUOTA_TYPE_VALUES.REQUEST) {
    return typeof model.model_price === 'number' ? model.model_price : null
  }
  return Number.isFinite(model.model_ratio) ? model.model_ratio : null
}

export function sortModels(models: PricingModel[], sort: SortKey): PricingModel[] {
  if (sort === 'recommended') return models
  const sorted = [...models]
  if (sort === 'name') {
    sorted.sort((a, b) => a.model_name.localeCompare(b.model_name))
    return sorted
  }
  const direction = sort === 'price-low' ? 1 : -1
  sorted.sort((a, b) => {
    const left = getSortValue(a)
    const right = getSortValue(b)
    if (left === null && right === null) {
      return a.model_name.localeCompare(b.model_name)
    }
    // Models without a usable price always sink below priced ones.
    if (left === null) return 1
    if (right === null) return -1
    return (left - right) * direction
  })
  return sorted
}

/** Filter state <-> URL query string, so refreshes and shares restore it. */
export type SquareView = 'card' | 'table'
export type UnitOption = 'M' | 'K'

export type SquareQuery = {
  filters: SquareFilters
  sort: SortKey
  view: SquareView
  unit: UnitOption
}

const SORT_KEYS: SortKey[] = ['recommended', 'name', 'price-low', 'price-high']

export function parseSquareQuery(search: string): SquareQuery {
  const params = new URLSearchParams(search)
  const category = params.get('type') ?? ''
  const billing = params.get('billing') ?? ''
  const context = params.get('context') ?? ''
  const sort = params.get('sort') ?? ''
  const view = params.get('view') ?? ''
  const unit = params.get('unit') ?? ''

  return {
    filters: {
      search: params.get('q') ?? '',
      category: (CATEGORY_ORDER as string[]).includes(category)
        ? (category as CategoryKey)
        : 'all',
      vendors: params
        .getAll('vendor')
        .map((value) => value.trim())
        .filter(Boolean),
      billing: (BILLING_ORDER as string[]).includes(billing)
        ? (billing as BillingKind)
        : 'all',
      context: CONTEXT_BUCKETS.some((bucket) => bucket.key === context)
        ? (context as ContextBucketKey)
        : 'all',
      endpoints: params
        .getAll('endpoint')
        .map((value) => value.trim())
        .filter(Boolean),
    },
    sort: (SORT_KEYS as string[]).includes(sort) ? (sort as SortKey) : 'recommended',
    view: view === 'table' ? 'table' : 'card',
    unit: unit === 'K' ? 'K' : 'M',
  }
}

export function buildSquareSearch(query: SquareQuery): string {
  const params = new URLSearchParams()
  const { filters } = query
  if (filters.search.trim()) params.set('q', filters.search.trim())
  if (filters.category !== 'all') params.set('type', filters.category)
  for (const vendor of filters.vendors) params.append('vendor', vendor)
  if (filters.billing !== 'all') params.set('billing', filters.billing)
  if (filters.context !== 'all') params.set('context', filters.context)
  for (const endpoint of filters.endpoints) params.append('endpoint', endpoint)
  if (query.sort !== 'recommended') params.set('sort', query.sort)
  if (query.view !== 'card') params.set('view', query.view)
  if (query.unit !== 'M') params.set('unit', query.unit)
  const text = params.toString()
  return text ? `?${text}` : ''
}

export function countActiveFilters(filters: SquareFilters): number {
  let count = 0
  if (filters.category !== 'all') count += 1
  count += filters.vendors.length
  if (filters.billing !== 'all') count += 1
  if (filters.context !== 'all') count += 1
  count += filters.endpoints.length
  return count
}

const NEW_MODEL_WINDOW_MS = 1000 * 60 * 60 * 24 * 90

/** "New" only when the backend stamped a release date inside the last 90 days. */
export function isNewModel(model: PricingModel): boolean {
  if (!model.release_date) return false
  const released = Date.parse(model.release_date)
  if (Number.isNaN(released)) return false
  return Date.now() - released <= NEW_MODEL_WINDOW_MS
}

/** Discount badge derived from the composite billing factor, never a guess. */
export function getDiscountLabel(factor: number): string {
  return factor < 0.9995 ? `-${Math.round((1 - factor) * 100)}%` : ''
}
