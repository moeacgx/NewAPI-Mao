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
} from '@/features/pricing/types'
import { DEFAULT_TOKEN_UNIT, QUOTA_TYPE_VALUES } from '@/features/pricing/constants'
import { formatPrice, formatRequestPriceDisplay } from '@/features/pricing/lib/price'
import { getModelPriceUnit, isTokenBasedModel } from '@/features/pricing/lib/model-helpers'

export type { PricingData, PricingModel, PricingVendor }

export type ModalityKey = 'text' | 'image' | 'video' | 'audio' | 'embedding' | 'rerank'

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

export type ModelPriceSummary = {
  /** Primary formatted price, already including the currency symbol. */
  primary: string
  /** Secondary unit label, e.g. "1M tokens" or "request". */
  unit: string
}

/**
 * Format a price with the same helpers the dashboard model square uses, so
 * both templates show one consistent price boundary.
 */
export function getModelPriceSummary(
  model: PricingModel,
  requestLabel: string,
  secondLabel: string
): ModelPriceSummary {
  if (isTokenBasedModel(model) && model.quota_type === QUOTA_TYPE_VALUES.TOKEN) {
    return {
      primary: formatPrice(model, 'input', DEFAULT_TOKEN_UNIT),
      unit: `1${DEFAULT_TOKEN_UNIT} tokens`,
    }
  }
  const fixed = formatRequestPriceDisplay(model)
  return {
    primary: fixed.formatted,
    unit: getModelPriceUnit(model) === 'second' ? secondLabel : requestLabel,
  }
}

export async function fetchPricing(signal?: AbortSignal): Promise<PricingData> {
  const response = await fetch('/api/pricing', { signal })
  if (!response.ok) {
    throw new Error(`Failed to load pricing: ${response.status}`)
  }
  const payload = (await response.json()) as PricingData
  if (!payload.success) {
    throw new Error('Pricing endpoint returned an error')
  }
  return payload
}
