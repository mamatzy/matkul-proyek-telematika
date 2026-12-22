import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronRight,
  Download, FolderOpen, Loader2, MapPin, RefreshCw, Trash2, UploadCloud, X,
} from 'lucide-react'
import {
  adjacentPort, buildStructuralSignature, clearanceSeconds, computeMaximalSafeSets,
  ensurePairConsistency, isIntercardinal, isSetSafe, normalizeConfig, pairedPartner,
  resetDependents, serializeConfig, syncLanes, syncPairedLaneCounts, validateDraft,
} from './configEditorUtils.js'
import { listTemplates, loadTemplate, saveConfigToTemplates } from './configTemplates.js'
import { COPY } from './i18n.js'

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
      className="flex items-start gap-2 rounded-lg border px-4 py-2.5 text-sm"
      style={styles[kind] || styles.info}
    >
      {children}
    </div>
  )
}

function NumberField({ label, value, onChange, min, max, step = 1, suffix }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-semibold" style={{ color: 'var(--fg)' }}>
        {label}
        {suffix ? <span className="font-normal" style={{ color: 'var(--fg-secondary)' }}> ({suffix})</span> : null}
      </span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        className="sall-input min-h-[44px] px-3 py-2 font-mono text-sm sm:min-h-[40px]"
      />
    </label>
  )
}

function TextField({ label, value, onChange }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-semibold" style={{ color: 'var(--fg)' }}>{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="sall-input min-h-[44px] px-3 py-2 font-mono text-sm sm:min-h-[40px]"
      />
    </label>
  )
}

