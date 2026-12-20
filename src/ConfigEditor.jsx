import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronRight,
  Download, Loader2, MapPin, RefreshCw, Trash2, UploadCloud, X,
} from 'lucide-react'
import {
  adjacentPort, buildStructuralSignature, clearanceSeconds, computeMaximalSafeSets,
  ensurePairConsistency, isIntercardinal, isSetSafe, normalizeConfig, pairedPartner,
  serializeConfig, syncLanes, syncPairedLaneCounts, validateDraft,
} from './configEditorUtils.js'

const STEP_TITLES = [
  'Octagon Layout',
  'Conflict Matrix',
  'Fallback Sequence',
  'Physical & Defaults',
]

function Banner({ kind = 'info', children }) {
  const styles = {
    error: { backgroundColor: 'var(--sig-red-bg)', color: 'var(--sig-red-fg)', borderColor: 'var(--sig-red-border)' },
    warn: { backgroundColor: 'var(--sig-yellow-bg)', color: 'var(--sig-yellow-fg)', borderColor: 'var(--sig-yellow-border)' },
    success: { backgroundColor: 'var(--sig-green-bg)', color: 'var(--sig-green-fg)', borderColor: 'var(--sig-green-border)' },
    info: { backgroundColor: 'var(--info-bg)', color: 'var(--info-fg)', borderColor: 'var(--info-border)' },
  }
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className="flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-sm"
      style={styles[kind] || styles.info}
    >
      {children}
    </div>
  )
}

function NumberField({ label, value, onChange, min, max, step = 1, suffix }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium" style={{ color: 'var(--fg)' }}>
        {label}
        {suffix ? <span style={{ color: 'var(--fg-muted)' }}> ({suffix})</span> : null}
      </span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        className="min-h-[44px] rounded-md border px-3 py-2 font-mono text-sm sm:min-h-[40px]"
        style={{
          borderColor: 'var(--control-border)',
          backgroundColor: 'var(--surface-card)',
          color: 'var(--fg-strong)',
        }}
      />
    </label>
  )
}

function TextField({ label, value, onChange }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium" style={{ color: 'var(--fg)' }}>{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-[44px] rounded-md border px-3 py-2 font-mono text-sm sm:min-h-[40px]"
        style={{
          borderColor: 'var(--control-border)',
          backgroundColor: 'var(--surface-card)',
          color: 'var(--fg-strong)',
        }}
      />
    </label>
  )
}

function Stepper({ steps, current, onSelect, warnings }) {
  return (
    <ol className="mb-6 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label="Configuration steps">
      {steps.map((title, i) => {
        const active = i === current
        return (
          <li key={title}>
            <button
              type="button"
              onClick={() => onSelect(i)}
              aria-current={active ? 'step' : undefined}
              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm font-semibold transition"
              style={
                active
                  ? {
                      borderColor: 'var(--accent)',
                      backgroundColor: 'var(--accent-soft)',
                      color: 'var(--accent-text)',
                    }
                  : {
                      borderColor: 'var(--border)',
                      backgroundColor: 'var(--surface-soft)',
                      color: 'var(--fg-muted)',
                    }
              }
            >
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                style={
                  active
                    ? { backgroundColor: 'var(--accent-btn)', color: '#ffffff' }
                    : { backgroundColor: 'var(--surface-card)', color: 'var(--fg-strong)', border: '1px solid var(--border)' }
                }
              >
                {i + 1}
              </span>
              <span className="flex-1 truncate">{title}</span>
              {warnings[i] ? (
                <span
                  aria-label="Warning"
                  className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase"
                  style={{ backgroundColor: 'var(--sig-yellow-bg)', color: 'var(--sig-yellow-fg)' }}
                >
                  Warn
                </span>
              ) : null}
            </button>
          </li>
        )
      })}
    </ol>
  )
}

