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

import {
  Download,
  LayoutGrid,
  Search,
  SlidersHorizontal,
  Table2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { FilterSidebar } from '../components/pricing/filter-sidebar'
import { ModelCard } from '../components/pricing/model-card'
import { ModelTable } from '../components/pricing/model-table'
import { SiteAnnouncement } from '../components/site-announcement'
import { SiteFooter } from '../components/site-footer'
import { SiteHeader } from '../components/site-header'
import { useAnnouncement } from '../hooks/use-announcement'
import type { PricingState } from '../hooks/use-pricing'
import {
  buildSquareSearch,
  CATEGORY_ORDER,
  countActiveFilters,
  countFor,
  EMPTY_FILTERS,
  filterModels,
  getBillingKind,
  getBillingLabelKey,
  getCategoryLabelKey,
  getModelCategory,
  parseSquareQuery,
  sortModels,
  type SquareFilters,
  type SquareQuery,
} from '../lib/catalog'
import {
  getModelPriceSummary,
  getVendorName,
  type PricingData,
  type PricingModel,
  type PricingVendor,
} from '../lib/pricing'
import { navigate, useLocation } from '../lib/navigation'

const SEARCH_DEBOUNCE_MS = 220

type PricingPageProps = {
  state: PricingState
  reload: () => void
  priceRate: number
  usdExchangeRate: number
  onNavigate?: () => void
}

export function PricingPage(props: PricingPageProps) {
  const { t } = useTranslation()
  const location = useLocation()
  const announcement = useAnnouncement()

  const query = useMemo(() => parseSquareQuery(location.search), [location.search])
  const [searchDraft, setSearchDraft] = useState(query.filters.search)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const drawerTriggerRef = useRef<HTMLButtonElement>(null)
  const searchTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    setSearchDraft(query.filters.search)
  }, [query.filters.search])

  useEffect(() => () => window.clearTimeout(searchTimer.current), [])

  const ready: PricingData | null =
    props.state.status === 'ready' ? props.state.data : null
  const models = useMemo(() => ready?.data ?? [], [ready])
  const vendors: PricingVendor[] = ready?.vendors ?? []

  const filtered = useMemo(
    () => sortModels(filterModels(models, query.filters), query.sort),
    [models, query.filters, query.sort]
  )

  const updateQuery = (patch: Partial<SquareQuery>, replace = true) => {
    const merged: SquareQuery = { ...query, ...patch }
    const search = buildSquareSearch(merged)
    navigate(`/pricing${search}`, { replace })
  }

  const updateFilters = (filters: SquareFilters) => updateQuery({ filters })

  const onSearchChange = (value: string) => {
    setSearchDraft(value)
    window.clearTimeout(searchTimer.current)
    searchTimer.current = window.setTimeout(
      () => updateFilters({ ...query.filters, search: value }),
      SEARCH_DEBOUNCE_MS
    )
  }

  // Reset must clear filters and sort in one navigation; two calls would let
  // the second one re-apply the filters read from the stale `query`.
  const resetAll = () => {
    setSearchDraft('')
    updateQuery({ filters: EMPTY_FILTERS, sort: 'recommended' })
  }

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const category of CATEGORY_ORDER) {
      counts.set(
        category,
        countFor(models, query.filters, 'category', (model) =>
          getModelCategory(model) === category
        )
      )
    }
    return counts
  }, [models, query.filters])

  const exportQuotation = () => {
    const priceOf = (model: PricingModel, key: string): string => {
      const summary = getModelPriceSummary(model, {
        priceRate: props.priceRate,
        usdExchangeRate: props.usdExchangeRate,
        tokenUnit: query.unit,
      })
      return summary?.lines.find((line) => line.key === key)?.value ?? ''
    }
    const rows = [
      [
        t('Model'),
        t('Vendor'),
        t('Modality'),
        t('Context'),
        t('Pricing type'),
        t('Input'),
        t('Output'),
        t('Cached'),
        t('Unit'),
      ],
      ...filtered.map((model) => [
        model.model_name,
        getVendorName(model, vendors),
        getModelCategory(model),
        typeof model.context_length === 'number' ? String(model.context_length) : '',
        t(getBillingLabelKey(getBillingKind(model))),
        priceOf(model, 'input'),
        priceOf(model, 'output'),
        priceOf(model, 'cache'),
        query.unit,
      ]),
    ]
    const csv = rows
      .map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(','))
      .join('\r\n')
    const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'model-pricing.csv'
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const activeFilterCount = countActiveFilters(query.filters)

  return (
    <div className="wave-page" data-announcement={!announcement.dismissed}>
      <a className="wave-skip-link" href="#pricing-content">
        {t('Skip to content')}
      </a>
      {announcement.dismissed ? null : <SiteAnnouncement onDismiss={announcement.dismiss} />}
      <SiteHeader
        models={models}
        vendors={vendors}
        variant="solid"
        onNavigate={props.onNavigate}
      />
      <main id="pricing-content" className="wave-square">
        <div className="wave-container">
          <div className="wave-square-layout">
            <aside className="wave-square-sidebar" aria-label={t('Filter')}>
              {ready ? (
                <div className="wave-square-sidebar-inner">
                  <FilterSidebar
                    data={ready}
                    models={models}
                    filters={query.filters}
                    onChange={updateFilters}
                    onReset={resetAll}
                    idPrefix="square"
                  />
                </div>
              ) : null}
            </aside>

            <div className="wave-square-main">
              <div className="wave-square-toolbar">
                <div className="wave-square-categories" role="tablist" aria-label={t('Model categories')}>
                  <button
                    type="button"
                    role="tab"
                    className="wave-square-category"
                    aria-selected={query.filters.category === 'all'}
                    onClick={() => updateFilters({ ...query.filters, category: 'all' })}
                  >
                    {t('All categories')}
                    <span>{models.length}</span>
                  </button>
                  {CATEGORY_ORDER.map((category) => {
                    const count = categoryCounts.get(category) ?? 0
                    if (count === 0) return null
                    return (
                      <button
                        key={category}
                        type="button"
                        role="tab"
                        className="wave-square-category"
                        aria-selected={query.filters.category === category}
                        onClick={() => updateFilters({ ...query.filters, category })}
                      >
                        {t(getCategoryLabelKey(category))}
                        <span>{count}</span>
                      </button>
                    )
                  })}
                </div>

                <div className="wave-square-toolbar-row">
                  <div className="wave-square-count" aria-live="polite">
                    {t('{{count}} models', { count: filtered.length })}
                  </div>
                  <label className="wave-square-search">
                    <Search size={15} aria-hidden="true" />
                    <input
                      type="search"
                      value={searchDraft}
                      placeholder={t('Search models')}
                      aria-label={t('Search models')}
                      onChange={(event) => onSearchChange(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          window.clearTimeout(searchTimer.current)
                          updateFilters({ ...query.filters, search: searchDraft })
                        }
                      }}
                    />
                    {searchDraft ? (
                      <button
                        type="button"
                        className="wave-square-search-clear"
                        aria-label={t('Clear search')}
                        onClick={() => {
                          setSearchDraft('')
                          window.clearTimeout(searchTimer.current)
                          updateFilters({ ...query.filters, search: '' })
                        }}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                  </label>
                  <button
                    ref={drawerTriggerRef}
                    type="button"
                    className="wave-button wave-button-outline-light wave-square-filters-button"
                    aria-expanded={drawerOpen}
                    onClick={() => setDrawerOpen(true)}
                  >
                    <SlidersHorizontal aria-hidden="true" />
                    {t('Filter')}
                    {activeFilterCount > 0 ? (
                      <span className="wave-square-filter-count">{activeFilterCount}</span>
                    ) : null}
                  </button>
                  <div className="wave-square-unit" role="group" aria-label={t('Unit')}>
                    {(['M', 'K'] as const).map((unit) => (
                      <button
                        key={unit}
                        type="button"
                        aria-pressed={query.unit === unit}
                        onClick={() => updateQuery({ unit })}
                      >
                        /1{unit}
                      </button>
                    ))}
                  </div>
                  <label className="wave-square-sort">
                    <select
                      value={query.sort}
                      aria-label={t('Sort')}
                      onChange={(event) =>
                        updateQuery({
                          sort: event.target.value as SquareQuery['sort'],
                        })
                      }
                    >
                      <option value="recommended">{t('Recommended')}</option>
                      <option value="name">{t('Name')}</option>
                      <option value="price-low">{t('Price: Low to High')}</option>
                      <option value="price-high">{t('Price: High to Low')}</option>
                    </select>
                  </label>
                  <div className="wave-square-view" role="group" aria-label={t('View')}>
                    <button
                      type="button"
                      aria-pressed={query.view === 'card'}
                      aria-label={t('Cards')}
                      onClick={() => updateQuery({ view: 'card' })}
                    >
                      <LayoutGrid size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-pressed={query.view === 'table'}
                      aria-label={t('Table')}
                      onClick={() => updateQuery({ view: 'table' })}
                    >
                      <Table2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="wave-button wave-button-outline-light wave-square-export"
                    onClick={exportQuotation}
                    disabled={filtered.length === 0}
                  >
                    <Download aria-hidden="true" />
                    {t('Download quotation')}
                  </button>
                </div>
              </div>

              <SquareBody
                state={props.state}
                filtered={filtered}
                vendors={vendors}
                view={query.view}
                unit={query.unit}
                sort={query.sort}
                reload={props.reload}
                priceRate={props.priceRate}
                usdExchangeRate={props.usdExchangeRate}
                onReset={resetAll}
                onSortByName={() =>
                  updateQuery({
                    sort: query.sort === 'name' ? 'recommended' : 'name',
                  })
                }
              />
            </div>
          </div>
        </div>
      </main>
      <SiteFooter models={models} />

      {drawerOpen && ready ? (
        <MobileFilterDrawer
          data={ready}
          models={models}
          filters={query.filters}
          onApply={(next) => {
            updateFilters(next)
            setDrawerOpen(false)
            drawerTriggerRef.current?.focus()
          }}
          onReset={resetAll}
          onClose={() => {
            setDrawerOpen(false)
            drawerTriggerRef.current?.focus()
          }}
        />
      ) : null}
    </div>
  )
}

