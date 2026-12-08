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

import type {
  PricingData,
  PricingModel,
  PricingVendor,
  TokenUnit,
} from '@/features/pricing/types'
import { DEFAULT_TOKEN_UNIT, QUOTA_TYPE_VALUES } from '@/features/pricing/constants'
import {
  getBillingAdjustmentLabel,
  getBillingCompositeFactor,
} from '@/features/pricing/lib/billing-adjustment'
import {
  getDynamicDisplayGroupRatio,
  getDynamicPricingSummary,
  isDynamicPricingModel,
} from '@/features/pricing/lib/dynamic-price'
import { getModelPriceUnit } from '@/features/pricing/lib/model-helpers'
import {
  formatPrice,
  formatRequestPriceDisplay,
} from '@/features/pricing/lib/price'

export type { PricingData, PricingModel, PricingVendor, TokenUnit }

export type ModalityKey =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'embedding'
  | 'rerank'

const ENDPOINT_MODALITY: Record<string, ModalityKey> = {
  openai: 'text',
  'openai-response': 'text',
  anthropic: 'text',
  gemini: 'text',
  'deepseek-tools': 'text',
  'image-generation': 'image',
  embeddings: 'embedding',
  'jina-rerank': 'rerank',
  'openai-video': 'video',
}

export function getModelModalities(model: PricingModel): ModalityKey[] {
  const endpoints = Array.isArray(model.supported_endpoint_types)
    ? model.supported_endpoint_types
    : []
  const result: ModalityKey[] = []
  for (const endpoint of endpoints) {
    const modality = ENDPOINT_MODALITY[endpoint]
    if (modality && !result.includes(modality)) result.push(modality)
  }
  return result
}

export function getVendorName(
  model: PricingModel,
  vendors: PricingVendor[]
): string {
  if (model.vendor_name) return model.vendor_name
  if (typeof model.vendor_id === 'number') {
    const vendor = vendors.find((item) => item.id === model.vendor_id)
    if (vendor?.name) return vendor.name
  }
  return ''
}

export type PriceLine = {
  key: string
  /** i18n key for the line label; empty for the primary fixed price. */
  label: string
  value: string
}

export type ModelPriceOptions = {
  tokenUnit?: TokenUnit
  priceRate?: number
  usdExchangeRate?: number
  selectedGroup?: string
}

export type ModelPriceSummary = {
  lines: PriceLine[]
  /** Recharge-rate equivalent of the primary lines, when it differs. */
  rechargeLines: PriceLine[]
  unitLabel: string
  hasVariants: boolean
  tierCount: number
  isSpecial: boolean
  rawExpression: string
  /** Composite group/forex factor used by the dashboard pricing badge. */
  factor: number
  factorLabel: string
}

function hasRatio(value: number | null | undefined): boolean {
  return value !== undefined && value !== null && Number.isFinite(Number(value))
}

function isMeaningful(value: string): boolean {
  return value !== '' && value !== '-'
}

/**
 * Build the price summary for a model using the dashboard's pricing helpers.
 * Returns `null` when the server exposes no usable price, so the card can show
 * an empty state instead of inventing a number.
 */
