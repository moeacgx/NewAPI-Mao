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

import { ArrowUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  formatContextLength,
  getBillingLabelKey,
  getBillingKind,
  getDiscountLabel,
  getModalityLabelKey,
  isNewModel,
} from '../../lib/catalog'
import {
  getModelModalities,
  getModelPriceSummary,
  getVendorName,
  type PricingModel,
  type PricingVendor,
  type TokenUnit,
} from '../../lib/pricing'
import { WaveLink as Link } from '../wave-link'

type PriceCell = { value: string; meta: string } | null

function readLine(
  model: PricingModel,
  input: { priceRate: number; usdExchangeRate: number; tokenUnit: TokenUnit },
  key: string
): PriceCell {
  const summary = getModelPriceSummary(model, {
    priceRate: input.priceRate,
    usdExchangeRate: input.usdExchangeRate,
    tokenUnit: input.tokenUnit,
  })
  if (!summary || summary.isSpecial) return null
  const line = summary.lines.find((item) => item.key === key)
  if (!line) return null
  return { value: line.value, meta: summary.unitLabel ? `/${summary.unitLabel}` : '' }
}

type ModelTableProps = {
  models: PricingModel[]
  vendors: PricingVendor[]
  priceRate: number
  usdExchangeRate: number
  tokenUnit: TokenUnit
  sort: 'recommended' | 'name' | 'price-low' | 'price-high'
  onSortByName: () => void
}

export function ModelTable(props: ModelTableProps) {
  const { t } = useTranslation()
  const rate = {
    priceRate: props.priceRate,
    usdExchangeRate: props.usdExchangeRate,
    tokenUnit: props.tokenUnit,
  }

  return (
    <div className="wave-square-table-wrap">
      <table className="wave-square-table">
        <thead>
          <tr>
            <th scope="col">
              <button type="button" className="wave-square-sort" onClick={props.onSortByName}>
                {t('Model')}
                <ArrowUpDown size={12} aria-hidden="true" />
              </button>
            </th>
            <th scope="col">{t('Input')}</th>
            <th scope="col">{t('Output')}</th>
            <th scope="col">{t('Cached')}</th>
            <th scope="col">{t('Cache write')}</th>
            <th scope="col">{t('Discount')}</th>
            <th scope="col">{t('Modality')}</th>
            <th scope="col">{t('Performance')}</th>
            <th scope="col">{t('Vendor')}</th>
          </tr>
        </thead>
        <tbody>
          {props.models.map((model) => {
            const vendor = getVendorName(model, props.vendors)
            const summary = getModelPriceSummary(model, rate)
            const discount = getDiscountLabel(summary?.factor ?? 1)
            const modalities = getModelModalities(model)
            const input = readLine(model, rate, 'input')
            const output = readLine(model, rate, 'output')
            const cached = readLine(model, rate, 'cache')
            const write = readLine(model, rate, 'create_cache')
            return (
              <tr key={model.model_name}>
                <th scope="row">
                  <span className="wave-square-table-name">
                    <Link to={`/pricing/${encodeURIComponent(model.model_name)}`}>
                      {model.model_name}
                    </Link>
                    {isNewModel(model) ? (
                      <span className="wave-square-new wave-square-new-sm">{t('New')}</span>
                    ) : null}
                  </span>
                  <span className="wave-square-table-sub">
                    {typeof model.context_length === 'number'
                      ? `${t('Context')} ${formatContextLength(model.context_length)}`
                      : null}
                    {' '}
                    {t(getBillingLabelKey(getBillingKind(model)))}
                  </span>
                </th>
                <PriceCellView cell={input} />
                <PriceCellView cell={output} />
                <PriceCellView cell={cached} />
                <PriceCellView cell={write} />
                <td>
                  {discount ? (
                    <span className="wave-square-discount">{discount}</span>
                  ) : (
                    <span className="wave-square-missing">—</span>
                  )}
                </td>
                <td>
                  <span className="wave-square-table-modalities">
                    {modalities.length > 0
                      ? modalities.map((modality) => t(getModalityLabelKey(modality))).join(' → ')
                      : <span className="wave-square-missing">—</span>}
                  </span>
                </td>
                <td>
                  <span className="wave-square-missing">{t('Not provided')}</span>
                </td>
                <td>{vendor || <span className="wave-square-missing">—</span>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function PriceCellView(props: { cell: PriceCell }) {
  if (!props.cell) {
    return (
      <td>
        <span className="wave-square-missing">—</span>
      </td>
    )
  }
  return (
    <td>
      <span className="wave-square-table-price">
        {props.cell.value}
        <small>{props.cell.meta}</small>
      </span>
    </td>
  )
}