function SquareBody(props: {
  state: PricingState
  filtered: PricingModel[]
  vendors: PricingVendor[]
  view: 'card' | 'table'
  unit: 'M' | 'K'
  sort: 'recommended' | 'name' | 'price-low' | 'price-high'
  reload: () => void
  priceRate: number
  usdExchangeRate: number
  onReset: () => void
  onSortByName: () => void
}) {
  const { t } = useTranslation()

  if (props.state.status === 'loading') {
    return (
      <div className="wave-square-grid" aria-busy="true" aria-label={t('Loading models…')}>
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="wave-square-skeleton" />
        ))}
      </div>
    )
  }
  if (props.state.status === 'error') {
    return (
      <div className="wave-state">
        <p>{t('Model data is unavailable right now.')}</p>
        <button
          type="button"
          className="wave-button wave-button-outline-light"
          onClick={props.reload}
        >
          {t('Try again')}
        </button>
      </div>
    )
  }
  if (props.filtered.length === 0) {
    return (
      <div className="wave-state">
        <p>{t('No models match the current filters.')}</p>
        <button
          type="button"
          className="wave-button wave-button-outline-light"
          onClick={props.onReset}
        >
          {t('Clear filters')}
        </button>
      </div>
    )
  }
  if (props.view === 'table') {
    return (
      <ModelTable
        models={props.filtered}
        vendors={props.vendors}
        priceRate={props.priceRate}
        usdExchangeRate={props.usdExchangeRate}
        tokenUnit={props.unit}
        sort={props.sort}
        onSortByName={props.onSortByName}
      />
    )
  }
  return (
    <div className="wave-square-grid">
      {props.filtered.map((model) => (
        <ModelCard
          key={model.model_name}
          model={model}
          vendors={props.vendors}
          priceRate={props.priceRate}
          usdExchangeRate={props.usdExchangeRate}
          tokenUnit={props.unit}
        />
      ))}
    </div>
  )
}

function MobileFilterDrawer(props: {
  data: PricingData
  models: PricingModel[]
  filters: SquareFilters
  onApply: (filters: SquareFilters) => void
  onReset: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(props.filters)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        props.onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [props])

  return (
    <div className="wave-square-drawer-backdrop" role="presentation" onClick={props.onClose}>
      <div
        className="wave-square-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={t('Filter')}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="wave-square-drawer-head">
          <span>{t('Filter')}</span>
          <button
            ref={closeRef}
            type="button"
            className="wave-icon-button"
            aria-label={t('Close')}
            onClick={props.onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="wave-square-drawer-body">
          <FilterSidebar
            data={props.data}
            models={props.models}
            filters={draft}
            onChange={setDraft}
            onReset={() => setDraft(EMPTY_FILTERS)}
            idPrefix="square-drawer"
            showHead={false}
          />
        </div>
        <div className="wave-square-drawer-actions">
          <button type="button" className="wave-button wave-button-outline-light" onClick={props.onReset}>
            {t('Reset')}
          </button>
          <button type="button" className="wave-button wave-button-gold" onClick={() => props.onApply(draft)}>
            {t('Apply')}
          </button>
        </div>
      </div>
    </div>
  )
}
