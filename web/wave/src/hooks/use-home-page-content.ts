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

import { useEffect, useState } from 'react'

import { isHttpUrl } from '@/lib/content-format'

const STORAGE_KEY = 'wave_home_page_content'

export type HomePageContentState = {
  content: string
  isLoaded: boolean
  isUrl: boolean
}

/**
 * Load the admin-configured external home page content. When the option is
 * empty the Wave home page renders its built-in sections, so clearing the
 * option rolls the site back to the new home page.
 */
export function useHomePageContent(): HomePageContentState {
  const [content, setContent] = useState('')
  const [isLoaded, setIsLoaded] = useState(false)

  useEffect(() => {
    let mounted = true
    const cached = window.localStorage.getItem(STORAGE_KEY)
    if (cached) setContent(cached)

    void fetch('/api/home_page_content')
      .then((response) => {
        if (!response.ok) throw new Error('Failed to load home page content')
        return response.json()
      })
      .then((payload: { success?: boolean; data?: string }) => {
        if (!mounted) return
        if (payload.success && payload.data) {
          setContent(payload.data)
          window.localStorage.setItem(STORAGE_KEY, payload.data)
        } else {
          setContent('')
          window.localStorage.removeItem(STORAGE_KEY)
        }
      })
      .catch(() => {
        // Keep the cached content when the request fails.
      })
      .finally(() => {
        if (mounted) setIsLoaded(true)
      })

    return () => {
      mounted = false
    }
  }, [])

  return { content, isLoaded, isUrl: isHttpUrl(content) }
}
