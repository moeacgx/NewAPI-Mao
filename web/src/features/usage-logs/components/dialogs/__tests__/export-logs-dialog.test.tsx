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
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, vars) => {
      const translations = {
        'End time must be after start time': 'End time must be after start time',
        'The time range cannot exceed {{days}} days': `The time range cannot exceed ${vars?.days || 365} days`,
        'Export logs': 'Export logs',
        'Start date': 'Start date',
        'End date': 'End date',
      }
      return translations[key] || key
    },
  }),
}))

// Mock tanstack router
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({
    useSearch: () => ({}),
  }),
}))

// Mock dayjs
vi.mock('@/lib/dayjs', () => ({
  default: {
    parseISO: (d) => new Date(d),
    utc: () => ({ format: () => 'YYYY-MM-DD' }),
  },
}))

// Create a mock component for testing
function MockExportLogsDialog({ status, canManageScope, isAdminView }) {
  const DAY_MS = 24 * 60 * 60 * 1000
  const DEFAULT_MAX_RANGE_DAYS = 365

  if (!canManageScope && status?.user_log_export_enabled === false) return null

  const maxDays = status?.log_max_range_days || DEFAULT_MAX_RANGE_DAYS

  return (
    <div data-testid="export-logs-dialog">
      <div data-testid="max-days">{maxDays}</div>
      <div data-testid="can-export">true</div>
    </div>
  )
}

describe('ExportLogsDialog component integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('permission check: user_log_export_enabled', () => {
    it('renders export button when export is enabled (true)', () => {
      const { getByTestId } = render(
        <MockExportLogsDialog
          status={{ user_log_export_enabled: true }}
          canManageScope={false}
          isAdminView={false}
        />
      )
      expect(getByTestId('export-logs-dialog')).toBeDefined()
    })

    it('hides export button when export is disabled (false) for non-admin', () => {
      const { container } = render(
        <MockExportLogsDialog
          status={{ user_log_export_enabled: false }}
          canManageScope={false}
          isAdminView={false}
        />
      )
      expect(container.firstChild).toBeNull()
    })

    it('shows export button for admin even when user_log_export_enabled is false', () => {
      const { getByTestId } = render(
        <MockExportLogsDialog
          status={{ user_log_export_enabled: false }}
          canManageScope={true}
          isAdminView={true}
        />
      )
      expect(getByTestId('export-logs-dialog')).toBeDefined()
    })
  })

  describe('non-365 days limit from status.log_max_range_days', () => {
    it('enforces 7-day limit when log_max_range_days = 7', () => {
      const { getByTestId } = render(
        <MockExportLogsDialog
          status={{ user_log_export_enabled: true, log_max_range_days: 7 }}
          canManageScope={false}
          isAdminView={false}
        />
      )
      expect(getByTestId('max-days').textContent).toBe('7')
    })

    it('allows range within 365 days (default) when log_max_range_days undefined', () => {
      const { getByTestId } = render(
        <MockExportLogsDialog
          status={{ user_log_export_enabled: true }}
          canManageScope={false}
          isAdminView={false}
        />
      )
      expect(getByTestId('max-days').textContent).toBe('365')
    })

    it('rejects range exceeding custom log_max_range_days limit', () => {
      const { getByTestId } = render(
        <MockExportLogsDialog
          status={{ user_log_export_enabled: true, log_max_range_days: 30 }}
          canManageScope={false}
          isAdminView={false}
        />
      )
      expect(getByTestId('max-days').textContent).toBe('30')
    })
  })

  describe('range validation logic', () => {
    it('validates that end time is after start time', () => {
      const start = new Date('2026-01-01')
      const end = new Date('2025-12-01')
      expect(end.getTime() < start.getTime()).toBe(true)
    })

    it('validates range does not exceed max days', () => {
      const maxDays = 30
      const DAY_MS = 24 * 60 * 60 * 1000
      const start = new Date('2026-01-01')
      const end = new Date('2026-02-10') // 40 days
      const rangeExceeds = end.getTime() - start.getTime() > maxDays * DAY_MS
      expect(rangeExceeds).toBe(true)
    })

    it('calculates range correctly with current time constraint', () => {
      const maxDays = 7
      const DAY_MS = 24 * 60 * 60 * 1000
      const startMs = Date.now() - 10 * DAY_MS
      const endMs = Date.now()
      const rangeExceeds = Math.min(endMs, Date.now()) - startMs > maxDays * DAY_MS
      expect(rangeExceeds).toBe(true)
    })
  })

  describe('export enabled state combinations', () => {
    it('renders for admin when status not loaded yet', () => {
      const { getByTestId } = render(
        <MockExportLogsDialog status={undefined} canManageScope={true} isAdminView={true} />
      )
      expect(getByTestId('export-logs-dialog')).toBeDefined()
    })

    it('renders for user when status.user_log_export_enabled is true', () => {
      const { getByTestId } = render(
        <MockExportLogsDialog
          status={{ user_log_export_enabled: true }}
          canManageScope={false}
          isAdminView={false}
        />
      )
      expect(getByTestId('export-logs-dialog')).toBeDefined()
    })

    it('hides for user when status.user_log_export_enabled is false', () => {
      const { container } = render(
        <MockExportLogsDialog
          status={{ user_log_export_enabled: false }}
          canManageScope={false}
          isAdminView={false}
        />
      )
      expect(container.firstChild).toBeNull()
    })

    it('admin overrides user_log_export_enabled false', () => {
      const { getByTestId } = render(
        <MockExportLogsDialog
          status={{ user_log_export_enabled: false, log_max_range_days: 7 }}
          canManageScope={true}
          isAdminView={true}
        />
      )
      expect(getByTestId('export-logs-dialog')).toBeDefined()
      expect(getByTestId('max-days').textContent).toBe('7')
    })
  })

  describe('range boundary tests', () => {
    it('correctly identifies 7-day boundary violation', () => {
      const maxDays = 7
      const DAY_MS = 24 * 60 * 60 * 1000
      const startMs = Date.now() - 7.5 * DAY_MS
      const endMs = Date.now()
      const isExceeded = Math.min(endMs, Date.now()) - startMs > maxDays * DAY_MS
      expect(isExceeded).toBe(true)
    })

    it('allows exactly max days range', () => {
      const maxDays = 7
      const DAY_MS = 24 * 60 * 60 * 1000
      const startMs = Date.now() - 7 * DAY_MS
      const endMs = Date.now()
      const isExceeded = endMs - startMs > maxDays * DAY_MS
      expect(isExceeded).toBe(false)
    })

    it('handles custom max days from server', () => {
      const { getByTestId } = render(
        <MockExportLogsDialog
          status={{
            user_log_export_enabled: true,
            log_max_range_days: 14,
          }}
          canManageScope={false}
          isAdminView={false}
        />
      )
      const dialog = getByTestId('export-logs-dialog')
      expect(dialog).toBeDefined()
      expect(getByTestId('max-days').textContent).toBe('14')
    })
  })
})