export function getModelPriceSummary(
  model: PricingModel,
  options: ModelPriceOptions = {}
): ModelPriceSummary | null {
  const tokenUnit = options.tokenUnit ?? DEFAULT_TOKEN_UNIT
  const priceRate = options.priceRate ?? 1
  const usdExchangeRate = options.usdExchangeRate ?? 1
  const selectedGroup = options.selectedGroup
  const displayGroupRatio = getDynamicDisplayGroupRatio(model, selectedGroup)
  const factor = getBillingCompositeFactor({
    groupRatio: displayGroupRatio,
    priceRate,
    usdExchangeRate,
  })
  const factorLabel = getBillingAdjustmentLabel(factor).multiplier

  if (isDynamicPricingModel(model)) {
    const dynamic = getDynamicPricingSummary(model, {
      tokenUnit,
      priceRate,
      usdExchangeRate,
      groupRatioMultiplier: displayGroupRatio,
    })
    if (!dynamic) return null
    if (dynamic.isSpecialExpression) {
      return {
        lines: [],
        rechargeLines: [],
        unitLabel: '',
        hasVariants: false,
        tierCount: 0,
        isSpecial: true,
        rawExpression: dynamic.rawExpression,
        factor,
        factorLabel,
      }
    }
    const lines = dynamic.entries
      .filter((entry) => Number.isFinite(entry.value) && entry.value > 0)
      .map((entry) => ({
        key: entry.key,
        label: entry.label,
        value: entry.formatted,
      }))
    if (lines.length === 0) return null
    return {
      lines,
      rechargeLines: buildRechargeLines(model, options, lines, 'dynamic'),
      unitLabel: `1${tokenUnit}`,
      hasVariants: false,
      tierCount: dynamic.tierCount,
      isSpecial: false,
      rawExpression: '',
      factor,
      factorLabel,
    }
  }

  if (model.quota_type === QUOTA_TYPE_VALUES.REQUEST) {
    const display = formatRequestPriceDisplay(
      model,
      false,
      priceRate,
      usdExchangeRate,
      selectedGroup
    )
    if (!isMeaningful(display.formatted)) return null
    const value = display.hasVariants
      ? `${display.formatted} – ${display.formattedMaximum}`
      : display.formatted
    const rechargeDisplay = formatRequestPriceDisplay(
      model,
      true,
      priceRate,
      usdExchangeRate,
      selectedGroup
    )
    return {
      lines: [{ key: 'request', label: '', value }],
      rechargeLines: isMeaningful(rechargeDisplay.formatted)
        ? [
            {
              key: 'recharge',
              label: '',
              value: rechargeDisplay.hasVariants
                ? `${rechargeDisplay.formatted} – ${rechargeDisplay.formattedMaximum}`
                : rechargeDisplay.formatted,
            },
          ]
        : [],
      unitLabel: getModelPriceUnit(model) === 'second' ? 'second' : 'request',
      hasVariants: display.hasVariants,
      tierCount: 0,
      isSpecial: false,
      rawExpression: '',
      factor,
      factorLabel,
    }
  }

  const lines: PriceLine[] = []
  const pushLine = (key: string, label: string, value: string) => {
    if (isMeaningful(value)) lines.push({ key, label, value })
  }
  pushLine('input', 'Input', formatPrice(model, 'input', tokenUnit, false, priceRate, usdExchangeRate, selectedGroup))
  pushLine('output', 'Output', formatPrice(model, 'output', tokenUnit, false, priceRate, usdExchangeRate, selectedGroup))
  if (hasRatio(model.cache_ratio)) {
    pushLine('cache', 'Cached', formatPrice(model, 'cache', tokenUnit, false, priceRate, usdExchangeRate, selectedGroup))
  }
  if (hasRatio(model.create_cache_ratio)) {
    pushLine('create_cache', 'Cache write', formatPrice(model, 'create_cache', tokenUnit, false, priceRate, usdExchangeRate, selectedGroup))
  }
  if (lines.length === 0) return null
  return {
    lines,
    rechargeLines: buildRechargeLines(model, options, lines, 'token'),
    unitLabel: `1${tokenUnit}`,
    hasVariants: false,
    tierCount: 0,
    isSpecial: false,
    rawExpression: '',
    factor,
    factorLabel,
  }
}

function buildRechargeLines(
  model: PricingModel,
  options: ModelPriceOptions,
  standardLines: PriceLine[],
  mode: 'token' | 'dynamic'
): PriceLine[] {
  const priceRate = options.priceRate ?? 1
  const usdExchangeRate = options.usdExchangeRate ?? 1
  if (Math.abs(priceRate - usdExchangeRate) < 1e-9) return []

  if (mode === 'token' || mode === 'dynamic') {
    const tokenUnit = options.tokenUnit ?? DEFAULT_TOKEN_UNIT
    const groupRatio = getDynamicDisplayGroupRatio(model, options.selectedGroup)
    const recharge: PriceLine[] = []
    for (const line of standardLines) {
      let value = ''
      if (mode === 'dynamic') {
        const summary = getDynamicPricingSummary(model, {
          tokenUnit,
          showRechargePrice: true,
          priceRate,
          usdExchangeRate,
          groupRatioMultiplier: groupRatio,
        })
        const entry = summary?.entries.find((item) => item.key === line.key)
        value = entry?.formatted ?? ''
      } else {
        const type = line.key === 'create_cache' ? 'create_cache' : line.key
        value = formatPrice(
          model,
          type as 'input' | 'output' | 'cache' | 'create_cache',
          tokenUnit,
          true,
          priceRate,
          usdExchangeRate,
          options.selectedGroup
        )
      }
      if (isMeaningful(value) && value !== line.value) {
        recharge.push({ key: line.key, label: line.label, value })
      }
    }
    return recharge
  }
  return []
}

export async function fetchPricing(
  signal?: AbortSignal
): Promise<PricingData> {
  const response = await fetch('/api/pricing', { signal })
  if (!response.ok) {
    throw new Error(`Failed to load pricing: ${response.status}`)
  }
  const payload = (await response.json()) as PricingData
  if (!payload.success) {
    throw new Error('Pricing endpoint returned an error')
  }
  const vendors = payload.vendors ?? []
  const vendorMap = new Map(vendors.map((vendor) => [vendor.id, vendor]))
  // Attach the site-wide group ratio to each model, matching the dashboard's
  // pricing aggregation so helpers can resolve per-model group prices.
  const models = (payload.data ?? []).map((model) => ({
    ...model,
    group_ratio: payload.group_ratio ?? {},
    vendor_name:
      model.vendor_name ??
      (typeof model.vendor_id === 'number'
        ? vendorMap.get(model.vendor_id)?.name
        : undefined),
  }))
  return { ...payload, data: models, vendors }
}
