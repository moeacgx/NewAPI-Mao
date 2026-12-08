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

import { useSyncExternalStore } from 'react'

const NAVIGATION_EVENT = 'wave:navigate'

/**
 * Minimal history router for the Wave template.
 *
 * The template is a static SPA served by the backend's NoRoute fallback, so it
 * only needs pushState navigation, popstate handling and query-string parsing.
 * Keeping it here avoids pulling a second routing library into this bundle.
 */
export type WaveLocation = {
  pathname: string
  search: string
}

export function normalizePath(pathname: string): string {
  if (!pathname) return '/'
  if (pathname === '/index.html') return '/'
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
}

// `useSyncExternalStore` compares snapshots by reference, so the location it
// reads must be cached until the URL actually changes. Building a fresh object
// on every read re-renders forever (React error #185).
let cachedLocation: WaveLocation | null = null

function currentLocation(): WaveLocation {
  const { pathname, search } = window.location
  const next = normalizePath(pathname)
  if (cachedLocation && cachedLocation.pathname === next && cachedLocation.search === search) {
    return cachedLocation
  }
  cachedLocation = { pathname: next, search }
  return cachedLocation
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange)
  window.addEventListener(NAVIGATION_EVENT, onChange)
  return () => {
    window.removeEventListener('popstate', onChange)
    window.removeEventListener(NAVIGATION_EVENT, onChange)
  }
}

/** Current pathname + search, re-rendering on navigation. */
export function useLocation(): WaveLocation {
  return useSyncExternalStore(subscribe, currentLocation, currentLocation)
}

/** Same-document navigation used by `<Link>` and the section jump helpers. */
export function navigate(to: string, options: { replace?: boolean } = {}) {
  const target = new URL(to, window.location.origin)
  const next = `${target.pathname}${target.search}${target.hash}`
  if (
    next ===
    `${window.location.pathname}${window.location.search}${window.location.hash}`
  ) {
    return
  }
  const samePath =
    normalizePath(target.pathname) === normalizePath(window.location.pathname)
  if (options.replace) {
    window.history.replaceState(null, '', next)
  } else {
    window.history.pushState(null, '', next)
  }
  window.dispatchEvent(new Event(NAVIGATION_EVENT))
  if (!samePath) window.scrollTo({ top: 0 })
}

export function useNavigate() {
  return navigate
}

/** Read one query parameter from the current search string. */
export function readParam(search: string, key: string): string {
  return new URLSearchParams(search).get(key) ?? ''
}

/** Merge parameters into a search string, dropping empty values. */
export function writeParams(
  search: string,
  updates: Record<string, string | null | undefined>
): string {
  const params = new URLSearchParams(search)
  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === undefined || value === '') {
      params.delete(key)
    } else {
      params.set(key, value)
    }
  }
  const next = params.toString()
  return next ? `?${next}` : ''
}

/** Match `/pricing/:model`; returns the decoded model name or null. */
export function matchModelRoute(pathname: string): string | null {
  const match = /^\/pricing\/(.+)$/.exec(pathname)
  if (!match) return null
  const segment = match[1]
  if (!segment || segment === 'all') return null
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}