function StepTabs({ steps, current, onSelect, warnings, required = [], t }) {
  return (
    <div
      role="tablist"
      aria-label={t.stepsAria}
      className="mb-6 flex gap-1 overflow-x-auto border-b"
      style={{ borderColor: 'var(--border)' }}
    >
      {steps.map((title, i) => {
        const active = i === current
        const hasReq = !!required[i]
        return (
          <button
            key={title}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(i)}
            className="-mb-px flex min-h-[44px] shrink-0 items-center gap-2 border-b-2 px-4 text-sm font-semibold transition"
            style={
              active
                ? { borderColor: 'var(--primary)', color: 'var(--primary-text)' }
                : { borderColor: 'transparent', color: 'var(--fg-secondary)' }
            }
          >
            <span className="font-mono text-xs">{i + 1}.</span>
            <span>{title}</span>
            {hasReq ? (
              <span
                aria-label={t.reqTag}
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                style={{ backgroundColor: 'var(--sig-red-bg)', color: 'var(--sig-red-fg)' }}
              >
                {t.reqTag}
              </span>
            ) : warnings[i] ? (
              <span
                aria-label={t.warnTag}
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                style={{ backgroundColor: 'var(--sig-yellow-bg)', color: 'var(--sig-yellow-fg)' }}
              >
                {t.warnTag}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

/* ───────── Step 1: Octagon Layout ───────── */
function Octagon({ meta, onTogglePort, t }) {
  const V = {
    0: [130, 70], 1: [230, 70], 2: [290, 130], 3: [290, 230],
    4: [230, 290], 5: [130, 290], 6: [70, 230], 7: [70, 130],
  }
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const panels = [
    { p: 0, type: 'cardinal', a: V[0], b: V[1] },
    { p: 2, type: 'cardinal', a: V[6], b: V[7] },
    { p: 4, type: 'cardinal', a: V[4], b: V[5] },
    { p: 6, type: 'cardinal', a: V[2], b: V[3] },
    { p: 1, type: 'inter', a: V[7], b: V[0], ua: [126, 70], ub: [36, 70] },
    { p: 3, type: 'inter', a: V[5], b: V[6], ua: [70, 234], ub: [70, 324] },
    { p: 5, type: 'inter', a: V[3], b: V[4], ua: [234, 290], ub: [324, 290] },
    { p: 7, type: 'inter', a: V[1], b: V[2], ua: [290, 126], ub: [290, 36] },
  ]
  const labelPos = (panel, unfolded) => {
    if (panel.type === 'cardinal') {
      const m = mid(panel.a, panel.b)
      if (panel.p === 0) return [m[0], m[1] - 16]
      if (panel.p === 4) return [m[0], m[1] + 20]
      if (panel.p === 6) return [m[0] + 20, m[1] + 4]
      return [m[0] - 20, m[1] + 4]
    }
    if (unfolded) {
      const m = mid(panel.ua, panel.ub)
      if (panel.p === 7) return [m[0] + 20, m[1] + 4]
      if (panel.p === 5) return [m[0], m[1] + 20]
      if (panel.p === 3) return [m[0] - 20, m[1] + 4]
      return [m[0], m[1] - 16]
    }
    const m = mid(panel.a, panel.b)
    if (panel.p === 7) return [m[0] + 18, m[1] - 6]
    if (panel.p === 5) return [m[0] + 18, m[1] + 14]
    if (panel.p === 3) return [m[0] - 18, m[1] + 14]
    return [m[0] - 18, m[1] - 6]
  }

  return (
    <svg viewBox="0 0 360 360" className="mx-auto w-full max-w-[340px]" role="img" aria-label={t.octagonAria}>
      <polygon
        points={`${V[0][0]},${V[0][1]} ${V[1][0]},${V[1][1]} ${V[2][0]},${V[2][1]} ${V[3][0]},${V[3][1]} ${V[4][0]},${V[4][1]} ${V[5][0]},${V[5][1]} ${V[6][0]},${V[6][1]} ${V[7][0]},${V[7][1]}`}
        fill="none"
        style={{ stroke: 'var(--border)' }}
        strokeWidth="1.25"
      />
      {panels.map((panel) => {
        const enabled = meta.ports[panel.p].enabled
        const unfolded = panel.type === 'inter' && !!meta.rotatedPorts?.[String(panel.p)]
        const stroke = enabled ? 'var(--primary)' : 'var(--road-dash)'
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
            aria-label={t.toggleStreamAria(panel.p, enabled)}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={stroke}
            strokeWidth={14}
            strokeLinecap="round"
            opacity={enabled ? 1 : 0.4}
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
                  style={{ stroke: 'var(--sig-red)' }}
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
              className="pointer-events-none font-mono font-semibold"
              style={{ fontSize: 11, fill: 'var(--fg)' }}
            >
              S{panel.p}
            </text>
          </g>
        )
      })}
      <circle cx={180} cy={180} r="20" style={{ fill: 'var(--hub-fill)', stroke: 'var(--hub-stroke)' }} />
      <text x={180} y={183} textAnchor="middle" className="font-mono font-semibold" style={{ fontSize: 9, fill: 'var(--fg-secondary)' }}>
        NODE
      </text>
    </svg>
  )
}

function StepLayout({ draft, setDraft, onStructural, t }) {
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
      setMsg(t.minTwoError)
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
      setMsg(t.enableFirstError)
      return
    }
    const nextPort = adjacentPort(p)
    const nextActive = meta.ports[nextPort]?.enabled
    const willUnfold = !meta.rotatedPorts?.[String(p)]
    if (willUnfold && !nextActive) {
      setMsg(t.unfoldNeedPartner(nextPort))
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
      <p className="text-sm" style={{ color: 'var(--fg-secondary)' }}>
        {t.layoutSummary(n)}
      </p>
      {msg && (
        <Banner kind="warn">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{msg}</span>
        </Banner>
      )}
      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-2">
        <div className="rounded-xl p-4" style={{ backgroundColor: 'var(--bg)' }}>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-secondary)' }}>
            {t.octagonPorts}
          </p>
          <Octagon meta={meta} onTogglePort={togglePort} t={t} />
        </div>
        <div className="space-y-2">
          {enabledPorts.map(({ port }) => {
            const inter = isIntercardinal(port)
            const unfolded = inter && !!meta.rotatedPorts?.[String(port)]
            const partner = pairedPartner(meta, port)
            return (
              <div
                key={port}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3"
                style={{ backgroundColor: 'var(--surface-raised)' }}
              >
                <div>
                  <p className="font-mono text-sm font-semibold" style={{ color: 'var(--fg)' }}>{t.streamTitle(port)}</p>
                  {partner != null && (
                    <p className="text-xs font-semibold" style={{ color: 'var(--primary-text)' }}>
                      {t.pairedWith(partner)}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs" style={{ color: 'var(--fg-secondary)' }}>{t.lanes}</span>
                    <button
                      type="button"
                      aria-label={t.decLanes(port)}
                      onClick={() => setLanesCount(port, (draft.streams[port]?.lane_count || 1) - 1)}
                      className="sall-btn-secondary flex h-10 w-10 items-center justify-center sm:h-8 sm:w-8"
                    >
                      -
                    </button>
                    <span className="w-6 text-center font-mono text-sm font-semibold tabular-nums" style={{ color: 'var(--fg)' }}>
                      {draft.streams[port]?.lane_count || 1}
                    </span>
                    <button
                      type="button"
                      aria-label={t.incLanes(port)}
                      onClick={() => setLanesCount(port, (draft.streams[port]?.lane_count || 1) + 1)}
                      className="sall-btn-secondary flex h-10 w-10 items-center justify-center sm:h-8 sm:w-8"
                    >
                      +
                    </button>
                  </div>
                  {inter && (
                    <button
                      type="button"
                      onClick={() => toggleRotatePort(port)}
                      className="sall-btn-secondary min-h-[40px] px-3 text-xs sm:min-h-[32px]"
                      style={
                        unfolded
                          ? { borderColor: 'var(--sig-yellow-border)', backgroundColor: 'var(--sig-yellow-bg)', color: 'var(--sig-yellow-fg)' }
                          : undefined
                      }
                    >
                      {unfolded ? t.foldBack : t.unfold}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
          {n === 0 && <p className="text-sm" style={{ color: 'var(--fg-secondary)' }}>{t.noActiveStreams}</p>}
        </div>
      </div>
    </div>
  )
}

/* ───────── Step 2: Conflict Matrix ───────── */
function StepConflictMatrix({ draft, setDraft, onEdited, t }) {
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
          <span>{t.unreviewedWarn(unreviewed.length)}</span>
        </Banner>
      )}
      {isolated.length > 0 && (
        <Banner kind="warn">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{t.isolatedWarn(isolated.map((i) => `S${i}`).join(', '))}</span>
        </Banner>
      )}
      <p className="text-sm" style={{ color: 'var(--fg-secondary)' }}>
        {t.matrixDesc}
      </p>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr className="border-b" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface-raised)' }}>
              <th scope="col" className="sticky left-0 z-10 px-3 py-3 text-left font-mono text-xs font-semibold" style={{ backgroundColor: 'var(--surface-raised)', color: 'var(--fg-secondary)' }}>
                m / n
              </th>
              {Array.from({ length: 8 }, (_, j) => {
                const active = activeIds.includes(j)
                return (
                  <th
                    key={j}
                    scope="col"
                    className="px-2 py-3 font-mono text-xs font-semibold"
                    style={{
                      backgroundColor: headHl(j) ? 'var(--primary-soft)' : 'var(--surface-raised)',
                      color: active ? 'var(--fg)' : 'var(--fg-secondary)',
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
                      backgroundColor: headHl(i) ? 'var(--primary-soft)' : 'var(--surface)',
                      color: rowActive ? 'var(--fg)' : 'var(--fg-secondary)',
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
                      ? { backgroundColor: 'var(--bg)', color: 'var(--fg-secondary)' }
                      : diag
                        ? { backgroundColor: 'var(--surface-raised)', color: 'var(--fg-secondary)' }
                        : val === 0
                          ? { backgroundColor: 'var(--sig-green-bg)', color: 'var(--sig-green-fg)' }
                          : { backgroundColor: 'var(--sig-red-bg)', color: 'var(--sig-red-fg)' }

                    return (
                      <td key={j} className="p-1 text-center">
                        {locked ? (
                          <span className="inline-flex h-9 w-9 items-center justify-center rounded font-mono text-xs font-semibold" style={cellStyle}>
                            {diag ? '-' : val}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onMouseEnter={() => setHover({ i, j })}
                            onMouseLeave={() => setHover(null)}
                            onClick={() => togglePair(i, j)}
                            aria-label={t.matrixAria(i, j, val === 0)}
                            className="inline-flex h-10 w-10 items-center justify-center rounded font-mono text-xs font-semibold transition sm:h-9 sm:w-9"
                            style={{ ...cellStyle, outline: hl ? '2px solid var(--primary)' : undefined }}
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
      <p className="text-xs" style={{ color: 'var(--fg-secondary)' }}>
        {t.matrixFootnote}
      </p>
    </div>
  )
}

/* ───────── Step 3: Fallback Sequence ───────── */
function StepFallbackSequence({ draft, setDraft, onEdited, t }) {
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
        <span>{t.safeSetsInfo(maximal.length)}</span>
      </Banner>

      <div>
        <p className="mb-2 text-sm font-semibold" style={{ color: 'var(--fg)' }}>{t.addPhaseLabel}</p>
        <div className="flex flex-wrap gap-2">
          {maximal.map((set, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => addPhase(set)}
              className="min-h-[40px] rounded-full border px-3.5 py-1.5 font-mono text-xs font-semibold transition sm:min-h-[34px]"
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
            <span className="text-sm" style={{ color: 'var(--fg-secondary)' }}>{t.noSafeSets}</span>
          )}
        </div>
      </div>

      {phases.length > 0 && missing.length > 0 && (
        <Banner kind="error">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{t.missingStreamsWarn(missing.map((i) => `S${i}`).join(', '))}</span>
        </Banner>
      )}

      <div className="space-y-2">
        <div>
          <p className="text-sm font-semibold" style={{ color: 'var(--fg)' }}>{t.fallbackTitle}</p>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--fg-secondary)' }}>
            {t.fallbackDesc}
          </p>
        </div>
        {phases.map((ph, idx) => {
          const safe = isSetSafe(draft.conflict_matrix, ph.active_streams || [])
          return (
            <div
              key={idx}
              className="flex flex-wrap items-center gap-3 rounded-xl px-4 py-3"
              style={
                safe
                  ? { backgroundColor: 'var(--surface-raised)' }
                  : { backgroundColor: 'var(--sig-red-bg)', borderLeft: '3px solid var(--sig-red)' }
              }
            >
              <span className="text-sm font-semibold" style={{ color: 'var(--fg)' }}>{t.phaseLabel(idx + 1)}</span>
              <span className="font-mono text-xs font-semibold" style={{ color: 'var(--fg-secondary)' }}>
                [{(ph.active_streams || []).map((s) => `S${s}`).join(', ')}]
              </span>
              <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--fg)' }}>
                <span>{t.duration}</span>
                <input
                  type="number"
                  min={1}
                  value={ph.duration_s}
                  onChange={(e) => updatePhase(idx, { duration_s: Number(e.target.value) })}
                  className="sall-input min-h-[40px] w-20 px-2 py-1 font-mono text-sm sm:min-h-[34px]"
                />
                <span>s</span>
              </label>
              {!safe && <span className="text-xs font-semibold" style={{ color: 'var(--sig-red-fg)' }}>{t.conflicting}</span>}
              <div className="ml-auto flex gap-1.5">
                <button
                  type="button"
                  onClick={() => movePhase(idx, -1)}
                  disabled={idx === 0}
                  aria-label={t.moveUp(idx + 1)}
                  className="sall-btn-secondary flex h-10 w-10 items-center justify-center disabled:opacity-40 sm:h-8 sm:w-8"
                >
                  <ArrowUp size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => movePhase(idx, 1)}
                  disabled={idx === phases.length - 1}
                  aria-label={t.moveDown(idx + 1)}
                  className="sall-btn-secondary flex h-10 w-10 items-center justify-center disabled:opacity-40 sm:h-8 sm:w-8"
                >
                  <ArrowDown size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => removePhase(idx)}
                  aria-label={t.deletePhase(idx + 1)}
                  className="flex h-10 w-10 items-center justify-center rounded-lg border sm:h-8 sm:w-8"
                  style={{ borderColor: 'var(--sig-red-border)', backgroundColor: 'var(--sig-red-bg)', color: 'var(--sig-red-fg)' }}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          )
        })}
        {phases.length === 0 && (
          <Banner kind="error">
            <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{t.noPhases}</span>
          </Banner>
        )}
      </div>
    </div>
  )
}

/* ───────── Step 4: Physical & Defaults + Map Picker ───────── */
function MapDistanceModal({ open, onClose, onApply, t }) {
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
    const timer = setTimeout(() => map.invalidateSize(), 50)
    return () => {
      clearTimeout(timer)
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
      ctx.line = L.polyline(pts, { color: '#c2410c' }).addTo(map)
      map.fitBounds(L.latLngBounds(pts), { padding: [30, 30] })
      setDist(map.distance(pts[0], pts[1]))
    } else {
      setDist(null)
    }
  }, [pts])

  if (!open) return null
  return (
    <div
      className="sall-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="map-modal-title"
    >
      <div
        className="w-full max-w-3xl rounded-xl border p-6"
        style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', boxShadow: 'var(--shadow-modal)' }}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 id="map-modal-title" className="type-h4" style={{ color: 'var(--fg)' }}>
            {t.mapModalTitle}
          </h3>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t.mapCloseAria}
            className="sall-btn-ghost flex h-10 w-10 items-center justify-center sm:h-9 sm:w-9"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p className="mb-3 text-sm" style={{ color: 'var(--fg-secondary)' }}>
          {t.mapModalDesc}
        </p>
        <div
          id="cfg-map"
          className="h-[340px] w-full overflow-hidden rounded-lg border"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface-raised)' }}
        >
          {!ready && (
            <div className="flex h-full items-center justify-center text-sm" style={{ color: 'var(--fg-secondary)' }}>
              <Loader2 className="mr-2 animate-spin" size={18} aria-hidden="true" />
              {t.mapLoading}
            </div>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm" style={{ color: 'var(--fg)' }}>
            {t.mapDistance}:{' '}
            <strong className="font-mono font-semibold" style={{ color: 'var(--primary-text)' }}>
              {dist != null ? `${dist.toFixed(2)} m` : t.mapSelectTwo}
            </strong>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setPts([])} className="sall-btn-secondary min-h-[40px] px-3.5 text-sm">
              {t.mapReset}
            </button>
            <button
              type="button"
              onClick={() => {
                if (dist != null) onApply(Number(dist.toFixed(2)))
                handleClose()
              }}
              disabled={dist == null}
              className="sall-btn-primary min-h-[40px] px-4 text-sm disabled:opacity-45"
            >
              {t.mapApply}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function StepPhysicalDefaults({ draft, setDraft, t }) {
  const [openMap, setOpenMap] = useState(false)
  const [openDef, setOpenDef] = useState(false)
  const set = (k) => (v) => setDraft((d) => ({ ...d, [k]: v }))
  const clr = clearanceSeconds(draft.conflict_zone_meter, draft.vehicle_speed_kmh)

  return (
    <div className="space-y-4">
      <div className="rounded-xl p-5" style={{ backgroundColor: 'var(--surface-raised)' }}>
        <h3 className="mb-1 text-sm font-semibold" style={{ color: 'var(--fg)' }}>{t.physicalTitle}</h3>
        <p className="mb-4 text-sm" style={{ color: 'var(--fg-secondary)' }}>
          {t.physicalDesc}
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 text-sm">
            <label htmlFor="conflict-zone-meter" className="font-semibold" style={{ color: 'var(--fg)' }}>
              conflict_zone_meter <span className="font-normal" style={{ color: 'var(--fg-secondary)' }}>(m)</span>
            </label>
            <div className="flex gap-2">
              <input
                id="conflict-zone-meter"
                type="number"
                value={draft.conflict_zone_meter}
                min={0.1}
                step={0.1}
                onChange={(e) => set('conflict_zone_meter')(Number(e.target.value))}
                className="sall-input min-h-[44px] flex-1 px-3 py-2 font-mono text-sm sm:min-h-[40px]"
              />
              <button
                type="button"
                onClick={() => setOpenMap(true)}
                className="sall-btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 text-sm sm:min-h-[40px]"
                style={{ backgroundColor: 'var(--surface)' }}
              >
                <MapPin size={15} aria-hidden="true" />
                {t.pickOnMap}
              </button>
            </div>
          </div>
          <NumberField label="vehicle_speed_kmh" suffix="km/h" value={draft.vehicle_speed_kmh} min={0.1} step={0.1} onChange={set('vehicle_speed_kmh')} />
        </div>
        <div className="mt-4 rounded-lg px-4 py-2.5 text-sm" style={{ backgroundColor: 'var(--surface)', color: 'var(--fg)' }}>
          {t.clearancePreview}:{' '}
          <strong className="font-mono font-semibold" style={{ color: 'var(--primary-text)' }}>
            {clr != null ? `${clr.toFixed(2)} s` : 'n/a'}
          </strong>
          <span style={{ color: 'var(--fg-secondary)' }}> {t.clearanceFormula}</span>
        </div>
      </div>

      <div className="rounded-xl" style={{ backgroundColor: 'var(--surface-raised)' }}>
        <button
          type="button"
          onClick={() => setOpenDef((o) => !o)}
          aria-expanded={openDef}
          className="flex min-h-[48px] w-full items-center justify-between px-5 py-3 text-left text-sm font-semibold"
          style={{ color: 'var(--fg)' }}
        >
          <span>{t.defaultsTitle}</span>
          {openDef ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
        </button>
        {openDef && (
          <div className="space-y-4 border-t p-5" style={{ borderColor: 'var(--border)' }}>
            <p className="text-sm" style={{ color: 'var(--fg-secondary)' }}>
              {t.defaultsDesc}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <NumberField label="min_green" value={draft.min_green} min={1} onChange={set('min_green')} />
              <NumberField label="max_extra_green" value={draft.max_extra_green} min={0} onChange={set('max_extra_green')} />
              <NumberField label="y_sec" value={draft.y_sec} min={0} step={0.1} onChange={set('y_sec')} />
              <NumberField label="saturation_headway_sec" value={draft.saturation_headway_sec} min={0.1} step={0.1} onChange={set('saturation_headway_sec')} />
              <NumberField label="re_evaluate_interval_sec" value={draft.re_evaluate_interval_sec} min={0.1} step={0.1} onChange={set('re_evaluate_interval_sec')} />
              <NumberField label="yolo_poll_interval_sec" value={draft.yolo_poll_interval_sec} min={0.1} step={0.1} onChange={set('yolo_poll_interval_sec')} />
              <TextField label="serial_port" value={draft.serial_port} onChange={set('serial_port')} />
              <NumberField label="baud_rate" value={draft.baud_rate} min={1} onChange={set('baud_rate')} />
            </div>
          </div>
        )}
      </div>

      <MapDistanceModal
        open={openMap}
        onClose={() => setOpenMap(false)}
        onApply={(m) => setDraft((d) => ({ ...d, conflict_zone_meter: m }))}
        t={t}
      />
    </div>
  )
}

/* ───────── Templates Picker Modal ───────── */
function TemplatesModal({ open, onClose, onSelect, t }) {
  const [items, setItems] = useState([])
  const [source, setSource] = useState('server')
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState(null)
  const [applyingName, setApplyingName] = useState(null)

  const fetchList = useCallback(async () => {
    setLoading(true)
    setLoadErr(null)
    try {
      const res = await listTemplates()
      setItems(res.templates)
      setSource(res.source)
    } catch {
      setItems([])
      setLoadErr(t.templatesError)
    } finally {
      setLoading(false)
    }
  }, [t.templatesError])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    listTemplates()
      .then((res) => {
        if (cancelled) return
        setItems(res.templates)
        setSource(res.source)
        setLoadErr(null)
      })
      .catch(() => {
        if (cancelled) return
        setItems([])
        setLoadErr(t.templatesError)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [open, t.templatesError])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape' && !applyingName) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, applyingName, onClose])

  const handleApply = async (name) => {
    setApplyingName(name)
    setLoadErr(null)
    try {
      const data = await loadTemplate(name)
      onSelect(name, data)
      onClose()
    } catch (e) {
      setLoadErr(e?.message || t.templatesError)
    } finally {
      setApplyingName(null)
    }
  }

  if (!open) return null
  return (
    <div
      className="sall-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="templates-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !applyingName) onClose()
      }}
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-xl flex-col rounded-xl border p-5 sm:p-6"
        style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', boxShadow: 'var(--shadow-modal)' }}
      >
        <div className="mb-2 flex items-start justify-between gap-3">
          <div>
            <h3 id="templates-modal-title" className="type-h4" style={{ color: 'var(--fg)' }}>
              {t.templatesModalTitle}
            </h3>
            <p className="mt-1.5 text-sm" style={{ color: 'var(--fg-secondary)' }}>
              {t.templatesModalDesc}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={!!applyingName}
            aria-label={t.templatesCloseAria}
            className="sall-btn-ghost flex h-11 w-11 shrink-0 items-center justify-center disabled:opacity-40 sm:h-9 sm:w-9"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="font-mono text-xs" style={{ color: 'var(--fg-secondary)' }}>
            templates/
          </span>
          <button
            type="button"
            onClick={fetchList}
            disabled={loading || !!applyingName}
            className="sall-btn-secondary inline-flex min-h-[40px] items-center gap-1.5 px-3 text-xs disabled:opacity-45 sm:min-h-[34px]"
          >
            <RefreshCw size={14} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
            {t.templatesRefresh}
          </button>
        </div>

        <div className="mt-4 min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
          {source === 'bundled' && !loading && !loadErr && items.length > 0 && (
            <Banner kind="info">
              <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{t.templatesBundledNote}</span>
            </Banner>
          )}

          {loading && (
            <div className="flex items-center justify-center gap-2 rounded-xl px-4 py-8 text-sm" style={{ backgroundColor: 'var(--surface-raised)', color: 'var(--fg-secondary)' }}>
              <Loader2 size={16} aria-hidden="true" className="animate-spin" />
              <span>{t.templatesLoading}</span>
            </div>
          )}

          {!loading && loadErr && (
            <Banner kind="error">
              <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{loadErr}</span>
            </Banner>
          )}

          {!loading && !loadErr && items.length === 0 && (
            <div className="rounded-xl px-4 py-6 text-sm" style={{ backgroundColor: 'var(--surface-raised)', color: 'var(--fg-secondary)' }}>
              {t.templatesEmpty}
            </div>
          )}

          {!loading && items.map((item) => {
            const isApplying = applyingName === item.name
            const streamLabels = Array.isArray(item.activeStreams) && item.activeStreams.length > 0
              ? item.activeStreams.map((s) => `S${s}`).join(', ')
              : null
            return (
              <div
                key={item.name}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3"
                style={{ backgroundColor: 'var(--surface-raised)' }}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-sm font-semibold" style={{ color: 'var(--fg)' }}>
                    {item.name}
                  </p>
                  {item.valid ? (
                    <p className="mt-0.5 text-xs" style={{ color: 'var(--fg-secondary)' }}>
                      {t.templatesMeta(item.streamCount, item.fallbackCount)}
                      {streamLabels ? ` (${streamLabels})` : ''}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-xs font-semibold" style={{ color: 'var(--sig-red-fg)' }}>
                      {t.templatesInvalid}: {item.error}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleApply(item.name)}
                  disabled={!item.valid || !!applyingName}
                  className="sall-btn-primary inline-flex min-h-[44px] shrink-0 items-center gap-1.5 px-3.5 text-xs disabled:opacity-45 sm:min-h-[36px]"
                >
                  {isApplying && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
                  {isApplying ? t.templatesLoadingFile : t.templatesApply}
                </button>
              </div>
            )
          })}
        </div>

        <div className="mt-4 flex justify-end border-t pt-3" style={{ borderColor: 'var(--border)' }}>
          <button
            type="button"
            onClick={onClose}
            disabled={!!applyingName}
            className="sall-btn-secondary min-h-[44px] px-4 text-sm disabled:opacity-45 sm:min-h-[40px]"
          >
            {t.cancel}
          </button>
        </div>
      </div>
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
  t = COPY.en.config,
}) {
  const [step, setStep] = useState(0)
  const [saving, setSaving] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [saveMsg, setSaveMsg] = useState(null)
  const [saveErr, setSaveErr] = useState(null)
  const [draft, setDraft] = useState(() => normalizeConfig(remoteConfig || {}).draft)
  const [original, setOriginal] = useState(() => normalizeConfig(remoteConfig || {}).original)
  const [dirty, setDirty] = useState(false)
  const [downstreamDirty, setDownstreamDirty] = useState(false)
  const [confirmReset, setConfirmReset] = useState(null)
  const [lastSyncAt, setLastSyncAt] = useState(null)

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
    const enabled = new Set((nextDraft._ui_meta?.ports || []).filter((p) => p.enabled).map((p) => p.port))
    const fallback = Array.isArray(nextDraft.fallback_sequence) ? nextDraft.fallback_sequence : []
    const covered = new Set(fallback.flatMap((ph) => ph.active_streams || []))
    const staleFallback = fallback.length > 0 && (
      [...covered].some((s) => !enabled.has(s)) || [...enabled].some((s) => !covered.has(s))
    )
    if (downstreamDirty || staleFallback) setConfirmReset(nextDraft)
    else {
      setDraft(nextDraft)
      setDirty(true)
      setSaveMsg(null)
    }
  }

  const confirmApplyReset = () => {
    if (confirmReset) {
      setDraft(resetDependents(confirmReset))
      setDirty(true)
      setDownstreamDirty(false)
      setSaveMsg(null)
    }
    setConfirmReset(null)
  }

  const applyTemplate = (name, rawConfig) => {
    const { draft: d, original: o } = normalizeConfig(rawConfig)
    setDraft(d)
    setOriginal(o)
    setDirty(true)
    setDownstreamDirty(false)
    setSaveErr(null)
    setSaveMsg(t.templateApplied(name))
  }

  const errors = useMemo(() => (draft ? validateDraft(draft, t) : []), [draft, t])
  const fallbackEmpty = !draft || !Array.isArray(draft.fallback_sequence) || draft.fallback_sequence.length === 0
  const fallbackMissing = useMemo(() => {
    if (!draft) return []
    const activeIds = (draft._ui_meta?.ports || []).filter((p) => p.enabled).map((p) => p.port)
    const covered = new Set((draft.fallback_sequence || []).flatMap((p) => p.active_streams || []))
    return activeIds.filter((id) => !covered.has(id))
  }, [draft])
  const fallbackIncomplete = fallbackEmpty || fallbackMissing.length > 0
  const canSave = !!draft && errors.length === 0 && !saving && wsConnected
  const canDownload = !!draft && errors.length === 0 && !downloading

  const doSave = async () => {
    if (!draft || !onSaveConfig) return
    const currentErrors = validateDraft(draft, t)
    if (currentErrors.length > 0) {
      setSaveErr(currentErrors.join(' '))
      if (fallbackIncomplete) setStep(2)
      return
    }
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
      setSaveMsg(t.savedMsg(nowStr))
    } catch (e) {
      setSaveErr(e.message || t.saveFailDefault)
    } finally {
      setSaving(false)
    }
  }

  const doDownload = async () => {
    if (!draft) return
    const currentErrors = validateDraft(draft, t)
    if (currentErrors.length > 0) {
      setSaveErr(currentErrors.join(' '))
      if (fallbackIncomplete) setStep(2)
      return
    }
    setDownloading(true)
    setSaveErr(null)
    setSaveMsg(null)
    const body = serializeConfig(draft, original)
    const nowStr = new Date().toLocaleTimeString('en-GB')
    try {
      const saved = await saveConfigToTemplates(body, 'config.json')
      setSaveMsg(t.savedTemplateMsg(saved?.path || 'templates/config.json', nowStr))
    } catch (e) {
      if (e?.status === 400) {
        setSaveErr(e.message || t.saveFailDefault)
        return
      }
      const json = JSON.stringify(body, null, 2)
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'config.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setSaveMsg(t.savedDownloadFallback(nowStr))
    } finally {
      setDownloading(false)
    }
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

  const stepRequired = useMemo(() => [false, false, fallbackIncomplete, false], [fallbackIncomplete])

  return (
    <div className="space-y-6">
      <section className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="type-h3" style={{ color: 'var(--fg)' }}>
              {t.wizardTitle}
            </h2>
            <p className="type-p3 mt-1.5 max-w-2xl" style={{ color: 'var(--fg-secondary)' }}>
              {t.wizardDesc}
            </p>
            <p className="type-p3 mt-1" style={{ color: 'var(--fg-secondary)' }}>
              {t.lastSynced}: <span className="font-mono">{lastSyncAt ?? t.notSynced}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setTemplatesOpen(true)} className="sall-btn-secondary inline-flex min-h-[44px] items-center gap-2 px-3 text-sm sm:min-h-[40px]">
              <FolderOpen size={15} aria-hidden="true" />
              {t.templatesBtn}
            </button>
            <button type="button" onClick={load} className="sall-btn-secondary inline-flex min-h-[44px] items-center gap-2 px-3 text-sm sm:min-h-[40px]">
              <RefreshCw size={15} aria-hidden="true" />
              {t.reload}
            </button>
            <button type="button" onClick={doDownload} disabled={!canDownload} className="sall-btn-secondary inline-flex min-h-[44px] items-center gap-2 px-3 text-sm disabled:opacity-45 sm:min-h-[40px]">
              {downloading ? <Loader2 size={15} aria-hidden="true" className="animate-spin" /> : <Download size={15} aria-hidden="true" />}
              {t.download}
            </button>
            <button type="button" onClick={doSave} disabled={!canSave} className="sall-btn-primary inline-flex min-h-[44px] items-center gap-2 px-4 text-sm disabled:opacity-45 sm:min-h-[40px]">
              {saving ? <Loader2 size={15} aria-hidden="true" className="animate-spin" /> : <UploadCloud size={15} aria-hidden="true" />}
              {t.sync}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {!wsConnected && (
            <Banner kind="info">
              <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{t.disconnectedInfo}</span>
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
              <span>{t.saveFailPrefix} {saveErr}</span>
            </Banner>
          )}
          {errors.length > 0 && draft && (
            <Banner kind="error">
              <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <div className="flex flex-1 flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{t.validationTitle}</p>
                  <ul className="list-inside list-disc">
                    {errors.map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                </div>
                {fallbackIncomplete && step !== 2 && (
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="sall-btn-secondary min-h-[40px] shrink-0 px-3 text-xs sm:min-h-[34px]"
                    style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--sig-red-border)', color: 'var(--sig-red-fg)' }}
                  >
                    {t.goToFallback}
                  </button>
                )}
              </div>
            </Banner>
          )}
        </div>

        {draft && (
          <div>
            <StepTabs steps={t.steps} current={step} onSelect={setStep} warnings={stepWarnings} required={stepRequired} t={t} />
            {step === 0 && <StepLayout draft={draft} setDraft={markDirty} onStructural={onStructural} t={t} />}
            {step === 1 && <StepConflictMatrix draft={draft} setDraft={markDirty} onEdited={markDownstreamEdited} t={t} />}
            {step === 2 && <StepFallbackSequence draft={draft} setDraft={markDirty} onEdited={markDownstreamEdited} t={t} />}
            {step === 3 && <StepPhysicalDefaults draft={draft} setDraft={markDirty} t={t} />}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                disabled={step === 0}
                className="sall-btn-secondary min-h-[40px] px-4 text-sm disabled:opacity-40"
              >
                {t.prevStep}
              </button>
              <span className="text-sm" style={{ color: 'var(--fg-secondary)' }}>
                {t.stepProgress(step + 1, 4, dirty)}
              </span>
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(3, s + 1))}
                disabled={step === 3}
                className="sall-btn-secondary min-h-[40px] px-4 text-sm disabled:opacity-40"
              >
                {t.nextStep}
              </button>
            </div>
          </div>
        )}
      </section>

      {templatesOpen && (
        <TemplatesModal
          open={templatesOpen}
          onClose={() => setTemplatesOpen(false)}
          onSelect={applyTemplate}
          t={t}
        />
      )}

      {confirmReset && (
        <div
          className="sall-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-dialog-title"
        >
          <div
            className="w-full max-w-md rounded-xl border p-6"
            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', boxShadow: 'var(--shadow-modal)' }}
          >
            <h3 id="reset-dialog-title" className="type-h4" style={{ color: 'var(--fg)' }}>
              {t.resetModalTitle}
            </h3>
            <p className="mt-2 text-sm" style={{ color: 'var(--fg-secondary)' }}>
              {t.resetModalDescPre}{' '}
              <strong className="font-semibold" style={{ color: 'var(--fg)' }}>{t.resetModalStep2}</strong>{' '}
              {t.resetModalAnd}{' '}
              <strong className="font-semibold" style={{ color: 'var(--fg)' }}>{t.resetModalStep3}</strong>.{' '}
              {t.resetModalDescPost}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmReset(null)} className="sall-btn-secondary min-h-[40px] px-4 text-sm">
                {t.cancel}
              </button>
              <button type="button" onClick={confirmApplyReset} className="sall-btn-primary min-h-[40px] px-4 text-sm">
                {t.resetApply}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
