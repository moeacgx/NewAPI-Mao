import { Fragment, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

const issues = {
  timeout: 'Upstream timeout',
  rate_limit: 'Upstream rate limit',
  upstream_error: 'Upstream service error',
  stream_interrupted: 'Stream interrupted',
  insufficient_quota: 'Upstream quota exhausted',
  transport_error: 'Connection or transport error',
  protocol_error: 'Protocol or parsing error',
  gateway_error: 'Gateway error',
  client_cancelled: 'Client cancelled',
  client_error: 'Client request error',
  unknown: 'Unknown cause',
}
const stages = {
  auth: 'Authentication',
  dispatch: 'Dispatch',
  channel_select: 'Channel selection',
  pre_upstream: 'Before upstream request',
  connect: 'Upstream connection',
  upstream_response: 'Upstream response',
  stream_transfer: 'Streaming',
  parse: 'Protocol parsing',
  settlement: 'Settlement',
  unfinalized_call: 'Unfinalized call',
}
const outcomes = {
  http_error: 'HTTP error',
  transport_error: 'Connection or transport error',
  protocol_error: 'Protocol or parsing error',
  stream_error: 'Stream interrupted',
  local_error: 'Local processing',
  dispatch_error: 'Dispatch error',
  client_cancelled: 'Client cancelled',
}
const orders = {
  count: 'Failures',
  rate: 'Failure rate',
  calls: 'Channel attempts',
  ttft: 'Slowest first token',
  speed: 'Slowest output',
}
const titles = {
  overview: 'Group impact',
  issues: 'Failure analysis',
  errors: 'Error × group',
  failures: 'Raw failures',
  operations: 'Operations matrix',
  speed: 'Speed monitor',
}
const axes = {
  groups: 'Group',
  models: 'Model',
  channels: 'Channel',
  series: 'Time range',
  error_series: 'Error count trend',
}
const modelLabel = (row) =>
  [row.model_name, row.model_hash?.slice(0, 8)].filter(Boolean).join(' · ')
const stamp = (s) => new Date(s * 1000).toLocaleString()
const pct = (x) => (Number.isFinite(x) ? `${(100 * x).toFixed(2)}%` : '—')
const num = (x) => (Number.isFinite(x) ? x.toLocaleString() : '—')
const tokenFormatter = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 2,
})
const hash = (x) => /^[a-f0-9]{64}$/.test(x)
const channel = (r) =>
  r.channel_id > 0
    ? [r.channel_name, `#${r.channel_id}`].filter(Boolean).join(' ')
    : ''

function translatedError(error, t) {
  const message = String(error || '')
  if (
    message.includes('too many') ||
    message.includes('50,000') ||
    message.includes('50000')
  ) {
    return t('Narrow filters to reduce the result size.')
  }
  if (message.includes('Refresh')) return t('Refresh')
  if (message.includes('expired') || message.includes('window')) {
    return t('This time window is no longer available. Refresh the view.')
  }
  if (message.includes('group') || message.includes('identity')) {
    return t('This group selection is ambiguous or outside the current filter.')
  }
  if (message.includes('unsupported')) {
    return t('This filter combination is not supported.')
  }
  return t('Request failed')
}

function paramsWith(base, fields) {
  const params = new URLSearchParams(base)
  for (const [key, value] of Object.entries(fields)) {
    if (value == null || value === '') params.delete(key)
    else params.set(key, String(value))
  }
  return params
}

function valid(data, params) {
  const view = params.get('view')
  if (
    !data ||
    data.view !== view ||
    !Array.isArray(data.items) ||
    !Number.isInteger(data.total) ||
    data.page !== Number(params.get('page')) ||
    data.page_size !== Number(params.get('page_size')) ||
    !(data.start_timestamp < data.end_timestamp)
  ) {
    return false
  }
  if (
    view === 'errors' &&
    (!Number.isInteger(data.group_total) ||
      data.group_total < 0 ||
      data.column_page !== Number(params.get('channel_page')) ||
      data.column_page_size !== Number(params.get('channel_page_size')))
  ) {
    return false
  }
  if (view === 'errors') {
    const expected = Math.max(
      0,
      Math.min(
        data.column_page_size,
        data.group_total - (data.column_page - 1) * data.column_page_size
      )
    )
    if (!Array.isArray(data.groups) || data.groups.length !== expected) {
      return false
    }
    const keys = new Set(data.groups.map((group) => group.key))
    if (keys.size !== expected || data.groups.some((group) => !group.key)) {
      return false
    }
    if (
      data.items.some(
        (row) =>
          !row.cells ||
          Object.keys(row.cells).length !== keys.size ||
          Object.keys(row.cells).some((key) => !keys.has(key))
      )
    ) {
      return false
    }
  }
  if (
    (params.has('locked') || params.has('lock_end')) &&
    ((params.has('locked') &&
      data.start_timestamp !== Number(params.get('start_timestamp'))) ||
      data.end_timestamp !== Number(params.get('end_timestamp')) ||
      data.model_dimension !== params.get('model_dimension'))
  ) {
    return false
  }
  if (view === 'error_series') {
    return data.items.every(
      (row) => Number.isInteger(row.bucket_ts) && Number.isFinite(row.count)
    )
  }
  if (
    view === 'windows' &&
    (!Array.isArray(data.bands) ||
      data.bands.length !== 5 ||
      [15, 60, 360, 1440, 10080].some(
        (minutes, i) => data.bands[i] !== data.end_timestamp - minutes * 60
      ))
  ) {
    return false
  }
  if (view === 'samples') return data.items.every((r) => r.created_at && r.key)
  if (view === 'overview') {
    const health = data.health_window
    if (params.has('health_end_timestamp')) {
      if (
        health?.current_start_timestamp !==
          Number(params.get('health_start_timestamp')) ||
        health?.current_end_timestamp !==
          Number(params.get('health_end_timestamp')) ||
        health?.baseline_start_timestamp !==
          Number(params.get('baseline_start_timestamp')) ||
        health?.baseline_end_timestamp !== health?.current_start_timestamp
      ) {
        return false
      }
    } else if (health?.current_end_timestamp !== data.end_timestamp) {
      return false
    }
    return (
      data.axis === params.get('axis') &&
      data.model_dimension === params.get('model_dimension') &&
      Number.isInteger(data.summary?.attention) &&
      data.items.every((row) => row.key && Number.isInteger(row.attention))
    )
  }
  return (
    data.summary &&
    data.items.every((r) => {
      if (typeof r.key !== 'string' || !Number.isFinite(r.calls)) return false
      if (view === 'errors') return r.cells && typeof r.cells === 'object'
      if (view === 'series') return r.start < r.end
      if (view === 'windows' && data.bands.some((start) => !r.cells?.[start])) {
        return false
      }
      if (view === 'channels' || params.has('by_channel')) {
        return r.key.endsWith(`/${r.channel_id || 0}`)
      }
      if (view === 'models') return r.key.endsWith(`/${r.model_hash || ''}`)
      return r.key === r.group_key || r.key.startsWith('unknown:')
    })
  )
}

function useReport(load, params) {
  const url = `/api/channel-analytics/impact?${params.toString()}`
  const [state, set] = useState({})
  const [attempt, retry] = useState(0)
  const key = `${url}#${attempt}`
  useEffect(() => {
    set({ key })
    const controller = new AbortController()
    load(url, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return
        if (
          !response?.success ||
          !valid(response.data, new URLSearchParams(url.split('?')[1]))
        ) {
          throw new Error(response?.message || 'Request failed')
        }
        set({ key, data: response.data })
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          set({
            key,
            error:
              error.response?.data?.message ||
              error.message ||
              'Request failed',
          })
        }
      })
    return () => controller.abort()
  }, [key, url, load])
  return {
    ...(state.key === key ? state : {}),
    loading: state.key !== key || (!state.data && !state.error),
    retry: () => retry(attempt + 1),
  }
}

function Pager({ ctx, data, onPage }) {
  const { Button, t } = ctx
  const { page, page_size: size, total } = data
  const pages = Math.ceil(total / size)
  return (
    <div className='ci-line ci-foot'>
      <span>
        {t('Total')} {num(total)}
      </span>
      {(pages > 1 || page > 1) && (
        <>
          <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>
            {t('Previous')}
          </Button>
          {page} / {Math.max(1, pages)}
          <Button disabled={page >= pages} onClick={() => onPage(page + 1)}>
            {t('Next')}
          </Button>
        </>
      )}
    </div>
  )
}