/* ───────── Step 1: Octagon Layout ───────── */
function Octagon({ meta, onTogglePort }) {
  const V = {
    0: [130, 70], 1: [230, 70], 2: [290, 130], 3: [290, 230],
    4: [230, 290], 5: [130, 290], 6: [70, 230], 7: [70, 130],
  }
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const panels = [
    { p: 0, type: 'cardinal', a: V[0], b: V[1] },
    { p: 2, type: 'cardinal', a: V[2], b: V[3] },
    { p: 4, type: 'cardinal', a: V[4], b: V[5] },
    { p: 6, type: 'cardinal', a: V[6], b: V[7] },
    { p: 1, type: 'inter', a: V[1], b: V[2], ua: [290, 126], ub: [290, 36] },
    { p: 3, type: 'inter', a: V[3], b: V[4], ua: [234, 290], ub: [324, 290] },
    { p: 5, type: 'inter', a: V[5], b: V[6], ua: [70, 234], ub: [70, 324] },
    { p: 7, type: 'inter', a: V[7], b: V[0], ua: [126, 70], ub: [36, 70] },
  ]
  const labelPos = (panel, unfolded) => {
    if (panel.type === 'cardinal') {
      const m = mid(panel.a, panel.b)
      if (panel.p === 0) return [m[0], m[1] - 16]
      if (panel.p === 4) return [m[0], m[1] + 20]
      if (panel.p === 2) return [m[0] + 20, m[1] + 4]
      return [m[0] - 20, m[1] + 4]
    }
    if (unfolded) {
      const m = mid(panel.ua, panel.ub)
      if (panel.p === 1) return [m[0] + 20, m[1] + 4]
      if (panel.p === 3) return [m[0], m[1] + 20]
      if (panel.p === 5) return [m[0] - 20, m[1] + 4]
      return [m[0], m[1] - 16]
    }
    const m = mid(panel.a, panel.b)
    if (panel.p === 1) return [m[0] + 18, m[1] - 6]
    if (panel.p === 3) return [m[0] + 18, m[1] + 14]
    if (panel.p === 5) return [m[0] - 18, m[1] + 14]
    return [m[0] - 18, m[1] - 6]
  }

  return (
    <svg viewBox="0 0 360 360" className="mx-auto w-full max-w-[340px]" role="img" aria-label="Octagon stream layout selector">
      <polygon
        points={`${V[0][0]},${V[0][1]} ${V[1][0]},${V[1][1]} ${V[2][0]},${V[2][1]} ${V[3][0]},${V[3][1]} ${V[4][0]},${V[4][1]} ${V[5][0]},${V[5][1]} ${V[6][0]},${V[6][1]} ${V[7][0]},${V[7][1]}`}
        fill="none"
        style={{ stroke: 'var(--border-strong)' }}
        strokeWidth="1.25"
      />
      {panels.map((panel) => {
        const enabled = meta.ports[panel.p].enabled
        const unfolded = panel.type === 'inter' && !!meta.rotatedPorts?.[String(panel.p)]
        const stroke = enabled ? 'var(--accent)' : 'var(--road-dash)'
        const [lx, ly] = labelPos(panel, unfolded)
        const handleKey = (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onTogglePort(panel.p)
          }
        }
        const bar = (x1, y1, x2, y2, key) => (
          <line
            key={key}
            role="button"
            tabIndex={0}
            aria-pressed={enabled}
            aria-label={`Toggle stream S${panel.p} (${enabled ? 'enabled' : 'disabled'})`}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={stroke}
            strokeWidth={14}
            strokeLinecap="round"
            opacity={enabled ? 1 : 0.45}
            className="cursor-pointer focus:outline-none"
            onClick={() => onTogglePort(panel.p)}
            onKeyDown={handleKey}
          />
        )
        return (
          <g key={panel.p}>
            {panel.type === 'cardinal' && bar(panel.a[0], panel.a[1], panel.b[0], panel.b[1], 'bar')}
            {panel.type === 'inter' && !unfolded && bar(panel.a[0], panel.a[1], panel.b[0], panel.b[1], 'bar')}
            {panel.type === 'inter' && unfolded && (
              <>
                <line
                  x1={panel.a[0]}
                  y1={panel.a[1]}
                  x2={panel.b[0]}
                  y2={panel.b[1]}
                  style={{ stroke: 'var(--sig-red-lamp)' }}
                  strokeWidth={2.5}
                  strokeDasharray="6 4"
                  opacity={0.75}
                />
                {bar(panel.ua[0], panel.ua[1], panel.ub[0], panel.ub[1], 'ubar')}
              </>
            )}
            <text
              x={lx}
              y={ly}
              textAnchor="middle"
              className="pointer-events-none font-mono font-bold"
              style={{ fontSize: 11, fill: 'var(--fg-strong)' }}
            >
              S{panel.p}
            </text>
          </g>
        )
      })}
      <circle cx={180} cy={180} r="20" style={{ fill: 'var(--hub-fill)', stroke: 'var(--hub-stroke)' }} />
      <text x={180} y={183} textAnchor="middle" className="font-mono font-bold" style={{ fontSize: 9, fill: 'var(--fg-muted)' }}>
        NODE
      </text>
    </svg>
  )
}

