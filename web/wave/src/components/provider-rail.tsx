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

import type { PricingVendor } from '../lib/pricing'

/**
 * Vendor rail populated from the site's own pricing response. Vendors without
 * a name are skipped; when the catalog is empty the rail is omitted entirely.
 */
export function ProviderRail(props: { vendors: PricingVendor[] }) {
  const vendors = props.vendors.filter((vendor) => vendor.name).slice(0, 8)
  if (vendors.length === 0) return null

  const list = [...vendors, ...vendors]

  return (
    <div className="wave-provider-rail" aria-hidden="true">
      <div className="wave-provider-track">
        {[0, 1].map((copy) => (
          <div className="wave-provider-list" key={copy}>
            {list.slice(copy * vendors.length, copy * vendors.length + vendors.length).map((vendor) => (
              <span className="wave-provider" key={`${copy}-${vendor.id}`}>
                <span className="wave-provider-initial">{vendor.name.slice(0, 1).toUpperCase()}</span>
                {vendor.name}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