function Metric({ row, field, data, t, summary = false }) {
  const value = row[field]
  if (field === 'rate') {
    if (Number.isFinite(value)) return <b>{pct(value)}</b>
    let reason = 'Insufficient samples or coverage'
    if (!row.calls && !row.records) reason = 'No eligible attempts'
    if (row.reason === 'attempts_unverified') reason = row.reason
    return (
      <>
        —<small>{t(reason)}</small>
      </>
    )
  }
  const first = field === 'ttft'
  const samples = first ? row.first : row.generated
  const total = first ? row.stream_successes : row.generation_candidates
  const hasCoverage =
    Number.isFinite(total) &&
    Number.isFinite(samples) &&
    total > 0 &&
    samples >= 0 &&
    samples <= total
  const coverage = hasCoverage && (
    <small className='ci-timing-samples'>
      <span>
        {num(samples)} / {num(total)}
      </span>
      {' · '}
      <span>{pct(samples / total)}</span>
    </small>
  )
  if (!Number.isFinite(value)) {
    const missing = first
      ? t('No first-token timing')
      : t('No paired generation timing')
    return (
      <>
        {summary ? <strong>—</strong> : '—'}
        {!row.reason && samples === 0 && coverage}
        <small>{row.reason ? t(row.reason) : missing}</small>
      </>
    )
  }
  const sufficient = first
    ? row.ttft_sample_sufficient
    : row.speed_sample_sufficient
  const reading = value.toFixed(first ? 2 : 1)
  return (
    <>
      {summary ? (
        <strong>{reading}</strong>
      ) : (
        <TimingGauge
          first={first}
          value={value}
          reading={reading}
          config={data.config}
          reference={sufficient === false}
        />
      )}
      {coverage || (
        <small>
          {t('Effective samples')} {num(samples)}
        </small>
      )}
      {sufficient === false && (
        <small>
          {row.reason === 'Stale samples'
            ? t('Stale samples')
            : t('Reference only')}
        </small>
      )}
    </>
  )
}

function TimingGauge({ first, value, reading, config, reference }) {
  const cuts = first
    ? [
        config.ttft_deep_green_seconds,
        config.ttft_green_yellow_seconds,
        config.ttft_yellow_red_seconds,
      ]
    : [
        config.output_speed_red_yellow,
        config.output_speed_yellow_green,
        config.output_speed_green_deep,
      ]
  if (!cuts.every(Number.isFinite) || cuts[2] <= 0) return <b>{reading}</b>
  const level = cuts.filter((boundary) => value >= boundary).length
  const band = first ? 3 - level : level
  const tone = reference ? 'reference' : band
  return (
    <span className={`ci-gauge ci-tone-${tone}`}>
      {reading}
      <i style={{ width: `${Math.min(100, (value * 80) / cuts[2])}%` }} />
    </span>
  )
}

function Summary({ data, t, timing = true }) {
  const row = data.summary
  return (
    <div className='ci-kpis'>
      <div>
        {t('Eligible attempts')}
        <strong>{num(row.calls)}</strong>
      </div>
      <div>
        {t('Failure rate')}
        <strong>{pct(row.rate)}</strong>
        <small>
          {t('Failures')} {num(row.failures)}
        </small>
      </div>
      {timing ? (
        <>
          <div>
            {t('First-token wait')} {t('Seconds')}
            <Metric field='ttft' row={row} data={data} t={t} summary />
          </div>
          <div>
            {t('Output speed')} token/s
            <Metric field='speed' row={row} data={data} t={t} summary />
          </div>
        </>
      ) : (
        <>
          <div>
            {t('Average total duration')} · {t('Seconds')}
            <strong>{row.duration?.toFixed(2) ?? '—'}</strong>
          </div>
          <div>
            {t('Output tokens')}
            <strong>
              <TokenCount value={row.cache_output} />
            </strong>
          </div>
        </>
      )}
    </div>
  )
}

TokenCount.format = function formatTokens(value) {
  return Number.isFinite(value) ? tokenFormatter.format(value) : '—'
}

export function TokenCount({ value }) {
  const exact = `${num(value)} Token`
  return (
    <span className='ci-token-value' title={exact} aria-label={exact}>
      {TokenCount.format(value)}
    </span>
  )
}

export function CacheBadge({ row, t }) {
  const ratio = Number.isFinite(row.cache_ratio) ? pct(row.cache_ratio) : '—'
  return (
    <span
      className='ci-cache-badge'
      aria-label={`${t('Cache read ratio')} ${ratio}`}
    >
      <svg
        viewBox='0 0 24 24'
        width='12'
        height='12'
        fill='none'
        stroke='currentColor'
        strokeWidth='2'
        aria-hidden='true'
      >
        <ellipse cx='12' cy='5' rx='9' ry='3' />
        <path d='M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5M3 12c0 1.66 4 3 9 3s9-1.34 9-3' />
      </svg>
      {ratio}
    </span>
  )
}

function CacheUsage({ row, t, wide = false, table = false }) {
  const coverage = `${num(row.cache_pair_count || 0)} / ${num(row.cache_usage_count || 0)}`
  return (
    <div className={wide ? 'ci-cache-detail' : 'ci-cache-cell'}>
      <span className='ci-token-pair'>
        {!table && (
          <>
            {t('Input')} / {t('Output')}{' '}
          </>
        )}
        <b>
          <TokenCount value={row.cache_input} /> /{' '}
          <TokenCount value={row.cache_output} />
        </b>{' '}
      </span>
      <span className='ci-cache-read'>
        <span>
          {t('Cache read')} ↓ <TokenCount value={row.cache_read} />
        </span>{' '}
        <CacheBadge row={row} t={t} />
      </span>
      <span className='ci-cache-write'>
        {t('Cache write')} ↑ <TokenCount value={row.cache_write} />
      </span>
      <small className='ci-cache-meta'>
        <span>
          {t('Paired input')} <TokenCount value={row.cache_paired_input} />
        </span>
        <span>
          {t('Coverage')} {coverage}
        </span>
      </small>
    </div>
  )
}

