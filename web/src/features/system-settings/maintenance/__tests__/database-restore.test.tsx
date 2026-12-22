import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { DatabaseStatus } from '../../../../../shared/database-management/api'
import {
  HostContext,
  type DatabaseHost,
} from '../../../../../shared/database-management/host'
import { History } from '../../../../../shared/database-management/overview'
import type { DatabaseState } from '../../../../../shared/database-management/use-database'

const baseStatus: DatabaseStatus = {
  last_success: 1_700_000_000,
  last_attempt: 1_700_000_000,
  last_cleanup: 1_700_000_000,
  last_deleted: 0,
  cleanup_status: '',
  next_cleanup_at: 0,
  compact_supported: false,
  restore_supported: true,
  restore_status: '',
  restore_task_id: '',
  error: '',
  running: false,
  failures: 0,
  verified_version: '',
  cleanup_error: '',
}

const config = {
  endpoint: 'https://example.r2.cloudflarestorage.com',
  bucket: 'backup',
  prefix: 'newapi',
  has_credentials: true,
  enabled: false,
  interval_minutes: 2,
  usage_hours: 1,
  daily_hour: 3,
  retention_days: 7,
  verified: true,
  cleanup_enabled: false,
  log_days: 7,
  task_days: 7,
  summary_days: 90,
  ip_days: 90,
  revision: 1,
}

function createHost(): DatabaseHost {
  return {
    request: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    Card: (props) => <section>{props.children}</section>,
    Button: (props) => (
      <button type='button' disabled={props.disabled} onClick={props.onClick}>
        {props.children}
      </button>
    ),
    Field: () => null,
    Switch: () => null,
    Tabs: () => null,
    Table: (props) => (
      <table>
        <tbody>
          {props.rows.map((row) => {
            let cellIndex = 0
            return (
              <tr key={row.key}>
                {row.cells.map((cell) => {
                  cellIndex += 1
                  return <td key={`${row.key}-${cellIndex}`}>{cell}</td>
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    ),
    Confirm: (props) => (
      <div role='dialog' aria-label={props.title}>
        <p>{props.description}</p>
        <button type='button' onClick={props.onCancel}>
          Cancel
        </button>
        <button type='button' onClick={props.onConfirm}>
          {props.confirmText}
        </button>
      </div>
    ),
  } as DatabaseHost
}

function renderHistory(
  status: Partial<DatabaseStatus> = {},
  configOverrides: Partial<typeof config> = {}
) {
  const onStart = vi.fn()
  const db = {
    config: {
      data: { ...config, ...configOverrides },
      loading: false,
      error: '',
    },
    status: { data: { ...baseStatus, ...status }, loading: false, error: '' },
    history: {
      data: [
        {
          version: '20261221T220000Z-abcdef0123456789abcdef0123456789',
          created_at: 1_700_000_000,
          log_at: 1_700_000_000,
          usage_at: 1_700_000_000,
          daily_at: 1_700_000_000,
          uploaded_bytes: 1024,
          duration_ms: 1000,
          rows: 10,
        },
      ],
      loading: false,
      error: '',
    },
    busy: false,
    running: false,
    start: onStart,
  } as unknown as DatabaseState
  render(
    <HostContext.Provider value={createHost()}>
      <History db={db} />
    </HostContext.Provider>
  )
  return onStart
}

describe('database backup restore controls', () => {
  it('confirms before starting an online restore', async () => {
    const user = userEvent.setup()
    const onStart = renderHistory()

    await user.click(screen.getByRole('button', { name: 'Restore backup' }))
    const dialog = screen.getByRole('dialog', { name: 'Restore this backup?' })
    expect(
      within(dialog).getByText(/Restoring will replace/)
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }))

    expect(onStart).toHaveBeenCalledWith(
      'restore',
      '20261221T220000Z-abcdef0123456789abcdef0123456789'
    )
  })

  it('hides restore when the database engine does not support online restore', () => {
    renderHistory({ restore_supported: false })

    expect(
      screen.queryByRole('button', { name: 'Restore backup' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(
        'Online restore is only available for a single PostgreSQL database.'
      )
    ).toBeInTheDocument()
  })

  it('disables restore while another database maintenance task is active', () => {
    renderHistory({ restore_status: 'running' })

    expect(
      screen.getByRole('button', { name: 'Restore backup' })
    ).toBeDisabled()
  })

  it('disables restore until R2 credentials are configured', () => {
    renderHistory({}, { has_credentials: false })

    expect(
      screen.getByRole('button', { name: 'Restore backup' })
    ).toBeDisabled()
  })
})