function StepLayout({ draft, setDraft, onStructural }) {
  const meta = draft._ui_meta
  const enabledPorts = meta.ports.filter((p) => p.enabled)
  const n = enabledPorts.length
  const [msg, setMsg] = useState(null)

  const applyStructural = (mutate) => {
    const nextBase = mutate(structuredClone(draft))
    const before = buildStructuralSignature(draft._ui_meta, draft.streams, draft.lanes)
    const after = buildStructuralSignature(nextBase._ui_meta, nextBase.streams, nextBase.lanes)
    if (before !== after) onStructural(nextBase)
    else setDraft(nextBase)
  }

  const togglePort = (p) => {
    const enabled = meta.ports[p].enabled
    if (enabled && n <= 2) {
      setMsg('At least 2 streams must remain active.')
      return
    }
    setMsg(null)
    applyStructural((d) => {
      const m = d._ui_meta
      m.ports[p].enabled = !enabled
      d.streams = Array.from({ length: 8 }, (_, i) => {
        const e = m.ports[i]?.enabled
        const cur = d.streams?.[i]
        if (!e) return { lane_count: 0 }
        if (!cur || cur.lane_count < 1) return { lane_count: 1 }
        return cur
      })
      if (!m.ports[p].enabled) {
        m.rightTurn[p] = false
        m.pairedPort[p] = null
        if (m.rotatedPorts) m.rotatedPorts[String(p)] = false
      }
      ensurePairConsistency(m)
      d.lanes = syncLanes(m)
      d = syncPairedLaneCounts(d)
      return d
    })
  }

  const toggleRotatePort = (p) => {
    if (!isIntercardinal(p)) return
    if (!meta.ports[p]?.enabled) {
      setMsg('Enable this stream before unfolding it.')
      return
    }
    const nextPort = adjacentPort(p)
    const nextActive = meta.ports[nextPort]?.enabled
    const willUnfold = !meta.rotatedPorts?.[String(p)]
    if (willUnfold && !nextActive) {
      setMsg(`Unfolding requires the adjacent cardinal stream (S${nextPort}) to be enabled first.`)
      return
    }
    setMsg(null)
    applyStructural((d) => {
      const m = d._ui_meta
      const rp = { ...(m.rotatedPorts || {}) }
      rp[String(p)] = willUnfold
      m.rotatedPorts = rp
      m.rightTurn[p] = willUnfold
      m.pairedPort[p] = willUnfold ? nextPort : null
      ensurePairConsistency(m)
      d.lanes = syncLanes(m)
      d = syncPairedLaneCounts(d)
      return d
    })
  }

  const setLanesCount = (si, val) => {
    const v = Math.min(3, Math.max(1, val))
    setDraft((d) => {
      const nd = structuredClone(d)
      nd.streams[si].lane_count = v
      return syncPairedLaneCounts(nd)
    })
  }

  return (
    <div className="space-y-4">
      <p className="text-sm" style={{ color: 'var(--fg-muted)' }}>
        Active streams: <strong style={{ color: 'var(--fg-strong)' }}>{n} / 8</strong> (minimum 2). Click or press Enter on any octagon bar to toggle it. Intercardinal streams (S1, S3, S5, S7) can be unfolded onto their adjacent cardinal axis.
      </p>
      {msg && (
        <Banner kind="warn">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{msg}</span>
        </Banner>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-lg p-4" style={{ backgroundColor: 'var(--surface-soft)' }}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--fg-muted)' }}>
            Octagon Ports
          </p>
          <Octagon meta={meta} onTogglePort={togglePort} />
        </div>
        <div className="space-y-2">
          {enabledPorts.map(({ port }) => {
            const inter = isIntercardinal(port)
            const unfolded = inter && !!meta.rotatedPorts?.[String(port)]
            const partner = pairedPartner(meta, port)
            return (
              <div
                key={port}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3"
                style={{ backgroundColor: 'var(--surface-soft)' }}
              >
                <div>
                  <p className="font-mono text-sm font-bold" style={{ color: 'var(--fg-strong)' }}>Stream S{port}</p>
                  {partner != null && (
                    <p className="text-xs font-medium" style={{ color: 'var(--accent-text)' }}>
                      Paired with S{partner}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs" style={{ color: 'var(--fg-muted)' }}>Lanes</span>
                    <button
                      type="button"
                      aria-label={`Decrease lanes for S${port}`}
                      onClick={() => setLanesCount(port, (draft.streams[port]?.lane_count || 1) - 1)}
                      className="flex h-10 w-10 items-center justify-center rounded-md border font-bold sm:h-8 sm:w-8"
                      style={{ borderColor: 'var(--control-border)', backgroundColor: 'var(--surface-card)', color: 'var(--fg-strong)' }}
                    >
                      -
                    </button>
                    <span className="w-6 text-center font-mono text-sm font-semibold tabular-nums" style={{ color: 'var(--fg-strong)' }}>
                      {draft.streams[port]?.lane_count || 1}
                    </span>
                    <button
                      type="button"
                      aria-label={`Increase lanes for S${port}`}
                      onClick={() => setLanesCount(port, (draft.streams[port]?.lane_count || 1) + 1)}
                      className="flex h-10 w-10 items-center justify-center rounded-md border font-bold sm:h-8 sm:w-8"
                      style={{ borderColor: 'var(--control-border)', backgroundColor: 'var(--surface-card)', color: 'var(--fg-strong)' }}
                    >
                      +
                    </button>
                  </div>
                  {inter && (
                    <button
                      type="button"
                      onClick={() => toggleRotatePort(port)}
                      className="min-h-[40px] rounded-md border px-2.5 py-1 text-xs font-semibold sm:min-h-[32px]"
                      style={
                        unfolded
                          ? { borderColor: 'var(--sig-yellow-border)', backgroundColor: 'var(--sig-yellow-bg)', color: 'var(--sig-yellow-fg)' }
                          : { borderColor: 'var(--control-border)', backgroundColor: 'var(--surface-card)', color: 'var(--fg-strong)' }
                      }
                    >
                      {unfolded ? 'Fold back' : 'Unfold (+45°)'}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
          {n === 0 && (
            <p className="text-sm" style={{ color: 'var(--fg-muted)' }}>No active streams selected.</p>
          )}
        </div>
      </div>
    </div>
  )
}

/* ───────── Step 2: Conflict Matrix ───────── */
function StepConflictMatrix({ draft, setDraft, onEdited }) {
  const meta = draft._ui_meta
  const enabledPorts = meta.ports.filter((p) => p.enabled)
  const activeIds = enabledPorts.map((p) => p.port)
  const n = activeIds.length
  const [reviewState, setReviewState] = useState({ n, set: new Set() })
  const [hover, setHover] = useState(null)
  const reviewed = reviewState.n === n ? reviewState.set : new Set()

  const togglePair = (i, j) => {
    if (i === j || !activeIds.includes(i) || !activeIds.includes(j)) return
    setDraft((d) => {
      const nd = structuredClone(d)
      const v = nd.conflict_matrix[i]?.[j] ? 0 : 1
      nd.conflict_matrix[i][j] = v
      nd.conflict_matrix[j][i] = v
      return nd
    })
    onEdited?.()
    const key = [Math.min(i, j), Math.max(i, j)].join('-')
    setReviewState((s) => {
      const base = s.n === n ? s.set : new Set()
      return { n, set: new Set([...base, key]) }
    })
  }

  const pairs = []
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) pairs.push([i, j])
  const unreviewed = pairs.filter(([i, j]) => !reviewed.has(`${i}-${j}`))
  const maximal = useMemo(() => computeMaximalSafeSets(draft.conflict_matrix, activeIds), [draft.conflict_matrix, activeIds])
  const inAny = new Set(maximal.flat())
  const isolated = activeIds.filter((i) => n >= 2 && !inAny.has(i))

  const isHoverCell = (i, j) => hover && ((hover.i === i && hover.j === j) || (hover.i === j && hover.j === i))
  const headHl = (idx) => hover && (idx === hover.i || idx === hover.j)

  return (
    <div className="space-y-4">
      {unreviewed.length > 0 && (
        <Banner kind="warn">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{unreviewed.length} stream pairs not yet reviewed (non-blocking).</span>
        </Banner>
      )}
      {isolated.length > 0 && (
        <Banner kind="warn">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>Isolated streams missing from maximal safe sets: {isolated.map((i) => `S${i}`).join(', ')} (non-blocking).</span>
        </Banner>
      )}
      <p className="text-sm" style={{ color: 'var(--fg-muted)' }}>
        Symmetric 8x8 matrix. Click or press Enter on any active cell to toggle 0 (Safe) and 1 (Conflict) on both sides of the diagonal. Inactive streams stay locked to 1.
      </p>
      <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border)' }}>
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr className="h-12" style={{ backgroundColor: 'var(--table-head-bg)' }}>
              <th scope="col" className="sticky left-0 z-10 px-3 text-left font-mono text-xs font-semibold" style={{ backgroundColor: 'var(--table-head-bg)', color: 'var(--table-head-fg)' }}>
                m / n
              </th>
              {Array.from({ length: 8 }, (_, j) => {
                const active = activeIds.includes(j)
                return (
                  <th
                    key={j}
                    scope="col"
                    className="px-2 font-mono text-xs font-semibold"
                    style={{
                      backgroundColor: headHl(j) ? 'var(--accent-soft)' : 'var(--table-head-bg)',
                      color: active ? 'var(--table-head-fg)' : 'var(--fg-muted)',
                      opacity: active ? 1 : 0.6,
                    }}
                  >
                    S{j}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 8 }, (_, i) => {
              const rowActive = activeIds.includes(i)
              return (
                <tr key={i} className="border-t" style={{ borderColor: 'var(--border)' }}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 px-3 py-2 text-left font-mono text-xs font-semibold"
                    style={{
                      backgroundColor: headHl(i) ? 'var(--accent-soft)' : 'var(--surface-card)',
                      color: rowActive ? 'var(--fg-strong)' : 'var(--fg-muted)',
                    }}
                  >
                    S{i}
                  </th>
                  {Array.from({ length: 8 }, (_, j) => {
                    const inactive = !rowActive || !activeIds.includes(j)
                    const diag = i === j
                    const val = diag ? 0 : (inactive ? 1 : (draft.conflict_matrix[i]?.[j] ? 1 : 0))
                    const locked = inactive || diag
                    const hl = isHoverCell(i, j)
                    const cellStyle = inactive
                      ? { backgroundColor: 'var(--surface-soft)', color: 'var(--fg-muted)' }
                      : diag
                        ? { backgroundColor: 'var(--surface)', color: 'var(--fg-muted)' }
                        : val === 0
                          ? { backgroundColor: 'var(--sig-green-bg)', color: 'var(--sig-green-fg)' }
                          : { backgroundColor: 'var(--sig-red-bg)', color: 'var(--sig-red-fg)' }

                    return (
                      <td key={j} className="border-l p-1 text-center" style={{ borderColor: 'var(--border)' }}>
                        {locked ? (
                          <span
                            className="inline-flex h-9 w-9 items-center justify-center rounded font-mono text-xs font-semibold"
                            style={cellStyle}
                          >
                            {diag ? '-' : val}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onMouseEnter={() => setHover({ i, j })}
                            onMouseLeave={() => setHover(null)}
                            onClick={() => togglePair(i, j)}
                            aria-label={`Stream S${i} and S${j}: ${val === 0 ? 'safe' : 'conflict'}. Click to toggle.`}
                            className="inline-flex h-10 w-10 items-center justify-center rounded font-mono text-xs font-bold transition sm:h-9 sm:w-9"
                            style={{
                              ...cellStyle,
                              outline: hl ? '2px solid var(--accent)' : undefined,
                            }}
                          >
                            {val}
                          </button>
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs" style={{ color: 'var(--fg-muted)' }}>
        The saved matrix is always 8x8. Inactive stream rows and columns are padded with conflict (1) and diagonal entries stay 0.
      </p>
    </div>
  )
}

/* ───────── Step 3: Fallback Sequence ───────── */
function StepFallbackSequence({ draft, setDraft, onEdited }) {
  const meta = draft._ui_meta
  const enabledPorts = meta.ports.filter((p) => p.enabled)
  const activeIds = enabledPorts.map((p) => p.port)
  const maximal = useMemo(() => computeMaximalSafeSets(draft.conflict_matrix, activeIds), [draft.conflict_matrix, activeIds])
  const phases = draft.fallback_sequence || []

  const addPhase = (set) => {
    if (!isSetSafe(draft.conflict_matrix, set)) return
    onEdited?.()
    setDraft((d) => ({ ...d, fallback_sequence: [...d.fallback_sequence, { active_streams: [...set], duration_s: 30 }] }))
  }
  const updatePhase = (idx, patch) => {
    onEdited?.()
    setDraft((d) => {
      const nd = structuredClone(d)
      nd.fallback_sequence[idx] = { ...nd.fallback_sequence[idx], ...patch }
      return nd
    })
  }
  const removePhase = (idx) => {
    onEdited?.()
    setDraft((d) => ({ ...d, fallback_sequence: d.fallback_sequence.filter((_, i) => i !== idx) }))
  }
  const movePhase = (idx, dir) => {
    onEdited?.()
    setDraft((d) => {
      const arr = [...d.fallback_sequence]
      const j = idx + dir
      if (j < 0 || j >= arr.length) return d
      ;[arr[idx], arr[j]] = [arr[j], arr[idx]]
      return { ...d, fallback_sequence: arr }
    })
  }

  const covered = new Set(phases.flatMap((p) => p.active_streams || []))
  const missing = activeIds.filter((i) => !covered.has(i))

  return (
    <div className="space-y-4">
      <Banner kind="info">
        <span>
          Maximal safe green sets computed from Step 2 (Bron-Kerbosch): <strong>{maximal.length}</strong>.
        </span>
      </Banner>

      <div>
        <p className="mb-2 text-sm font-semibold" style={{ color: 'var(--fg-strong)' }}>
          Add phase from maximal safe sets
        </p>
        <div className="flex flex-wrap gap-2">
          {maximal.map((set, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => addPhase(set)}
              className="min-h-[40px] rounded-md border px-3 py-1.5 font-mono text-xs font-semibold transition sm:min-h-[34px]"
              style={{
                borderColor: 'var(--sig-green-border)',
                backgroundColor: 'var(--sig-green-bg)',
                color: 'var(--sig-green-fg)',
              }}
            >
              + [{set.map((s) => `S${s}`).join(', ')}]
            </button>
          ))}
          {maximal.length === 0 && (
            <span className="text-sm" style={{ color: 'var(--fg-muted)' }}>
              No safe sets available. Check active streams and conflict matrix.
            </span>
          )}
        </div>
      </div>

      {missing.length > 0 && (
        <Banner kind="warn">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>Streams not covered in any fallback phase: {missing.map((i) => `S${i}`).join(', ')} (non-blocking).</span>
        </Banner>
      )}

      <div className="space-y-2">
        <p className="text-sm font-semibold" style={{ color: 'var(--fg-strong)' }}>Fallback timeline</p>
        {phases.map((ph, idx) => {
          const safe = isSetSafe(draft.conflict_matrix, ph.active_streams || [])
          return (
            <div
              key={idx}
              className="flex flex-wrap items-center gap-3 rounded-lg px-4 py-3"
              style={
                safe
                  ? { backgroundColor: 'var(--surface-soft)' }
                  : { backgroundColor: 'var(--sig-red-bg)', border: '1px solid var(--sig-red-border)' }
              }
            >
              <span className="text-sm font-bold" style={{ color: 'var(--fg-strong)' }}>Phase {idx + 1}</span>
              <span className="font-mono text-xs font-semibold" style={{ color: 'var(--fg-muted)' }}>
                [{(ph.active_streams || []).map((s) => `S${s}`).join(', ')}]
              </span>
              <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--fg)' }}>
                <span>Duration</span>
                <input
                  type="number"
                  min={1}
                  value={ph.duration_s}
                  onChange={(e) => updatePhase(idx, { duration_s: Number(e.target.value) })}
                  className="min-h-[40px] w-20 rounded-md border px-2 py-1 font-mono text-sm sm:min-h-[34px]"
                  style={{
                    borderColor: 'var(--control-border)',
                    backgroundColor: 'var(--surface-card)',
                    color: 'var(--fg-strong)',
                  }}
                />
                <span>s</span>
              </label>
              {!safe && (
                <span className="text-xs font-semibold" style={{ color: 'var(--sig-red-fg)' }}>
                  Conflicting streams
                </span>
              )}
              <div className="ml-auto flex gap-1.5">
                <button
                  type="button"
                  onClick={() => movePhase(idx, -1)}
                  disabled={idx === 0}
                  aria-label={`Move phase ${idx + 1} up`}
                  className="flex h-10 w-10 items-center justify-center rounded-md border disabled:opacity-40 sm:h-8 sm:w-8"
                  style={{ borderColor: 'var(--control-border)', backgroundColor: 'var(--surface-card)', color: 'var(--fg-strong)' }}
                >
                  <ArrowUp size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => movePhase(idx, 1)}
                  disabled={idx === phases.length - 1}
                  aria-label={`Move phase ${idx + 1} down`}
                  className="flex h-10 w-10 items-center justify-center rounded-md border disabled:opacity-40 sm:h-8 sm:w-8"
                  style={{ borderColor: 'var(--control-border)', backgroundColor: 'var(--surface-card)', color: 'var(--fg-strong)' }}
                >
                  <ArrowDown size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => removePhase(idx)}
                  aria-label={`Delete phase ${idx + 1}`}
                  className="flex h-10 w-10 items-center justify-center rounded-md border sm:h-8 sm:w-8"
                  style={{ borderColor: 'var(--sig-red-border)', backgroundColor: 'var(--sig-red-bg)', color: 'var(--sig-red-fg)' }}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          )
        })}
        {phases.length === 0 && (
          <p className="rounded-lg px-4 py-4 text-sm" style={{ backgroundColor: 'var(--surface-soft)', color: 'var(--fg-muted)' }}>
            No fallback phases added yet. Select a safe set above to create the first phase.
          </p>
        )}
      </div>
    </div>
  )
}

/* ───────── Step 4: Physical & Defaults + Map Picker ───────── */
function MapDistanceModal({ open, onClose, onApply }) {
  const mapRef = useRef(null)
  const leafletRef = useRef(null)
  const [pts, setPts] = useState([])
  const [ready, setReady] = useState(false)
  const [dist, setDist] = useState(null)

  const handleClose = () => {
    setPts([])
    setDist(null)
    setReady(false)
    onClose()
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') handleClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    if (!open) return
    let cancelled = false
    ;(async () => {
      const Lmod = await import('leaflet')
      await import('leaflet/dist/leaflet.css')
      const L = Lmod.default || Lmod
      if (cancelled) return
      leafletRef.current = L
      setReady(true)
    })()
    return () => { cancelled = true }
  }, [open])

  useEffect(() => {
    if (!open || !ready || !leafletRef.current) return
    const L = leafletRef.current
    const el = document.getElementById('cfg-map')
    if (!el) return
    const map = L.map(el).setView([-6.2, 106.816], 13)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap' }).addTo(map)
    mapRef.current = { map, L, markers: [], line: null }
    map.on('click', (e) => {
      setPts((p) => (p.length >= 2 ? [e.latlng] : [...p, e.latlng]))
    })
    const t = setTimeout(() => map.invalidateSize(), 50)
    return () => {
      clearTimeout(t)
      map.remove()
      mapRef.current = null
    }
  }, [open, ready])

  useEffect(() => {
    const ctx = mapRef.current
    if (!ctx) return
    const { map, L } = ctx
    ctx.markers.forEach((m) => m.remove())
    ctx.markers = []
    if (ctx.line) {
      ctx.line.remove()
      ctx.line = null
    }
    pts.forEach((p) => ctx.markers.push(L.marker(p).addTo(map)))
    if (pts.length === 2) {
      ctx.line = L.polyline(pts, { color: '#fe6e00' }).addTo(map)
      map.fitBounds(L.latLngBounds(pts), { padding: [30, 30] })
      setDist(map.distance(pts[0], pts[1]))
    } else {
      setDist(null)
    }
  }, [pts])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="map-modal-title"
    >
      <div
        className="w-full max-w-3xl rounded-xl border p-5"
        style={{
          backgroundColor: 'var(--surface-card)',
          borderColor: 'var(--border)',
          boxShadow: 'var(--shadow-dialog)',
        }}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 id="map-modal-title" className="text-lg font-bold" style={{ color: 'var(--fg-strong)' }}>
            Measure geodesic distance
          </h3>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close map modal"
            className="flex h-10 w-10 items-center justify-center rounded-md border sm:h-9 sm:w-9"
            style={{ borderColor: 'var(--control-border)', color: 'var(--fg-strong)' }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p className="mb-3 text-sm" style={{ color: 'var(--fg-muted)' }}>
          Click two points on the map to calculate the distance in meters.
        </p>
        <div
          id="cfg-map"
          className="h-[340px] w-full overflow-hidden rounded-lg border"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface-soft)' }}
        >
          {!ready && (
            <div className="flex h-full items-center justify-center text-sm" style={{ color: 'var(--fg-muted)' }}>
              <Loader2 className="mr-2 animate-spin" size={18} aria-hidden="true" />
              Loading map...
            </div>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm" style={{ color: 'var(--fg)' }}>
            Distance:{' '}
            <strong className="font-mono" style={{ color: 'var(--accent-text)' }}>
              {dist != null ? `${dist.toFixed(2)} m` : 'Select 2 points'}
            </strong>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPts([])}
              className="min-h-[40px] rounded-md border px-3 py-1.5 text-sm font-semibold sm:min-h-[36px]"
              style={{ borderColor: 'var(--control-border)', color: 'var(--fg-strong)' }}
            >
              Reset points
            </button>
            <button
              type="button"
              onClick={() => {
                if (dist != null) onApply(Number(dist.toFixed(2)))
                handleClose()
              }}
              disabled={dist == null}
              className="btn-primary min-h-[40px] px-4 py-1.5 text-sm font-semibold disabled:opacity-45 sm:min-h-[36px]"
            >
              Apply distance
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function StepPhysicalDefaults({ draft, setDraft }) {
  const [openMap, setOpenMap] = useState(false)
  const [openDef, setOpenDef] = useState(false)
  const set = (k) => (v) => setDraft((d) => ({ ...d, [k]: v }))
  const clr = clearanceSeconds(draft.conflict_zone_meter, draft.vehicle_speed_kmh)

  return (
    <div className="space-y-4">
      <div className="rounded-lg p-5" style={{ backgroundColor: 'var(--surface-soft)' }}>
        <h3 className="mb-3 text-sm font-bold" style={{ color: 'var(--fg-strong)' }}>Physical Parameters</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 text-sm">
            <label htmlFor="conflict-zone-meter" className="font-medium" style={{ color: 'var(--fg)' }}>
              conflict_zone_meter <span style={{ color: 'var(--fg-muted)' }}>(m)</span>
            </label>
            <div className="flex gap-2">
              <input
                id="conflict-zone-meter"
                type="number"
                value={draft.conflict_zone_meter}
                min={0.1}
                step={0.1}
                onChange={(e) => set('conflict_zone_meter')(Number(e.target.value))}
                className="min-h-[44px] flex-1 rounded-md border px-3 py-2 font-mono text-sm sm:min-h-[40px]"
                style={{
                  borderColor: 'var(--control-border)',
                  backgroundColor: 'var(--surface-card)',
                  color: 'var(--fg-strong)',
                }}
              />
              <button
                type="button"
                onClick={() => setOpenMap(true)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-semibold sm:min-h-[40px]"
                style={{
                  borderColor: 'var(--control-border)',
                  backgroundColor: 'var(--surface-card)',
                  color: 'var(--fg-strong)',
                }}
              >
                <MapPin size={15} aria-hidden="true" />
                Pick on map
              </button>
            </div>
          </div>
          <NumberField
            label="vehicle_speed_kmh"
            suffix="km/h"
            value={draft.vehicle_speed_kmh}
            min={0.1}
            step={0.1}
            onChange={set('vehicle_speed_kmh')}
          />
        </div>
        <div
          className="mt-4 rounded-md border px-3.5 py-2.5 text-sm"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--surface-card)',
            color: 'var(--fg)',
          }}
        >
          Preview clearance time:{' '}
          <strong className="font-mono" style={{ color: 'var(--accent-text)' }}>
            {clr != null ? `${clr.toFixed(2)} s` : 'n/a'}
          </strong>
          <span style={{ color: 'var(--fg-muted)' }}> (distance / speed)</span>
        </div>
      </div>

      <div className="rounded-lg" style={{ backgroundColor: 'var(--surface-soft)' }}>
        <button
          type="button"
          onClick={() => setOpenDef((o) => !o)}
          aria-expanded={openDef}
          className="flex min-h-[48px] w-full items-center justify-between px-5 py-3 text-left text-sm font-bold"
          style={{ color: 'var(--fg-strong)' }}
        >
          <span>Default Controller Parameters</span>
          {openDef ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
        </button>
        {openDef && (
          <div className="grid grid-cols-1 gap-4 border-t p-5 sm:grid-cols-2 lg:grid-cols-3" style={{ borderColor: 'var(--border)' }}>
            <NumberField label="min_green" value={draft.min_green} min={1} onChange={set('min_green')} />
            <NumberField label="max_extra_green" value={draft.max_extra_green} min={0} onChange={set('max_extra_green')} />
            <NumberField label="y_sec" value={draft.y_sec} min={0} step={0.1} onChange={set('y_sec')} />
            <NumberField label="saturation_headway_sec" value={draft.saturation_headway_sec} min={0.1} step={0.1} onChange={set('saturation_headway_sec')} />
            <NumberField label="re_evaluate_interval_sec" value={draft.re_evaluate_interval_sec} min={0.1} step={0.1} onChange={set('re_evaluate_interval_sec')} />
            <NumberField label="yolo_poll_interval_sec" value={draft.yolo_poll_interval_sec} min={0.1} step={0.1} onChange={set('yolo_poll_interval_sec')} />
            <TextField label="serial_port" value={draft.serial_port} onChange={set('serial_port')} />
            <NumberField label="baud_rate" value={draft.baud_rate} min={1} onChange={set('baud_rate')} />
          </div>
        )}
      </div>

      <MapDistanceModal
        open={openMap}
        onClose={() => setOpenMap(false)}
        onApply={(m) => setDraft((d) => ({ ...d, conflict_zone_meter: m }))}
      />
    </div>
  )
}

/* ───────── Main ConfigEditor ───────── */
export default function ConfigEditor({
  remoteConfig,
  wsConnected,
  onReloadConfig,
  onSaveConfig,
  onDirtyChange,
}) {
  const [step, setStep] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveMsg, setSaveMsg] = useState(null)
  const [saveErr, setSaveErr] = useState(null)
  const [draft, setDraft] = useState(() => normalizeConfig(remoteConfig || {}).draft)
  const [original, setOriginal] = useState(() => normalizeConfig(remoteConfig || {}).original)
  const [dirty, setDirty] = useState(false)
  const [downstreamDirty, setDownstreamDirty] = useState(false)
  const [confirmReset, setConfirmReset] = useState(null)
  const [lastSyncAt, setLastSyncAt] = useState(null)
  const downloadHandleRef = useRef(null)

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  useEffect(() => {
    if (!confirmReset) return
    const onKey = (e) => {
      if (e.key === 'Escape') setConfirmReset(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmReset])

  useEffect(() => {
    if (!remoteConfig || dirty) return
    const { draft: d, original: o } = normalizeConfig(remoteConfig)
    setDraft(d)
    setOriginal(o)
    setDownstreamDirty(false)
  }, [remoteConfig, dirty])

  const load = () => {
    setSaveMsg(null)
    setSaveErr(null)
    setDirty(false)
    setDownstreamDirty(false)
    if (wsConnected && onReloadConfig) {
      onReloadConfig()
    } else if (remoteConfig) {
      const { draft: d, original: o } = normalizeConfig(remoteConfig)
      setDraft(d)
      setOriginal(o)
    } else {
      const { draft: d, original: o } = normalizeConfig({})
      setDraft(d)
      setOriginal(o)
    }
  }

  const markDirty = (updater) => {
    setDraft((d) => (typeof updater === 'function' ? updater(d) : updater))
    setDirty(true)
    setSaveMsg(null)
  }
  const markDownstreamEdited = () => { setDownstreamDirty(true) }

  const onStructural = (nextDraft) => {
    if (downstreamDirty) {
      setConfirmReset(nextDraft)
    } else {
      setDraft(nextDraft)
      setDirty(true)
      setSaveMsg(null)
    }
  }

  const confirmApplyReset = () => {
    if (confirmReset) {
      setDraft(confirmReset)
      setDirty(true)
      setDownstreamDirty(false)
      setSaveMsg(null)
    }
    setConfirmReset(null)
  }

  const errors = useMemo(() => (draft ? validateDraft(draft) : []), [draft])
  const canSave = !!draft && errors.length === 0 && !saving && wsConnected

  const doSave = async () => {
    if (!draft || !onSaveConfig) return
    setSaving(true)
    setSaveErr(null)
    setSaveMsg(null)
    try {
      const body = serializeConfig(draft, original)
      await onSaveConfig(body)
      const nowStr = new Date().toLocaleTimeString('en-GB')
      setOriginal(body)
      setDirty(false)
      setLastSyncAt(nowStr)
      setSaveMsg(`Saved to data/config.json on Raspi and pushed to ESP32-S3 (${nowStr}).`)
    } catch (e) {
      setSaveErr(e.message || 'Failed to save configuration to Raspi')
    } finally {
      setSaving(false)
    }
  }

  const doDownload = async () => {
    if (!draft) return
    const body = serializeConfig(draft, original)
    const json = JSON.stringify(body, null, 2)
    const blob = new Blob([json], { type: 'application/json' })
    if ('showSaveFilePicker' in window) {
      try {
        if (!downloadHandleRef.current) {
          downloadHandleRef.current = await window.showSaveFilePicker({
            suggestedName: 'config.json',
            types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
          })
        }
        const writable = await downloadHandleRef.current.createWritable()
        await writable.write(blob)
        await writable.close()
        return
      } catch (e) {
        if (e?.name === 'AbortError') return
        downloadHandleRef.current = null
      }
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'config.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const stepWarnings = useMemo(() => {
    const w = [false, false, false, false]
    if (!draft) return w
    const meta = draft._ui_meta
    const enabledPorts = meta.ports.filter((p) => p.enabled)
    const activeIds = enabledPorts.map((p) => p.port)
    const n = activeIds.length
    const maximal = computeMaximalSafeSets(draft.conflict_matrix, activeIds)
    const inAny = new Set(maximal.flat())
    if (n >= 2 && activeIds.some((i) => !inAny.has(i))) w[1] = true
    const covered = new Set((draft.fallback_sequence || []).flatMap((p) => p.active_streams || []))
    if (activeIds.some((i) => !covered.has(i)) && n >= 2) w[2] = true
    return w
  }, [draft])

  return (
    <div className="space-y-4">
      <section className="card-surface p-5 md:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight" style={{ color: 'var(--fg-strong)' }}>
              Signal Configuration Wizard
            </h2>
            <p className="text-xs" style={{ color: 'var(--fg-muted)' }}>
              Last synced: <span className="font-mono">{lastSyncAt ?? 'Not synced yet'}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={load}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-semibold sm:min-h-[38px]"
              style={{
                borderColor: 'var(--control-border)',
                backgroundColor: 'var(--surface-card)',
                color: 'var(--fg-strong)',
              }}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Reload
            </button>
            <button
              type="button"
              onClick={doDownload}
              disabled={!draft}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:opacity-45 sm:min-h-[38px]"
              style={{
                borderColor: 'var(--control-border)',
                backgroundColor: 'var(--surface-card)',
                color: 'var(--fg-strong)',
              }}
            >
              <Download size={15} aria-hidden="true" />
              Download config.json
            </button>
            <button
              type="button"
              onClick={doSave}
              disabled={!canSave}
              className="btn-primary inline-flex min-h-[44px] items-center gap-2 px-4 py-1.5 text-sm font-semibold disabled:opacity-45 sm:min-h-[38px]"
            >
              {saving ? <Loader2 size={15} aria-hidden="true" className="animate-spin" /> : <UploadCloud size={15} aria-hidden="true" />}
              Sync to Raspi
            </button>
          </div>
        </div>

        <div className="mb-5 space-y-2">
          {!wsConnected && (
            <Banner kind="info">
              <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>Raspi WebSocket is disconnected. Editing local draft; you can still download config.json.</span>
            </Banner>
          )}
          {saveMsg && (
            <Banner kind="success">
              <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{saveMsg}</span>
            </Banner>
          )}
          {saveErr && (
            <Banner kind="error">
              <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>Save failed: {saveErr}</span>
            </Banner>
          )}
          {errors.length > 0 && draft && (
            <Banner kind="error">
              <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">Validation errors:</p>
                <ul className="list-inside list-disc">
                  {errors.map((e, i) => <li key={i}>{e}</li>)}
                </ul>
              </div>
            </Banner>
          )}
        </div>

        {draft && (
          <div>
            <Stepper steps={STEP_TITLES} current={step} onSelect={setStep} warnings={stepWarnings} />
            {step === 0 && <StepLayout draft={draft} setDraft={markDirty} onStructural={onStructural} />}
            {step === 1 && <StepConflictMatrix draft={draft} setDraft={markDirty} onEdited={markDownstreamEdited} />}
            {step === 2 && <StepFallbackSequence draft={draft} setDraft={markDirty} onEdited={markDownstreamEdited} />}
            {step === 3 && <StepPhysicalDefaults draft={draft} setDraft={markDirty} />}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                disabled={step === 0}
                className="min-h-[44px] rounded-md border px-4 py-2 text-sm font-semibold disabled:opacity-40 sm:min-h-[38px]"
                style={{ borderColor: 'var(--control-border)', color: 'var(--fg-strong)' }}
              >
                Previous step
              </button>
              <span className="text-sm" style={{ color: 'var(--fg-muted)' }}>
                Step {step + 1} of 4{dirty ? ' (unsaved changes)' : ''}
              </span>
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(3, s + 1))}
                disabled={step === 3}
                className="btn-primary min-h-[44px] px-4 py-2 text-sm font-semibold disabled:opacity-40 sm:min-h-[38px]"
              >
                Next step
              </button>
            </div>
          </div>
        )}
      </section>

      {confirmReset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-dialog-title"
        >
          <div
            className="w-full max-w-md rounded-xl border p-5"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--border)',
              boxShadow: 'var(--shadow-dialog)',
            }}
          >
            <h3 id="reset-dialog-title" className="text-lg font-bold" style={{ color: 'var(--fg-strong)' }}>
              Change stream structure?
            </h3>
            <p className="mt-2 text-sm" style={{ color: 'var(--fg-muted)' }}>
              Changing the stream layout will reset <strong>Step 2 (Conflict Matrix)</strong> and <strong>Step 3 (Fallback Sequence)</strong>. Continue?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmReset(null)}
                className="min-h-[40px] rounded-md border px-3.5 py-2 text-sm font-semibold sm:min-h-[36px]"
                style={{ borderColor: 'var(--control-border)', color: 'var(--fg-strong)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmApplyReset}
                className="btn-primary min-h-[40px] px-4 py-2 text-sm font-semibold sm:min-h-[36px]"
              >
                Reset and apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