function Grid({ headers, children, columnKeys = [] }) {
  return (
    <div
      className='ci-scroll'
      tabIndex={0}
      role='region'
      aria-label={headers[0]}
    >
      <table>
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th scope='col' key={columnKeys[i] ?? h}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

function RowLink({ ctx, row, children, extra = {}, axis = 'models', label }) {
  const { t, params, open, view } = ctx
  const dimension = params.get('model_dimension') || 'requested'
  const key = `${dimension}_model_hashes`
  const hasModel =
      view === 'models' ||
      view === 'samples' ||
      ctx.axis === 'models' ||
      (view === 'errors' && axis === 'models' && hash(row.model_hash)),
    hasChannel =
      view === 'channels' ||
      view === 'samples' ||
      params.has('by_channel') ||
      ctx.axis === 'channels' ||
      (view === 'errors' && axis === 'channels' && row.channel_id > 0)
  if (
    !row.group_key ||
    (hasModel && !hash(row.model_hash)) ||
    (hasChannel && !(row.channel_id > 0)) ||
    (view === 'samples' && !hash(row.fingerprint) && !row.issue_type)
  ) {
    return (
      <>
        {children}
        <small>{t('Unknown identity')}</small>
      </>
    )
  }
  const selected = paramsWith(params, { group_key: row.group_key, ...extra })
  if (hasModel) {
    selected.set('model_dimension', dimension)
    selected.set(key, row.model_hash)
  }
  if (hasChannel) selected.set('channel_ids', row.channel_id)
  const path = [
    row.group_name || t('Unknown'),
    hasModel && modelLabel(row),
    label,
    hasChannel && channel(row),
    extra.fingerprint && row.summary,
  ].filter(Boolean)
  return (
    <button
      type='button'
      className='ci-link'
      aria-haspopup='dialog'
      aria-label={[...path, typeof children === 'string' ? children : '']
        .filter(Boolean)
        .join(', ')}
      onClick={() => open(selected, path, hasModel, hasChannel, axis)}
    >
      {children}
    </button>
  )
}

function Rates({ ctx, data }) {
  const { view, t } = ctx
  const timing = ctx.timing
  const records =
    ctx.params.has('issue_type') &&
    (!data.coverage?.complete ||
      ['client_cancelled', 'client_error', 'unknown'].includes(
        ctx.params.get('issue_type')
      ))
  const headers = [
    t(axes[view]),
    t('Failure rate'),
    `${t(records ? 'Recorded events' : 'Failures')} / ${t('Channel attempts')}`,
    t('Failure contribution'),
    ...(timing
      ? [
          `${t('First-token wait')} · ${t('Seconds')}`,
          `${t('Output speed')} · token/s`,
        ]
      : [`${t('Average total duration')} · ${t('Seconds')}`]),
  ]
  const showCache = ctx.tab === 'overview' || ctx.tab === 'models'
  if (showCache) headers.splice(1, 0, t('Tokens · input / output'))
  return (
    <Grid headers={headers}>
      {data.items.map((r) => {
        let title = r.group_name
        if (view === 'models') title = modelLabel(r)
        if (view === 'channels') title = channel(r)
        return (
          <tr key={r.key}>
            <td>
              {view === 'series' ? (
                <>
                  {stamp(r.start)}
                  <small>{stamp(r.end)}</small>
                </>
              ) : (
                <>
                  <RowLink ctx={ctx} row={r}>
                    {title || t('Unknown')}
                  </RowLink>
                  <small>
                    {view === 'groups'
                      ? `${t('Models')} ${r.models} · ${t('Channels')} ${r.channels}`
                      : r.group_name}
                  </small>
                </>
              )}
            </td>
            {showCache && (
              <td className='ci-token-cell'>
                <CacheUsage row={r} t={t} table />
              </td>
            )}
            <td>
              <Metric field='rate' row={r} data={data} t={t} />
            </td>
            <td>
              {num(records ? r.records : r.failures)} / {num(r.calls)}
              {r.last_seen_at > 0 && (
                <small>
                  {t('Most recent')} {stamp(r.last_seen_at)}
                </small>
              )}
              {!records && ctx.params.has('issue_type') && (
                <small>
                  {t('Recorded events')} {num(r.records)}
                </small>
              )}
            </td>
            <td>
              {pct(r.share)}
              {r.share != null && (
                <i className='ci-share' style={{ width: pct(r.share) }} />
              )}
            </td>
            {timing && (
              <>
                <td>
                  <Metric field='ttft' row={r} data={data} t={t} />
                </td>
                <td>
                  <Metric field='speed' row={r} data={data} t={t} />
                </td>
              </>
            )}
            {!timing && <td>{r.duration?.toFixed(2) ?? '—'}</td>}
          </tr>
        )
      })}
    </Grid>
  )
}

function Samples({ ctx, data }) {
  const { t } = ctx
  return (
    <Grid
      headers={[
        'Time',
        'Group',
        'Model',
        'Channel',
        'Status',
        'Stage',
        'Error summary',
      ].map((x) => t(x))}
    >
      {data.items.map((r) => (
        <tr key={r.key}>
          <td>
            {stamp(r.created_at)}
            <small>
              {r.request_id} · {r.attempt}
            </small>
          </td>
          <td>{r.group_name || t('Unknown')}</td>
          <td>{modelLabel(r) || '—'}</td>
          <td>{channel(r) || '—'}</td>
          <td>
            {(
              ctx.params.get('status_scope') === 'client'
                ? r.client_present
                : r.present
            )
              ? (ctx.params.get('status_scope') === 'client'
                  ? r.client_status
                  : r.status) || t('No HTTP response')
              : '—'}
            <small>
              {r.stream == null
                ? t('Unknown')
                : t(r.stream ? 'Streaming' : 'Non-streaming')}
            </small>
            <small>{t(issues[r.issue_type] || 'Unknown cause')}</small>
          </td>
          <td>{t(stages[r.stage] || 'Unknown stage')}</td>
          <td>
            <small>{t(outcomes[r.outcome] || 'Unknown cause')}</small>
            {ctx.kind === 'samples' ? (
              r.summary || t('Unclassified')
            ) : (
              <RowLink
                ctx={ctx}
                row={r}
                extra={{
                  fingerprint: r.fingerprint,
                  issue_type: r.issue_type,
                  error_stage: r.stage || ctx.params.get('error_stage'),
                  outcome: r.outcome || ctx.params.get('outcome'),
                  stream: r.stream ?? ctx.params.get('stream'),
                  status_scope: ctx.params.get('status_scope'),
                  client_status_codes:
                    ctx.params.get('status_scope') === 'client' &&
                    r.client_present
                      ? String(r.client_status)
                      : ctx.params.get('client_status_codes'),
                  upstream_status_codes:
                    ctx.params.get('status_scope') !== 'client' && r.present
                      ? String(r.status)
                      : ctx.params.get('upstream_status_codes'),
                  classification: r.fingerprint ? null : 'unclassified',
                }}
              >
                {r.summary || t('Unclassified')}
              </RowLink>
            )}
            {!r.eligible && <small>{t('Not attributable')}</small>}
          </td>
        </tr>
      ))}
    </Grid>
  )
}

function ErrorSeries({ ctx, data }) {
  const { t } = ctx
  return (
    <Grid headers={[t('Time'), t('Recorded events')]}>
      {data.items.map((point) => (
        <tr key={point.bucket_ts}>
          <td>
            {stamp(point.bucket_ts)}
            <small>
              {ctx.params.get('fingerprint')?.slice(0, 16) ||
                t(issues[ctx.params.get('issue_type')] || 'Unknown cause')}
            </small>
          </td>
          <td>{num(point.count)}</td>
        </tr>
      ))}
    </Grid>
  )
}

function ErrorMatrix({ ctx, data, rate, setColumn }) {
  const { t } = ctx,
    groups = data.groups || []
  return (
    <>
      <Grid
        columnKeys={['summary', 'total', ...groups.map((g) => g.key)]}
        headers={[
          t('Error summary'),
          t('Total'),
          ...groups.map((g) =>
            [g.group_name || t('Unknown'), modelLabel(g), channel(g)]
              .filter(Boolean)
              .join(' · ')
          ),
        ]}
      >
        {data.items.map((r) => (
          <tr key={r.key}>
            <td>
              {r.summary || t('Unclassified')}
              {r.last_seen_at > 0 && (
                <small>
                  {t('Most recent')} {stamp(r.last_seen_at)}
                </small>
              )}
              <small title={r.fingerprint}>{r.fingerprint?.slice(0, 16)}</small>
            </td>
            <td>
              {rate ? pct(r.rate) : num(r.records)}
              <small>
                {t('Failure contribution')} {pct(r.share)}
              </small>
            </td>
            {groups.map((g) => {
              const cell = r.cells[g.key]
              if (!cell) return <td key={g.key}>{t('Not loaded')}</td>
              const weight = rate
                ? cell.rate
                : cell.records / Math.max(1, r.records)
              const value = rate ? pct(cell.rate) : num(cell.records)
              return (
                <td
                  key={g.key}
                  style={{
                    background: `color-mix(in srgb,var(--ci-blue) ${Math.min(35, 100 * weight)}%,transparent)`,
                  }}
                >
                  {ctx.kind === 'detail' ? (
                    value
                  ) : (
                    <RowLink
                      ctx={ctx}
                      row={{ ...g, summary: r.summary }}
                      axis='channels'
                      extra={{
                        fingerprint: r.fingerprint,
                        classification: r.fingerprint ? null : 'unclassified',
                      }}
                    >
                      {value}
                    </RowLink>
                  )}
                </td>
              )
            })}
          </tr>
        ))}
      </Grid>
      {data.group_total > data.column_page_size && (
        <Pager
          ctx={ctx}
          data={{
            page: data.column_page,
            page_size: data.column_page_size,
            total: data.group_total,
          }}
          onPage={setColumn}
        />
      )}
    </>
  )
}

function Windows({ ctx, data, metric }) {
  const [expanded, set] = useState('')
  const { params, t } = ctx
  return (
    <Grid
      headers={[
        t(params.has('by_channel') ? 'Channel' : 'Group'),
        ...data.bands.map((s) => {
          const title = `${(data.end_timestamp - s) / 60} ${t('Minutes')}`
          if (s < data.start_timestamp) {
            return `${title} · ${t('Outside retention')}`
          }
          return `${title} · ${stamp(s)} – ${stamp(data.end_timestamp)}`
        }),
      ]}
    >
      {data.items.map((r) => (
        <Fragment key={r.key}>
          <tr>
            <td>
              {!params.has('by_channel') && r.group_key && (
                <button
                  type='button'
                  aria-label={`${t('Channels')} ${r.group_name}`}
                  aria-expanded={expanded === r.key}
                  onClick={() => set(expanded === r.key ? '' : r.key)}
                >
                  {expanded === r.key ? '−' : '+'}
                </button>
              )}
              <RowLink
                ctx={ctx}
                row={r}
                extra={{
                  start_timestamp: Math.max(
                    data.end_timestamp - 86400,
                    data.start_timestamp
                  ),
                }}
              >
                {channel(r) || r.group_name || t('Unknown')}
              </RowLink>
            </td>
            {data.bands.map((start) => {
              const cell = r.cells[start]
              if (start < data.start_timestamp) {
                return (
                  <td key={start}>
                    —<small>{t('Outside retention')}</small>
                  </td>
                )
              }
              return (
                <td key={start}>
                  <RowLink
                    ctx={ctx}
                    row={r}
                    label={`${(data.end_timestamp - start) / 60} ${t('Minutes')}`}
                    extra={{ start_timestamp: start }}
                  >
                    <Metric field={metric} row={cell} data={data} t={t} />
                    {metric === 'rate' && <small>{num(cell.calls)}</small>}
                  </RowLink>
                </td>
              )
            })}
          </tr>
          {expanded === r.key && (
            <tr>
              <td colSpan={data.bands.length + 1}>
                <Report
                  {...ctx}
                  base={paramsWith(params, {
                    group_key: r.group_key,
                    by_channel: 1,
                  })}
                  kind='expanded'
                  initial='windows'
                  sort={metric}
                />
              </td>
            </tr>
          )}
        </Fragment>
      ))}
    </Grid>
  )
}

function Report({
  load,
  Button,
  t,
  base,
  tab,
  kind,
  initial,
  sort,
  open,
  canSwitch = false,
  onStatus,
}) {
  const main = kind === 'main'
  const [state, set] = useState({
    view: initial,
    page: 1,
    column: 1,
    sort: sort || 'count',
    issue: '',
    stage: '',
    rate: false,
    samples: false,
    stream: base.get('stream') || '',
    outcome: base.get('outcome') || '',
    status:
      base.get('client_status_codes') ||
      base.get('upstream_status_codes') ||
      '',
    statusScope: base.has('client_status_codes') ? 'client' : 'upstream',
  })
  const {
    page,
    column,
    view,
    issue,
    stage,
    rate,
    samples,
    stream,
    outcome,
    status,
    statusScope,
  } = state
  const order = kind === 'expanded' ? sort : state.sort
  const [locked, pin] = useState(null)
  const change = (fields) => set({ ...state, page: 1, column: 1, ...fields })
  const breakdown = main && ['overview', 'issues'].includes(tab)
  const axis = state.axis || 'groups'
  let params = paramsWith(locked || base, {
    view,
    page,
    page_size: 30,
    sort_by: order,
    channel_page: column,
    channel_page_size: 6,
    breakdown: breakdown ? 1 : null,
  })
  if (main) {
    params = paramsWith(params, { issue_type: issue, error_stage: stage })
  }
  if (main && tab === 'failures') {
    params = paramsWith(params, {
      stream,
      outcome,
      status_scope: statusScope,
      client_status_codes: statusScope === 'client' ? status : null,
      upstream_status_codes: statusScope === 'upstream' ? status : null,
    })
  }
  if (view === 'errors' && axis !== 'groups') params.set('axis', axis)
  const report = useReport(load, params)
  const { data, error, retry, loading } = report
  useEffect(() => {
    if (main) {
      onStatus?.({
        loading,
        error: error || '',
        meta: data?.meta || null,
        empty: !!data && !error && data.items?.length === 0,
      })
    }
  }, [main, onStatus, loading, error, data])
  const context = data
    ? paramsWith(locked || base, {
        minutes: null,
        start_timestamp: view === 'windows' ? null : data.start_timestamp,
        end_timestamp: data.end_timestamp,
        model_dimension: data.model_dimension,
        locked: view === 'windows' ? null : 1,
        lock_end: view === 'windows' ? 1 : null,
        revision: base.has('monitor') ? data.config.revision : null,
      })
    : null
  function update(fields) {
    if (!locked && context) pin(context)
    change(fields)
  }
  const active = paramsWith(context || base, {
    issue_type: params.get('issue_type'),
    error_stage: params.get('error_stage'),
    stream: params.get('stream'),
    outcome: params.get('outcome'),
    status_scope: params.get('status_scope'),
    failure_owners: params.get('failure_owners'),
    error_stages: params.get('error_stages'),
    client_status_codes: params.get('client_status_codes'),
    upstream_status_codes: params.get('upstream_status_codes'),
  })
  const timing =
    stream !== 'false' &&
    !(
      tab === 'overview' &&
      (data?.summary?.reason === 'No streaming samples' ||
        Number.isFinite(data?.summary?.duration))
    )
  const ctx = {
    timing,
    load,
    Button,
    t,
    params: active,
    kind,
    view,
    tab,
    axis,
    sort: order,
    open: (p, path, m, c, next) => {
      const frozen = paramsWith(p, {
        start_timestamp: p.get('start_timestamp') || data.start_timestamp,
        end_timestamp: data.end_timestamp,
        locked: 1,
        lock_end: null,
        by_channel: null,
        detail: 1,
      })
      open(frozen, path, m, c, next, order)
    },
  }
  const windowed = view === 'windows'
  const compact = ['expanded', 'samples'].includes(kind)
  let labels = orders
  if (windowed) {
    labels = {
      rate: orders.rate,
      ttft: 'First-token wait',
      speed: 'Output speed',
    }
  }
  if (tab === 'speed') labels = { ttft: orders.ttft, speed: orders.speed }
  if (tab === 'issues') labels = { ...orders, recent: 'Most recent' }
  if (stream === 'false') {
    labels = Object.fromEntries(
      Object.entries(labels).filter(
        ([key]) => key !== 'speed' && key !== 'ttft'
      )
    )
  }
  const switchable = canSwitch || (main && tab === 'issues')
  const opts = switchable ? ['models', 'channels'] : []
  if (main && tab === 'issues') opts.unshift('groups')
  return (
    <section className={compact ? 'ci-inner' : 'ci-panel'}>
      {!compact && (
        <div className='ci-line'>
          <b>{t(main ? titles[tab] : axes[view] || 'Error summary')}</b>
          {opts.map((a) => (
            <Button
              key={a}
              aria-pressed={view === a}
              onClick={() => update({ view: a })}
            >
              {t(axes[a])}
            </Button>
          ))}
          {main &&
            view === 'errors' &&
            ['groups', 'models', 'channels'].map((a) => (
              <Button
                key={a}
                aria-pressed={axis === a}
                onClick={() => update({ axis: a })}
              >
                {t(axes[a])}
              </Button>
            ))}
          {view === 'errors' && (
            <label>
              {t('Sort')}{' '}
              <select
                value={order}
                onChange={(e) => update({ sort: e.target.value })}
              >
                <option value='count'>{t('Recorded events')}</option>
                <option value='recent'>{t('Most recent')}</option>
              </select>
            </label>
          )}
          {!['series', 'error_series', 'samples', 'errors'].includes(view) && (
            <label>
              {t('Sort')}{' '}
              <select
                value={order}
                onChange={(e) => update({ sort: e.target.value })}
              >
                {Object.entries(labels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {view === 'errors' && (
            <Button
              aria-pressed={rate}
              onClick={() => set({ ...state, rate: !rate })}
            >
              {t(rate ? 'Recorded events' : 'Failure rate')}
            </Button>
          )}
          {main && ['issues', 'failures', 'errors'].includes(tab) && (
            <label>
              {t('Issue type')}{' '}
              <select
                value={issue}
                onChange={(e) => update({ issue: e.target.value })}
              >
                <option value=''>{t('All')}</option>
                {Object.entries(issues).map(([k, v]) => (
                  <option key={k} value={k}>
                    {t(v)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {main && view === 'samples' && (
            <label>
              {t('Stage')}{' '}
              <select
                value={stage}
                onChange={(e) => update({ stage: e.target.value })}
              >
                <option value=''>{t('All')}</option>
                {Object.entries(stages).map(([k, v]) => (
                  <option key={k} value={k}>
                    {t(v)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {kind === 'detail' && ['errors', 'error_series'].includes(view) && (
        <Button
          onClick={() =>
            update({ view: view === 'errors' ? 'error_series' : 'errors' })
          }
        >
          {t(view === 'errors' ? 'Error count trend' : 'Back')}
        </Button>
      )}
      {main && tab === 'failures' && (
        <div className='ci-line'>
          {data && (
            <section className='ci-panel'>
              <b>
                {t(
                  statusScope === 'client'
                    ? 'Client status distribution'
                    : 'Upstream status distribution'
                )}
              </b>
              {(data.statuses || []).map((item) => (
                <button
                  type='button'
                  className='ci-line ci-status'
                  key={`${item.status_present}-${item.status_code}`}
                  disabled={!item.status_present}
                  onClick={() => update({ status: String(item.status_code) })}
                >
                  <span>
                    {item.status_present
                      ? item.status_code
                      : t('Unknown status')}
                  </span>
                  <strong>{num(item.count)}</strong>
                </button>
              ))}
            </section>
          )}
          <label>
            {t('Response type')}{' '}
            <select
              value={stream}
              onChange={(e) => update({ stream: e.target.value })}
            >
              <option value=''>{t('All')}</option>
              <option value='true'>{t('Streaming')}</option>
              <option value='false'>{t('Non-streaming')}</option>
            </select>
          </label>
          <label>
            {t('Outcome')}{' '}
            <select
              value={outcome}
              onChange={(e) => update({ outcome: e.target.value })}
            >
              <option value=''>{t('All')}</option>
              {[
                'client_cancelled',
                'http_error',
                'transport_error',
                'protocol_error',
                'stream_error',
                'local_error',
                'dispatch_error',
              ].map((x) => (
                <option key={x} value={x}>
                  {t(outcomes[x] || x)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Status source')}{' '}
            <select
              value={statusScope}
              onChange={(e) =>
                update({ statusScope: e.target.value, status: '' })
              }
            >
              <option value='upstream'>{t('Upstream status')}</option>
              <option value='client'>{t('Client status')}</option>
            </select>
          </label>
          <label>
            {t(statusScope === 'client' ? 'Client status' : 'Upstream status')}{' '}
            <input
              aria-label={t(
                statusScope === 'client' ? 'Client status' : 'Upstream status'
              )}
              inputMode='numeric'
              value={status}
              onChange={(e) =>
                update({ status: e.target.value.replaceAll(/[^0-9,xX]/g, '') })
              }
            />
          </label>
        </div>
      )}
      {error && (
        <div className='ci-line' role='alert'>
          {translatedError(error, t)}
          <Button onClick={retry}>{t('Retry')}</Button>
        </div>
      )}
      {!error && !data && (
        <div className='ci-line' role='status'>
          {t('Loading')}
        </div>
      )}
      {data && (
        <>
          {!compact && (
            <div className='ci-line'>
              <small>
                {stamp(data.start_timestamp)} – {stamp(data.end_timestamp)} ·{' '}
                {t(
                  data.model_dimension === 'requested'
                    ? 'Requested model'
                    : 'Upstream model'
                )}
              </small>
              {data.summary && (
                <small>
                  {t('Eligible attempts only')} ≥ {data.minimum}
                  {view !== 'errors' && timing && (
                    <>
                      {' '}
                      ·{' '}
                      {t(
                        'First-token samples / successful streams · Speed samples / eligible outputs'
                      )}
                    </>
                  )}
                </small>
              )}
              {data.summary && !data.reliable && (
                <small>{t('attempts_unverified')}</small>
              )}
              {(view === 'samples' || data.coverage?.reasons?.length > 0) && (
                <small>{t('Recorded subset')}</small>
              )}
              {data.expired && <small>{t('failure_retention')}</small>}
              {data.coverage?.reasons?.map((x) => (
                <small key={x}>{t(x)}</small>
              ))}
            </div>
          )}
          {data.summary &&
            (kind === 'detail' || (main && tab === 'overview')) && (
              <Summary data={data} t={t} timing={timing} />
            )}
          {data.summary && (tab === 'overview' || tab === 'models') && (
            <CacheUsage row={data.summary} t={t} wide />
          )}
          {breakdown && (
            <div className='ci-types'>
              {[
                '',
                ...Object.keys(issues).filter(
                  (k) =>
                    !['client_cancelled', 'client_error', 'unknown'].includes(k)
                ),
              ].map((k) => {
                const count = k
                  ? (data.summary.types?.[k] ??
                    (data.coverage.complete ? 0 : null))
                  : data.summary.all_failures
                const validRate =
                  count != null &&
                  (k ? data.coverage.complete : data.reliable) &&
                  data.summary.calls >= data.minimum
                return (
                  <button
                    key={k}
                    type='button'
                    aria-pressed={issue === k}
                    onClick={() => update({ issue: k })}
                  >
                    {t(issues[k] || 'All')}
                    <strong>
                      {validRate ? pct(count / data.summary.calls) : '—'}
                    </strong>
                    {num(count)}
                    {k && data.coverage && !data.coverage.complete && (
                      <small>{t('Recorded events')}</small>
                    )}
                    {data.coverage.complete && (
                      <i
                        className='ci-share'
                        style={{
                          width: pct(
                            count / Math.max(1, data.summary.all_failures)
                          ),
                        }}
                      />
                    )}
                  </button>
                )
              })}
            </div>
          )}
          {view === 'samples' && <Samples data={data} ctx={ctx} />}
          {view === 'error_series' && <ErrorSeries data={data} ctx={ctx} />}
          {view === 'errors' && (
            <ErrorMatrix
              data={data}
              ctx={ctx}
              rate={rate}
              setColumn={(c) => update({ column: c })}
            />
          )}
          {windowed && <Windows ctx={ctx} data={data} metric={order} />}
          {axes[view] &&
            view !== 'error_series' &&
            !(main && tab === 'errors') && <Rates ctx={ctx} data={data} />}
          {!data.items.length && (
            <div className='ci-line'>{t('No matching records')}</div>
          )}
          <Pager
            ctx={ctx}
            data={data}
            onPage={(p) => update({ page: p, column })}
          />
          {main && ['overview', 'issues', 'errors'].includes(tab) && (
            <small className='ci-line'>
              {t(
                'Rate = failures / eligible attempts, including retries. Contribution = share of parent failures.'
              )}
            </small>
          )}
          {kind === 'detail' && view === 'errors' && (
            <>
              <Button
                aria-expanded={samples}
                onClick={() => set({ ...state, samples: !samples })}
              >
                {t('Raw failures')}
              </Button>
              {samples && (
                <Report
                  {...ctx}
                  base={active}
                  initial='samples'
                  kind='samples'
                  open={open}
                />
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}

const overviewAxes = ['models', 'channels', 'groups']
const clearHealth = {
  health_level: null,
  health_start_timestamp: null,
  health_end_timestamp: null,
  baseline_start_timestamp: null,
  health_scope: null,
}
const healthLabels = {
  abnormal: 'Abnormal',
  attention: 'Needs attention',
  normal: 'Healthy',
  insufficient_data: 'Insufficient data',
}
const overviewSorts = {
  calls: 'Eligible attempts',
  count: 'Failures',
  rate: 'Failure rate',
  output: 'Output tokens',
  attention: 'Needs attention',
}

function ModelOverview({
  base,
  Button,
  t,
  load,
  options,
  health,
  onStatus,
  refreshKey,
}) {
  const [scope, setScope] = useState(() =>
    paramsWith(base, {
      // 健康概览以请求模型判级，即使上游模型也参与了流量筛选。
      model_dimension: health
        ? 'requested'
        : base.get('model_dimension') ||
          (base.has('upstream_model_hashes') ? 'upstream' : 'requested'),
      health_level: health?.level,
      health_start_timestamp: health?.window?.current_start_timestamp,
      health_end_timestamp: health?.window?.current_end_timestamp,
      baseline_start_timestamp: health?.window?.baseline_start_timestamp,
      health_scope: health?.scope,
    })
  )
  const [layers, setLayers] = useState([])
  const [display, setDisplay] = useState({
    axis: 'models',
    tokens: false,
    sort: 'calls',
  })
  const [query, setQuery] = useState('')
  useEffect(() => {
    if (query.trim() === (scope.get('q') || '')) return
    const timer = setTimeout(
      () => setScope(paramsWith(scope, { q: query.trim() })),
      260
    )
    return () => clearTimeout(timer)
  }, [scope, query])
  function reset() {
    setQuery('')
    setDisplay({ axis: 'models', tokens: false, sort: 'calls' })
    setScope(
      new URLSearchParams(
        'minutes=1440&model_dimension=requested&traffic_source=relay&data_origin=live'
      )
    )
  }
  const change = (fields) => setScope(paramsWith(scope, fields))
  const open = (layer) => {
    const source = document.activeElement
    setLayers((stack) => [...stack, { ...layer, source }])
  }
  const ctx = { Button, t, load, open }
  const period = scope.get('minutes') || ''
  const pending = query.trim() !== (scope.get('q') || '')
  return (
    <div className='ci-root ci-overview'>
      <div>
        <div className='ci-line ci-panel ci-filters'>
          <input
            type='search'
            aria-label={t('Search')}
            placeholder={t('Search models, channels or groups')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            aria-label={t('Time range')}
            value={period}
            onChange={(e) =>
              change({
                minutes: e.target.value,
                start_timestamp: null,
                end_timestamp: null,
              })
            }
          >
            {!period && <option value=''>{t('Custom')}</option>}
            <option value='60'>{t('Last hour')}</option>
            <option value='360'>{t('Last 6 hours')}</option>
            <option value='1440'>{t('Last 24 hours')}</option>
            <option value='10080'>{t('Last 7 days')}</option>
          </select>
          <select
            aria-label={t('Group')}
            value={scope.get('groups') || ''}
            onChange={(e) => change({ groups: e.target.value })}
          >
            <option value=''>{t('All groups')}</option>
            {options?.groups?.map((group) => (
              <option key={group.code} value={group.code}>
                {group.name}
              </option>
            ))}
          </select>
          <select
            aria-label={t('Channel')}
            value={scope.get('channel_ids') || ''}
            onChange={(e) => change({ channel_ids: e.target.value })}
          >
            <option value=''>{t('All channels')}</option>
            {options?.channels?.map((item) => (
              <option key={item.channel_id} value={item.channel_id}>
                {channel(item)}
              </option>
            ))}
          </select>
          <select
            aria-label={t('Response type')}
            value={scope.get('stream') || ''}
            onChange={(e) => change({ stream: e.target.value })}
          >
            <option value=''>{t('All response types')}</option>
            <option value='true'>{t('Streaming')}</option>
            <option value='false'>{t('Non-streaming')}</option>
          </select>
          <select
            aria-label={t('Model dimension')}
            value={scope.get('model_dimension')}
            onChange={(e) => change({ model_dimension: e.target.value })}
          >
            <option value='requested'>{t('Requested model')}</option>
            <option value='upstream'>{t('Upstream model')}</option>
          </select>
          {scope.has('health_level') && (
            <Button onClick={() => change(clearHealth)}>
              {t(healthLabels[scope.get('health_level')])} ×
            </Button>
          )}
          <Button onClick={reset}>{t('Reset')}</Button>
        </div>
        {pending ? (
          <div className='ci-panel ci-line' role='status'>
            {t('Loading')}
          </div>
        ) : (
          <OverviewPanel
            key={`${scope}-${refreshKey}`}
            ctx={ctx}
            base={scope}
            onStatus={onStatus}
            display={display}
            onDisplay={setDisplay}
          />
        )}
      </div>
      {layers.length > 0 && (
        <ImpactDialog
          layers={layers}
          t={t}
          Button={Button}
          close={() => setLayers([])}
          back={() => setLayers(layers.slice(0, -1))}
        >
          {layers.map((layer, i) => (
            <div
              className='ci-body'
              key={`${layer.kind}-${layer.base}`}
              hidden={i !== layers.length - 1}
            >
              <OverviewLayer ctx={ctx} layer={layer} />
            </div>
          ))}
        </ImpactDialog>
      )}
    </div>
  )
}

function OverviewLayer({ ctx, layer }) {
  switch (layer.kind) {
    case 'usage':
      return <ExactUsage row={layer.row} t={ctx.t} />
    case 'single':
      return <CombinationDetail ctx={ctx} {...layer} />
    case 'samples':
    case 'series':
      return (
        <Report
          {...ctx}
          tab='models'
          base={layer.base}
          initial={layer.kind}
          kind={layer.kind === 'samples' ? 'samples' : 'detail'}
        />
      )
    default:
      return <OverviewPanel ctx={ctx} {...layer} />
  }
}

function OverviewPanel({
  ctx,
  base,
  kind = 'main',
  parent,
  onStatus,
  display,
  onDisplay,
}) {
  const { t, Button, load, open } = ctx
  const main = kind === 'main'
  const attention = kind === 'attention'
  const choices = main
    ? overviewAxes
    : [...overviewAxes.filter((key) => key !== parent), 'records']
  const initialAxis = parent === 'groups' ? 'models' : 'groups'
  const [local, setLocal] = useState({
    axis: kind === 'compare' ? initialAxis : kind,
    tokens: false,
    sort: 'calls',
  })
  const { axis, tokens, sort } = display || local
  const setDisplay = onDisplay || setLocal
  const [page, setPage] = useState(1)
  const [locked, pin] = useState(null)
  const params = paramsWith(locked || base, {
    view: 'overview',
    axis,
    sort_by: sort,
    page,
    page_size: main ? 30 : 10,
  })
  const { data, error, retry, loading } = useReport(load, params)
  useEffect(() => {
    onStatus?.({
      loading,
      error: error || '',
      meta: data?.meta || null,
      empty: data?.total === 0,
    })
  }, [onStatus, loading, error, data])
  const frozen =
    data &&
    paramsWith(base, {
      locked: 1,
      minutes: null,
      start_timestamp: data.start_timestamp,
      end_timestamp: data.end_timestamp,
    })
  function update(nextPage, nextAxis = axis, nextSort = sort) {
    if (!locked && frozen) pin(frozen)
    setPage(nextPage)
    setDisplay({ axis: nextAxis, sort: nextSort, tokens })
  }
  const row = data?.summary
  const window = data?.health_window
  return (
    <section className='ci-panel' aria-busy={loading}>
      {data && (
        <>
          <div className='ci-line'>
            <b>
              {t('Groups')} {num(row.group_count)} · {t('Models')}{' '}
              {num(row.models)} · {t('Channels')} {num(row.channels)}
            </b>
            {attention ? (
              <strong>
                {t('Abnormal')} {num(row.abnormal)}
              </strong>
            ) : (
              <button
                type='button'
                className='ci-attention'
                disabled={!row.attention}
                onClick={() =>
                  open({
                    kind: 'attention',
                    base: frozen,
                    title: t('Needs attention'),
                  })
                }
              >
                {t('Needs attention')} {num(row.attention)}
              </button>
            )}
          </div>
          <div className='ci-line ci-period'>
            <small>
              {t('Time range')} · {stamp(data.start_timestamp)} –{' '}
              {stamp(data.end_timestamp)}
            </small>
            <small>
              {t('Health window')} · {stamp(window.current_start_timestamp)} –{' '}
              {stamp(window.current_end_timestamp)}
            </small>
          </div>
          {!attention && data.total > 0 && (
            <>
              <Summary data={data} t={t} timing={row.streaming} />
              <div className='ci-summary-usage'>
                <CacheUsage row={row} t={t} wide />
                <button
                  className='ci-link'
                  type='button'
                  onClick={() =>
                    open({
                      kind: 'usage',
                      title: t('Usage details'),
                      base: frozen,
                      row,
                    })
                  }
                >
                  {t('Usage details')}
                </button>
              </div>
            </>
          )}
        </>
      )}
      {(main || kind === 'compare') && (
        <div className='ci-line ci-tools'>
          <div className='ci-segment' role='group' aria-label={t('Compare by')}>
            {choices.map((key) => (
              <button
                type='button'
                key={key}
                aria-pressed={axis === key}
                onClick={() => update(1, key)}
              >
                {t(axes[key] || 'Individual records')}
              </button>
            ))}
          </div>
          <div className='ci-segment' role='group' aria-label={t('Metrics')}>
            <button
              type='button'
              aria-pressed={!tokens}
              onClick={() => setDisplay({ axis, sort, tokens: false })}
            >
              {t('Performance view')}
            </button>
            <button
              type='button'
              aria-pressed={tokens}
              onClick={() => setDisplay({ axis, sort, tokens: true })}
            >
              {t('Token usage')}
            </button>
          </div>
          <select
            aria-label={t('Sort')}
            value={sort}
            onChange={(e) => update(1, axis, e.target.value)}
          >
            {Object.entries(overviewSorts).map(([key, label]) => (
              <option key={key} value={key}>
                {t(label)}
              </option>
            ))}
          </select>
        </div>
      )}
      {error && (
        <div className='ci-line' role='alert'>
          {translatedError(error, t)}
          <Button onClick={retry}>{t('Retry')}</Button>
        </div>
      )}
      {loading && (
        <div className='ci-line' role='status'>
          {t('Loading')}
        </div>
      )}
      {data && (
        <>
          {data.items.length ? (
            <OverviewTable
              {...{ data, axis, tokens, ctx, main }}
              base={frozen}
            />
          ) : (
            <div className='ci-line'>{t('No matching records')}</div>
          )}
          <Pager ctx={ctx} data={data} onPage={update} />
          {main && row.streaming && !tokens && (
            <small className='ci-line'>{t('Streaming timing only')}</small>
          )}
        </>
      )}
    </section>
  )
}

function OverviewTable({ data, axis, tokens, ctx, main, base }) {
  const { t, open } = ctx
  const [media] = useState(() => window.matchMedia?.('(max-width: 700px)'))
  const [narrow, setNarrow] = useState(!!media?.matches)
  useEffect(() => {
    const resize = () => setNarrow(media.matches)
    media?.addEventListener?.('change', resize)
    return () => media?.removeEventListener?.('change', resize)
  }, [media])
  const streaming = data.summary.streaming
  const attention = axis === 'attention'
  const records = attention || axis === 'records'
  const headers = [t(axes[axis] || 'Model')]
  const volume = `${t('Input')} / ${t('Output')}`
  const cache = t('Cache read · ratio')
  if (attention) {
    headers.push(t('Channel'), t('Reason'), t('Details'))
  } else if (tokens) {
    headers.push(
      volume,
      cache,
      t('Cache write'),
      t('Paired input'),
      t('Coverage')
    )
  } else {
    headers.push(
      `${t('Failures')} / ${t('Eligible attempts')}`,
      t('Failure rate')
    )
    if (streaming && !narrow) {
      headers.push(`${t('First-token wait')} · ${t('Seconds')}`)
    }
    if (streaming) headers.push(`${t('Output speed')} · token/s`)
    else headers.push(`${t('Average total duration')} · ${t('Seconds')}`)
    headers.push(volume, cache, t('Needs attention'))
  }
  return (
    <Grid headers={headers}>
      {data.items.map((row) => {
        const title =
          { groups: row.group_name, channels: channel(row) }[axis] ||
          row.model_name ||
          t('Unknown')
        const mode = t(row.stream ? 'Streaming' : 'Non-streaming')
        const subtitle = records
          ? `${row.group_name || t('Unknown')} · ${mode}`
          : [
              axis !== 'groups' && `${t('Groups')} ${num(row.group_count)}`,
              axis !== 'models' && `${t('Models')} ${num(row.models)}`,
              axis !== 'channels' && `${t('Channels')} ${num(row.channels)}`,
            ]
              .filter(Boolean)
              .join(' · ')
        const selected = new URLSearchParams(base)
        if (records || axis === 'groups') {
          selected.set('group_key', row.group_key)
        }
        if (records || axis === 'models') {
          selected.set(`${data.model_dimension}_model_hashes`, row.model_hash)
        }
        if (records || axis === 'channels') {
          selected.set('channel_ids', row.channel_id)
        }
        if (records) selected.set('stream', row.stream)
        const eligible =
          (!(records || axis === 'groups') || !!row.group_key) &&
          (!(records || axis === 'models') || hash(row.model_hash))
        const next = main ? 'compare' : 'records'
        const detail = () =>
          open({
            kind: records ? 'single' : next,
            base: selected,
            title: records ? `${title} · ${channel(row)}` : title,
            parent: axis,
            row,
            data,
            eligible,
          })
        const usage = (
          <td>
            <button
              className='ci-link'
              type='button'
              onClick={() =>
                open({
                  kind: 'usage',
                  title: `${title} · ${t('Usage details')}`,
                  base: selected,
                  row,
                })
              }
            >
              <TokenCount value={row.cache_input} /> /{' '}
              <TokenCount value={row.cache_output} />
            </button>
          </td>
        )
        const read = (
          <td>
            <span className='ci-cache-read'>
              <TokenCount value={row.cache_read} />
              <CacheBadge row={row} t={t} />
            </span>
          </td>
        )
        return (
          <tr
            key={row.key}
            onClick={(e) => {
              if (!e.target.closest('button') && (eligible || records)) {
                e.currentTarget
                  .querySelector('button')
                  ?.focus({ preventScroll: true })
                detail()
              }
            }}
          >
            <td>
              <button
                className='ci-link'
                type='button'
                disabled={!eligible && !records}
                onClick={detail}
              >
                {records && !attention
                  ? `${title} · ${channel(row)}`
                  : title || t('Unknown')}
              </button>
              <small>{subtitle}</small>
              {narrow && row.streaming && !tokens && !attention && (
                <div className='ci-inline-first'>
                  <small>
                    {t('First-token wait')} · {t('Seconds')}
                  </small>
                  <Metric field='ttft' row={row} data={data} t={t} />
                </div>
              )}
            </td>
            {attention && (
              <>
                <td>{channel(row)}</td>
                <td>
                  <Evidence row={row} t={t} />
                </td>
                <td>
                  <button className='ci-link' type='button' onClick={detail}>
                    {t('Details')}
                  </button>
                </td>
              </>
            )}
            {tokens && (
              <>
                {usage}
                {read}
                <td>
                  <TokenCount value={row.cache_write} />
                </td>
                <td>
                  <TokenCount value={row.cache_paired_input} />
                </td>
                <td>
                  {num(row.cache_pair_count)} / {num(row.cache_usage_count)}
                </td>
              </>
            )}
            {!attention && !tokens && (
              <>
                <td>
                  {num(row.failures)} / {num(row.calls)}
                </td>
                <td>
                  <Metric field='rate' row={row} data={data} t={t} />
                </td>
                {row.streaming ? (
                  <>
                    {!narrow && (
                      <td>
                        <Metric field='ttft' row={row} data={data} t={t} />
                      </td>
                    )}
                    <td>
                      <Metric field='speed' row={row} data={data} t={t} />
                    </td>
                  </>
                ) : (
                  <td
                    className='ci-duration'
                    colSpan={streaming && !narrow ? 2 : 1}
                  >
                    {streaming && (
                      <small>
                        {t('Average total duration')} · {t('Seconds')}
                      </small>
                    )}
                    {row.duration?.toFixed(2) ?? '—'}
                  </td>
                )}
                {usage}
                {read}
                <td>
                  {row.attention > 0 ? (
                    <button
                      type='button'
                      className={
                        row.abnormal
                          ? 'ci-attention ci-critical'
                          : 'ci-attention'
                      }
                      aria-label={`${title} · ${t('Needs attention')} ${row.attention}`}
                      disabled={!eligible && !records}
                      onClick={
                        records
                          ? detail
                          : () =>
                              open({
                                kind: 'attention',
                                title: `${title} · ${t('Needs attention')}`,
                                base: selected,
                              })
                      }
                    >
                      {num(row.attention)}
                    </button>
                  ) : (
                    '—'
                  )}
                </td>
              </>
            )}
          </tr>
        )
      })}
    </Grid>
  )
}

function Evidence({ row, t }) {
  return (
    <div className='ci-evidence'>
      <b>{t(healthLabels[row.health_level] || 'Unknown')}</b>
      {row.health_reasons?.map((reason) => {
        const quality = reason.metric === 'quality_success_rate'
        const speed = reason.metric === 'stream_tps'
        const value = (n) => {
          if (quality) return pct(n)
          if (!Number.isFinite(n)) return '—'
          return `${n.toFixed(2)} ${speed ? 'token/s' : 'ms'}`
        }
        const metric = {
          quality_success_rate: 'Success rate',
          stream_tps: 'Output speed',
          ttft: 'First-token wait',
        }[reason.metric]
        const threshold = {
          quality_success_rate: `< ${pct(reason.threshold)}`,
          stream_tps: `↓ ${pct(reason.threshold)}`,
          ttft: `≥ ${reason.threshold}× · ≥ ${reason.minimum_current_value} ms`,
        }[reason.metric]
        return (
          <div key={reason.metric}>
            {t(metric || 'Unknown')} · {value(reason.current_value)}
            {!quality && (
              <small>
                {t('Baseline')} {value(reason.baseline_value)} ·{' '}
                {num(reason.baseline_samples)} · {pct(reason.baseline_coverage)}
              </small>
            )}
            <small>
              {t('Effective samples')} {num(reason.current_samples)} ·{' '}
              {pct(reason.current_coverage)}
            </small>
            {reason.threshold != null && (
              <small>
                {t('Threshold')} {threshold}
              </small>
            )}
          </div>
        )
      })}
    </div>
  )
}

function ExactUsage({ row, t }) {
  return (
    <div className='ci-panel ci-exact'>
      {Object.entries({
        cache_input: 'Input',
        cache_output: 'Output',
        cache_read: 'Cache read',
        cache_write: 'Cache write',
        cache_paired_input: 'Paired input',
      }).map(([key, label]) => (
        <div key={key}>
          <small>{t(label)}</small>
          <strong>
            <TokenCount value={row[key]} />
          </strong>{' '}
          {key === 'cache_read' && <CacheBadge row={row} t={t} />}
          {row[key] >= 1000 && <small>{num(row[key])}</small>}
        </div>
      ))}
      <div>
        <small>{t('Paired reads / usage records')}</small>
        <strong>
          {num(row.cache_pair_count)} / {num(row.cache_usage_count)}
        </strong>
      </div>
    </div>
  )
}

function CombinationDetail({ ctx, row, data, base, eligible }) {
  const { Button, t, open } = ctx
  const window = data.health_window
  const exact = paramsWith(base, { q: null, ...clearHealth, detail: 1 })
  return (
    <>
      <div className='ci-line'>
        <b>
          {row.group_name || t('Unknown')} ·{' '}
          {t(row.stream ? 'Streaming' : 'Non-streaming')}
        </b>
      </div>
      <section className='ci-panel ci-line'>
        <div>
          <small>
            {t('Health window')} · {stamp(window.current_start_timestamp)} –{' '}
            {stamp(window.current_end_timestamp)}
          </small>
          {window.baseline_start_timestamp && (
            <small>
              {t('Baseline')} · {stamp(window.baseline_start_timestamp)} –{' '}
              {stamp(window.baseline_end_timestamp)}
            </small>
          )}
        </div>
        <Evidence row={row} t={t} />
      </section>
      <div className='ci-line'>
        <b>
          {t('Time range')} · {stamp(data.start_timestamp)} –{' '}
          {stamp(data.end_timestamp)}
        </b>
      </div>
      <Summary data={{ ...data, summary: row }} t={t} timing={row.stream} />
      <ExactUsage row={row} t={t} />
      <div className='ci-line'>
        {eligible ? (
          <>
            <Button
              onClick={() =>
                open({ kind: 'series', title: t('Trend'), base: exact })
              }
            >
              {t('Trend')}
            </Button>
            <Button
              onClick={() =>
                open({ kind: 'samples', title: t('Raw failures'), base: exact })
              }
            >
              {t('Raw failures')}
            </Button>
          </>
        ) : (
          t('Unknown identity')
        )}
      </div>
    </>
  )
}

function ImpactDialog({ layers, close, back, children, t, Button }) {
  const ref = useRef(null)
  const previous = useRef(null)
  const current = layers.at(-1)
  const origin = layers[0].source
  useEffect(() => {
    const priorBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const root = ref.current.closest('.ci-root'),
      siblings = []
    let scrollNode = root.parentElement
    while (scrollNode && scrollNode !== document.body) {
      const style = getComputedStyle(scrollNode)
      if (
        scrollNode.scrollHeight > scrollNode.clientHeight &&
        /(auto|scroll)/.test(style.overflowY)
      ) {
        break
      }
      scrollNode = scrollNode.parentElement
    }
    const priorScrollOverflow =
      scrollNode && scrollNode !== document.body
        ? scrollNode.style.overflowY
        : ''
    if (scrollNode && scrollNode !== document.body) {
      scrollNode.style.overflowY = 'hidden'
    }
    for (
      let node = root;
      node && node !== document.body;
      node = node.parentElement
    ) {
      for (const el of node.parentElement.children) {
        if (el !== node && !el.inert) {
          el.inert = true
          siblings.push(el)
        }
      }
    }
    const main = root.firstElementChild
    main.inert = true
    return () => {
      siblings.forEach((el) => {
        el.inert = false
      })
      main.inert = false
      document.body.style.overflow = priorBodyOverflow
      if (scrollNode && scrollNode !== document.body) {
        scrollNode.style.overflowY = priorScrollOverflow
      }
      origin?.focus({ preventScroll: true })
    }
  }, [origin])
  useEffect(() => {
    const source = previous.current?.source
    if (
      source?.isConnected &&
      !source.closest('[hidden]') &&
      ref.current.contains(source)
    ) {
      source.focus({ preventScroll: true })
    } else ref.current.focus({ preventScroll: true })
    previous.current = current
  }, [current])
  function keydown(e) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
    if (e.key !== 'Tab') return
    const list = [
      ...ref.current.querySelectorAll('button:enabled,select,[tabindex="0"]'),
    ].filter((el) => el.getClientRects().length)
    const first = list[0],
      last = list.at(-1)
    if (e.shiftKey && (e.target === first || e.target === ref.current)) {
      e.preventDefault()
      last?.focus()
    } else if (!e.shiftKey && e.target === last) {
      e.preventDefault()
      first?.focus()
    }
  }
  return (
    <div
      className='ci-overlay'
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section
        className='ci-dialog'
        ref={ref}
        role='dialog'
        aria-modal='true'
        aria-label={current.title}
        tabIndex={-1}
        onKeyDown={keydown}
      >
        <div className='ci-line'>
          {layers.length > 1 && <Button onClick={back}>{t('Back')}</Button>}
          <b>{current.title}</b>
          <Button onClick={close}>{t('Close')}</Button>
        </div>
        {children}
      </section>
    </div>
  )
}

export function ImpactExplorer({
  tab,
  params,
  range,
  Button,
  load,
  onStatus,
  options,
  health,
  refreshKey,
}) {
  const { t } = useTranslation()
  const [base] = useState(() => {
    const p = new URLSearchParams(params)
    if (tab === 'operations') {
      p.delete('start_timestamp')
      if (range !== 'custom' && range !== 'yesterday') p.delete('end_timestamp')
    } else if (['1h', '6h', '24h', '7d'].includes(range)) {
      p.delete('start_timestamp')
      p.delete('end_timestamp')
      p.set('minutes', { '1h': 60, '6h': 360, '24h': 1440, '7d': 10080 }[range])
    }
    return p
  })
  const [dimension, setDimension] = useState(
    base.get('model_dimension') || 'requested'
  )
  const [minutes, setMinutes] = useState(15)
  const [layers, setLayers] = useState([])
  const speed = tab === 'speed'
  if (tab === 'models') {
    return (
      <ModelOverview
        {...{ base, Button, t, load, options, health, onStatus, refreshKey }}
      />
    )
  }
  const selected = paramsWith(base, { model_dimension: dimension })
  if (speed) {
    selected.set('stream', 'true')
    selected.delete('start_timestamp')
    selected.delete('end_timestamp')
    selected.set('minutes', minutes)
    selected.set('monitor', 1)
    selected.set('data_origin', 'live')
    selected.set('traffic_source', 'relay')
  }
  function open(p, path, m, c, axis, sort) {
    const parent = layers.at(-1)
    const model = m || parent?.model,
      channel = c || parent?.channel
    const performance =
      parent?.performance ??
      (speed || (tab === 'operations' && ['speed', 'ttft'].includes(sort)))
    let initial = axis
    if (p.has('fingerprint') || p.has('classification')) initial = 'errors'
    else if (model && channel) initial = performance ? 'series' : 'errors'
    else if (model) initial = 'channels'
    else if (channel) initial = 'models'
    const labels = [...new Set([...(parent?.labels || []), ...path])]
    const title = [
      ...labels,
      t(issues[p.get('issue_type')] || 'All'),
      p.get('fingerprint')?.slice(0, 16),
    ]
      .filter(Boolean)
      .join(' / ')
    setLayers([
      ...layers,
      {
        title,
        source: document.activeElement,
        labels,
        base: p,
        model,
        channel,
        initial,
        sort: initial === 'errors' ? 'count' : sort,
        performance,
        canSwitch: !model && !channel && initial !== 'errors',
      },
    ])
  }
  const shared = { tab, Button, t, load, open, onStatus }
  const initial =
    {
      errors: 'errors',
      failures: 'samples',
      operations: 'windows',
    }[tab] || 'groups'
  return (
    <div className='ci-root'>
      <div>
        <div className='ci-line'>
          {speed ? (
            <>
              <span>
                {t('Live relay')} · {t('Minutes')}
              </span>
              {[5, 15, 60, 1440].map((m) => (
                <Button
                  key={m}
                  aria-pressed={minutes === m}
                  onClick={() => setMinutes(m)}
                >
                  {m}
                </Button>
              ))}
            </>
          ) : (
            ['requested', 'upstream'].map((d) => (
              <Button
                key={d}
                aria-pressed={dimension === d}
                onClick={() => setDimension(d)}
              >
                {t(d === 'requested' ? 'Requested model' : 'Upstream model')}
              </Button>
            ))
          )}
        </div>
        <Report
          key={selected.toString()}
          {...shared}
          base={selected}
          kind='main'
          initial={initial}
          sort={{ speed: 'ttft', operations: 'rate' }[tab]}
          onStatus={onStatus}
        />
      </div>
      {layers.length > 0 && (
        <ImpactDialog
          layers={layers}
          t={t}
          Button={Button}
          close={() => setLayers([])}
          back={() => setLayers(layers.slice(0, -1))}
        >
          {layers.map((layer, i) => (
            <div
              className='ci-body'
              key={layer.base.toString()}
              hidden={i !== layers.length - 1}
            >
              <Report {...shared} {...layer} kind='detail' />
            </div>
          ))}
        </ImpactDialog>
      )}
    </div>
  )
}
