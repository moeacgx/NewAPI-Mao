import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { CleanupSettings } from '../../../../../shared/database-management/cleanup'
import { HostContext, type DatabaseHost } from '../../../../../shared/database-management/host'
import { useDraft } from '../../../../../shared/database-management/settings'
import type { CleanupPreview, DatabaseStatus } from '../../../../../shared/database-management/api'
import type { DatabaseState } from '../../../../../shared/database-management/use-database'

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
  cleanup_enabled: true,
  log_days: 7,
  task_days: 7,
  summary_days: 90,
  ip_days: 90,
  revision: 1,
}

const baseStatus: DatabaseStatus = {
  last_success: 0,
  last_attempt: 0,
  last_cleanup: 1_700_000_000,
  last_deleted: 10,
  cleanup_status: '',
  next_cleanup_at: 0,
  error: '',
  running: false,
  failures: 0,
  verified_version: '',
  cleanup_error: '',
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
    Switch: (props) => (
      <input
        type='checkbox'
        aria-label={props.label}
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.checked)}
      />
    ),
    Tabs: () => null,
    Table: () => null,
    Confirm: (props) => (
      <div role='dialog' aria-label={props.title}>
        <p>{props.description}</p>
        <button type='button' onClick={props.onCancel}>Cancel</button>
        <button type='button' onClick={props.onConfirm}>{props.confirmText}</button>
      </div>
    ),
  } as DatabaseHost
}

function renderCleanup(
  status: Partial<DatabaseStatus>,
  options: { preview?: CleanupPreview; task?: DatabaseState['task'] } = {}
) {
  const merged = { ...baseStatus, ...status }
  const onStart = vi.fn()
  function Fixture() {
    const draft = useDraft(config)
    const db = {
      config: { data: config, loading: false, error: '' },
      status: { data: merged, loading: false, error: '' },
      preview: options.preview,
      busy: false,
      task: options.task,
      error: '',
      start: onStart,
      save: vi.fn(),
      clearPreview: vi.fn(),
      previewCleanup: vi.fn(),
    } as unknown as DatabaseState
    return (
      <HostContext.Provider value={createHost()}>
        <CleanupSettings config={config} db={db} draft={draft} />
      </HostContext.Provider>
    )
  }
  render(<Fixture />)
  return onStart
}

const preview: CleanupPreview = {
  revision: 1,
  preview_at: 1_700_000_100,
  total: 10,
  items: [{ name: 'logs', days: 7, rows: 10, oldest_at: 1_700_000_000 }],
}

describe('database online compaction controls', () => {
  it('confirms before starting an online compaction task', async () => {
    const user = userEvent.setup()
    const onStart = renderCleanup({ compact_supported: true })

    await user.click(screen.getByRole('button', { name: 'Compact online' }))
    const dialog = screen.getByRole('dialog', { name: 'Compact database online?' })
    await user.click(within(dialog).getByRole('button', { name: 'Compact online' }))

    expect(onStart).toHaveBeenCalledWith('compact')
  })

  it('disables the compact button while a compaction task is active', () => {
    renderCleanup({ compact_supported: true, compact_status: 'running' })

    expect(screen.getByRole('button', { name: 'Compact online' })).toBeDisabled()
    expect(screen.getByText('Compacting...')).toBeInTheDocument()
  })

  it('disables cleanup while the current manual task is a compaction', () => {
    renderCleanup(
      { compact_supported: true, compact_status: '', cleanup_status: '' },
      { preview, task: { job: 'compact', id: 'task-1' } }
    )

    expect(screen.getByRole('button', { name: 'Compact online' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Clean up once' })).toBeDisabled()
    expect(screen.getByText('Compacting...')).toBeInTheDocument()
  })

  it('keeps online compaction disabled when the backend lacks capability status', () => {
    renderCleanup({ compact_supported: undefined })

    expect(screen.getByRole('button', { name: 'Compact online' })).toBeDisabled()
  })

  it('explains that online compaction requires PostgreSQL when unsupported', () => {
    renderCleanup({ compact_supported: false })

    expect(screen.getByRole('button', { name: 'Compact online' })).toBeDisabled()
    expect(screen.getByText('Online compaction currently supports PostgreSQL only.')).toBeInTheDocument()
  })
})
