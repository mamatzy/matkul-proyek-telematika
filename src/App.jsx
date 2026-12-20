import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle, Car, Menu, Moon, Play, RotateCcw, Server, Siren,
  Sun, Video, Wifi, WifiOff, X,
} from 'lucide-react'
import { useBridge } from './bridgeApi.js'
import ConfigEditor from './ConfigEditor.jsx'

/* ───────────── constants & state derivation ───────────── */

const SIGNAL_META = {
  GREEN: {
    label: 'GREEN',
    lamp: 'var(--sig-green)',
    text: 'var(--sig-green-fg)',
    bg: 'var(--sig-green-bg)',
    border: 'var(--sig-green-border)',
  },
  YELLOW: {
    label: 'YELLOW',
    lamp: 'var(--sig-yellow-lamp)',
    text: 'var(--sig-yellow-fg)',
    bg: 'var(--sig-yellow-bg)',
    border: 'var(--sig-yellow-border)',
  },
  RED: {
    label: 'RED',
    lamp: 'var(--sig-red)',
    text: 'var(--sig-red-fg)',
    bg: 'var(--sig-red-bg)',
    border: 'var(--sig-red-border)',
  },
  OFF: {
    label: 'OFF',
    lamp: 'var(--sig-off-lamp)',
    text: 'var(--sig-off-fg)',
    bg: 'var(--sig-off-bg)',
    border: 'var(--sig-off-border)',
  },
}

const DEFAULT_LANES = [
  { streams: [0, 1], lane_count: 2 },
  { streams: [2, 3], lane_count: 2 },
  { streams: [4, 5], lane_count: 2 },
  { streams: [6, 7], lane_count: 2 },
]

const DIRS = ['N', 'E', 'S', 'W']
const CAM_POS = { N: 0, E: 1, S: 2, W: 3 }
const THEME_KEY = 'ember-studio-theme'

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Overview' },
  { id: 'monitor', label: 'Camera Feeds' },
  { id: 'config', label: 'Configuration' },
]

const PAGE_META = {
  dashboard: { eyebrow: '/location-node-01', title: 'Intersection Overview', subtitle: 'Adaptive signal telemetry and live hardware override' },
  monitor: { eyebrow: '/camera-feeds', title: 'Camera Feeds', subtitle: 'Approach snapshots and vehicle queue counts' },
  config: { eyebrow: '/configuration', title: 'Configuration', subtitle: 'Octagon layout, conflict matrix, and fallback phases' },
}

const now = () => new Date().toLocaleTimeString('en-GB')

function readInitialTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_KEY)
    if (saved === 'dark' || saved === 'light') return saved
  } catch {
    /* ignore storage errors */
  }
  return 'light'
}

function deriveState(status, config, clock) {
  const connected = status != null
  const master_state = status?.master_state ?? null
  const health = status?.health ?? {}
  const streams = Array.isArray(status?.streams) ? status.streams : []
  const manual = master_state === 'MANUAL'
  const emergency = master_state === 'PREEMPTION'
  const isFault = master_state === 'FAULT' || (connected && health.esp32_online === false)
  const isTransitioning = Boolean(status?.is_transitioning)
  const clearanceRemaining = Math.max(0, Number(status?.clearance_remaining_sec ?? 0))

  const signals = {}
  const queues = {}
  const greenStreams = []
  const yellowStreams = []

  streams.forEach((s, i) => {
    if (!s) return
    const sid = Number.isInteger(s.id) ? s.id : i
    const color = s.color ?? 'OFF'
    signals[sid] = color
    queues[sid] = Math.max(0, Number(s.queue ?? 0))
    if (color === 'GREEN') greenStreams.push(sid)
    if (color === 'YELLOW') yellowStreams.push(sid)
  })
  for (let sid = 0; sid < 8; sid++) {
    if (signals[sid] === undefined) signals[sid] = 'OFF'
    if (queues[sid] === undefined) queues[sid] = 0
  }

  const laneGroups = Array.isArray(config?.lanes) && config.lanes.length ? config.lanes : DEFAULT_LANES

  const activeIds = []
  laneGroups.forEach((arm) => {
    if (Array.isArray(arm.streams)) {
      arm.streams.forEach((sid) => {
        if (!activeIds.includes(sid)) activeIds.push(sid)
      })
    }
  })

  const streamRows = activeIds.sort((a, b) => a - b).map((sid) => {
    const group = laneGroups.find((g) => Array.isArray(g.streams) && g.streams.includes(sid))
    return {
      id: sid,
      color: signals[sid] ?? 'OFF',
      queue: queues[sid] ?? 0,
      laneCount: Math.max(1, Number(group?.lane_count) || 1),
    }
  })

  const logs = (status?.logs || []).map((entry) => {
    const str = typeof entry === 'string' ? entry : String(entry?.msg ?? entry)
    const m = str.match(/^\[([^\]]+)\]\s*(.*)$/s)
    return { t: m ? m[1] : clock, msg: m ? m[2] : str }
  })

  return {
    connected,
    clock,
    master_state,
    manual,
    emergency,
    isFault,
    isTransitioning,
    clearanceRemaining,
    cpu: health.cpu_temp != null ? Number(health.cpu_temp) : null,
    ram: health.ram_pct != null ? Number(health.ram_pct) : null,
    esp32Online: Boolean(health.esp32_online),
    laneGroups,
    streamRows,
    signals,
    queues,
    greenStreams,
    yellowStreams,
    logs,
  }
}

/* ───────────── shared UI primitives ───────────── */

function Chip({ tone = 'OFF', children }) {
  const m = SIGNAL_META[tone] || SIGNAL_META.OFF
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-wide"
      style={{ backgroundColor: m.bg, color: m.text }}
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: m.lamp }} />
      {children}
    </span>
  )
}

function ModeChip({ state }) {
  if (!state.connected) return <Chip tone="OFF">Disconnected</Chip>
  if (state.emergency) return <Chip tone="RED">Preemption</Chip>
  if (state.isFault) return <Chip tone="RED">Fault</Chip>
  if (state.manual) return <Chip tone="YELLOW">Manual</Chip>
  return <Chip tone="GREEN">Adaptive</Chip>
}

function ProgressBar({ value, max = 100, label, valueText, color = 'var(--primary)' }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100))
  return (
    <div>
      {(label || valueText) && (
        <div className="mb-1.5 flex items-center justify-between gap-2 text-sm">
          <span style={{ color: 'var(--fg-secondary)' }}>{label}</span>
          <span className="font-mono text-xs font-semibold tabular-nums" style={{ color: 'var(--fg)' }}>
            {valueText}
          </span>
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(value)}
        aria-valuemin={0}
        aria-valuemax={max}
        className="h-1 w-full overflow-hidden rounded-full"
        style={{ backgroundColor: 'var(--surface-raised)' }}
      >
        <div
          className="h-full rounded-full transition-all duration-300 ease-out"
          style={{ width: `${pct}%`, backgroundColor: color }}
        />
      </div>
    </div>
  )
}

/* ───────────── diagrams ───────────── */

function IntersectionDiagram({ state }) {
  const { laneGroups, signals, queues, connected } = state
  const N = laneGroups.length
  const cx = 160, cy = 160, hubR = 30, armLen = 122, stopDist = 70, lampR = 9

  if (!N) {
    return (
      <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[380px]" role="img" aria-label="Intersection diagram waiting for configuration">
        <text x="160" y="160" textAnchor="middle" dominantBaseline="central" style={{ fill: 'var(--fg-secondary)', fontSize: 13 }}>
          {connected ? 'Waiting for configuration' : 'Disconnected: waiting for backend'}
        </text>
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[380px]" role="img" aria-label="Intersection signal and queue diagram">
      <circle cx={cx} cy={cy} r={hubR} style={{ fill: 'var(--hub-fill)', stroke: 'var(--hub-stroke)' }} strokeWidth="1.5" />
      {laneGroups.map((arm, i) => {
        const angleDeg = i * (360 / N)
        const rad = ((angleDeg - 90) * Math.PI) / 180
        const c = Math.cos(rad), s = Math.sin(rad)
        const px = -s, py = c
        const laneCount = Math.max(1, Number(arm.lane_count) || 1)
        const roadW = 18 + (laneCount - 1) * 12
        const streams = Array.isArray(arm.streams) ? arm.streams : []
        const x1 = cx + hubR * c, y1 = cy + hubR * s
        const x2 = cx + armLen * c, y2 = cy + armLen * s
        const scx = cx + stopDist * c, scy = cy + stopDist * s
        const offsets = streams.length === 1 ? [0] : streams.map((_, k) => (k - (streams.length - 1) / 2) * (roadW / 2))

        return (
          <g key={i}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} style={{ stroke: 'var(--road-fill)' }} strokeWidth={roadW} strokeLinecap="round" />
            {Array.from({ length: laneCount - 1 }).map((_, k) => {
              const t = (k + 1) / laneCount
              const dx = px * roadW * (t - 0.5), dy = py * roadW * (t - 0.5)
              return (
                <line key={k} x1={x1 + dx} y1={y1 + dy} x2={x2 + dx} y2={y2 + dy} style={{ stroke: 'var(--road-dash)' }} strokeWidth="1" strokeDasharray="4 4" />
              )
            })}
            <line
              x1={scx - (px * roadW) / 2}
              y1={scy - (py * roadW) / 2}
              x2={scx + (px * roadW) / 2}
              y2={scy + (py * roadW) / 2}
              style={{ stroke: 'var(--road-stop)' }}
              strokeWidth="2"
            />
            {streams.map((sid, k) => {
              const off = offsets[k] ?? 0
              const hx = scx + px * off, hy = scy + py * off
              const color = signals[sid] ?? 'OFF'
              const q = Math.min(Math.max(Math.round(queues[sid] ?? 0), 0), 5)
              const m = SIGNAL_META[color] || SIGNAL_META.OFF
              const lx = hx - c * (lampR + 12), ly = hy - s * (lampR + 12)
              return (
                <g key={sid}>
                  {Array.from({ length: q }).map((_, idx) => {
                    const bx = hx + c * (lampR + 7 + idx * 9)
                    const by = hy + s * (lampR + 7 + idx * 9)
                    return <rect key={idx} x={bx - 3} y={by - 3} width={6} height={6} rx="1" style={{ fill: 'var(--queue-fill)' }} />
                  })}
                  <circle cx={hx} cy={hy} r={lampR + 2} style={{ fill: 'var(--lamp-housing)' }} />
                  <circle cx={hx} cy={hy} r={lampR - 0.5} style={{ fill: m.lamp }} />
                  <text
                    x={lx}
                    y={ly}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="11"
                    fontWeight="600"
                    style={{ fill: 'var(--fg)', fontFamily: 'var(--font-mono)' }}
                    transform={`rotate(${-angleDeg}, ${lx}, ${ly})`}
                  >
                    S{sid}
                  </text>
                </g>
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}

function ConstructionDiagram({ state }) {
  const { signals, queues, laneGroups } = state
  const s0 = laneGroups[0]?.streams?.[0]
  const s1 = laneGroups[1]?.streams?.[0] ?? laneGroups[2]?.streams?.[0]
  const m0 = SIGNAL_META[s0 != null ? signals[s0] : 'OFF'] || SIGNAL_META.OFF
  const m1 = SIGNAL_META[s1 != null ? signals[s1] : 'OFF'] || SIGNAL_META.OFF
  const q0 = Math.min(Math.max(Math.round(queues[s0 ?? -1] ?? 0), 0), 4)
  const q1 = Math.min(Math.max(Math.round(queues[s1 ?? -1] ?? 0), 0), 4)

  return (
    <svg viewBox="0 0 320 260" className="mx-auto w-full max-w-[380px]" role="img" aria-label="Single-lane construction zone diagram">
      <rect x="0" y="90" width="320" height="80" rx="8" style={{ fill: 'var(--road-fill)' }} />
      <line x1="0" y1="130" x2="320" y2="130" style={{ stroke: 'var(--road-dash)' }} strokeWidth="2" strokeDasharray="10 8" />
      <rect x="114" y="94" width="92" height="32" rx="4" style={{ fill: '#f59e0b' }} />
      <text x="160" y="111" textAnchor="middle" dominantBaseline="middle" fontSize="9.5" fontWeight="600" fill="#1c1917">
        WORK ZONE
      </text>

      <g>
        <circle cx="96" cy="150" r="10" style={{ fill: 'var(--lamp-housing)' }} />
        <circle cx="96" cy="150" r="7" style={{ fill: m0.lamp }} />
        <text x="96" y="190" textAnchor="middle" fontSize="12" fontWeight="600" style={{ fill: 'var(--fg)', fontFamily: 'var(--font-mono)' }}>
          {s0 != null ? `S${s0}` : 'Unassigned'}
        </text>
        {Array.from({ length: q0 }).map((_, i) => (
          <rect key={i} x={62 - i * 10} y="147" width="6" height="6" rx="1" style={{ fill: 'var(--queue-fill)' }} />
        ))}
      </g>

      <g>
        <circle cx="224" cy="110" r="10" style={{ fill: 'var(--lamp-housing)' }} />
        <circle cx="224" cy="110" r="7" style={{ fill: m1.lamp }} />
        <text x="224" y="72" textAnchor="middle" fontSize="12" fontWeight="600" style={{ fill: 'var(--fg)', fontFamily: 'var(--font-mono)' }}>
          {s1 != null ? `S${s1}` : 'Unassigned'}
        </text>
        {Array.from({ length: q1 }).map((_, i) => (
          <rect key={i} x={250 + i * 10} y="107" width="6" height="6" rx="1" style={{ fill: 'var(--queue-fill)' }} />
        ))}
      </g>
    </svg>
  )
}

/* ───────────── overview sections (borderless editorial rhythm) ───────────── */

function PhaseSection({ state, onResync }) {
  const { connected, master_state, manual, emergency, isFault, isTransitioning, clearanceRemaining, greenStreams, yellowStreams } = state
  const peakRef = useRef(null)
  const stopwatchRef = useRef({ key: null, start: null })

  useEffect(() => {
    if (isTransitioning) {
      if (peakRef.current === null || clearanceRemaining > peakRef.current) peakRef.current = clearanceRemaining
    } else {
      peakRef.current = null
    }
  }, [isTransitioning, clearanceRemaining])

  const nowTs = Date.now()
  const greenKey = greenStreams.slice().sort().join(',')
  let elapsed = null
  if (connected && !emergency && !manual && !isFault && !isTransitioning && greenStreams.length > 0) {
    if (stopwatchRef.current.key !== greenKey) stopwatchRef.current = { key: greenKey, start: nowTs }
    elapsed = Math.max(0, Math.floor((nowTs - stopwatchRef.current.start) / 1000))
  } else if (stopwatchRef.current.key !== null) {
    stopwatchRef.current = { key: null, start: null }
  }

  const activeLabel = greenStreams.length
    ? greenStreams.map((s) => `S${s}`).join(' + ')
    : yellowStreams.length
      ? yellowStreams.map((s) => `S${s}`).join(' + ')
      : 'None'

  return (
    <div>
      <p className="type-eyebrow mb-2">/active-phase</p>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="type-h3" style={{ color: 'var(--fg)' }}>
          Active Phase
        </h2>
        {emergency ? <Chip tone="RED">All Red</Chip>
          : isFault ? <Chip tone="RED">Fault</Chip>
          : manual ? <Chip tone="YELLOW">Manual Hold</Chip>
          : !connected ? <Chip tone="OFF">Offline</Chip>
          : <Chip tone={greenStreams.length ? 'GREEN' : 'YELLOW'}>{activeLabel}</Chip>}
      </div>

      {emergency ? (
        <p className="text-sm" style={{ color: 'var(--fg-secondary)' }}>
          Preemption is active. Every signal head is holding red until you resume adaptive control.
        </p>
      ) : isFault ? (
        <div className="space-y-3">
          <p className="text-sm" style={{ color: 'var(--fg-secondary)' }}>
            The ESP32-S3 serial link is down or reported a fault. Check the connection, then resync hardware.
          </p>
          <button type="button" onClick={onResync} className="ember-btn-secondary min-h-[40px] px-4 text-sm">
            Resync hardware
          </button>
        </div>
      ) : manual ? (
        <p className="text-sm" style={{ color: 'var(--fg-secondary)' }}>
          Adaptive FSM is paused. Currently lit: <strong className="font-mono font-semibold" style={{ color: 'var(--fg)' }}>{activeLabel}</strong>
        </p>
      ) : !connected ? (
        <p className="text-sm" style={{ color: 'var(--fg-secondary)' }}>
          Waiting for telemetry from the Master WebBridge service to show active phases and timing.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-secondary)' }}>
                {isTransitioning ? 'Clearance countdown' : `FSM state: ${master_state}`}
              </p>
              <p className="type-h2 mt-1" style={{ color: 'var(--fg)' }}>
                {activeLabel}
              </p>
            </div>
            <p className="font-mono leading-none tabular-nums" style={{ fontSize: 'var(--font-h0-size)', fontWeight: 500, color: 'var(--fg)', letterSpacing: '-1.8px' }}>
              {String(isTransitioning ? Math.ceil(clearanceRemaining) : (elapsed ?? 0)).padStart(2, '0')}
              <span className="ml-1 text-xl font-normal" style={{ color: 'var(--fg-secondary)' }}>s</span>
            </p>
          </div>
          {isTransitioning && (
            <ProgressBar
              value={peakRef.current ? (clearanceRemaining / peakRef.current) * 100 : 0}
              max={100}
              label="Clearance transition"
              valueText={`${Math.ceil(clearanceRemaining)}s left`}
              color="var(--primary)"
            />
          )}
        </div>
      )}
    </div>
  )
}

function SafetyOverrideSection({ emergency, connected, onToggle }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(t)
  }, [armed])

  const handleClick = () => {
    if (!connected) return
    if (emergency) {
      onToggle()
      return
    }
    if (!armed) {
      setArmed(true)
      return
    }
    setArmed(false)
    onToggle()
  }

  return (
    <div className="ember-band pt-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="type-eyebrow mb-1">/safety-override</p>
          <h3 className="type-h4" style={{ color: 'var(--fg)' }}>Safety Override</h3>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--fg-secondary)' }}>
            {!connected
              ? 'Locked while Master WebBridge is offline.'
              : emergency
                ? 'All lamps are red. Resuming restores adaptive scheduling.'
                : armed
                  ? 'Confirmation window open for 3 seconds.'
                  : 'Press twice to force every signal head to red.'}
          </p>
        </div>
        <button
          type="button"
          disabled={!connected}
          onClick={handleClick}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg px-5 text-sm font-semibold transition disabled:opacity-45 sm:min-h-[40px]"
          style={
            emergency
              ? { backgroundColor: 'var(--fg)', color: 'var(--bg)' }
              : armed
                ? { backgroundColor: '#991b1b', color: '#fafaf9' }
                : { backgroundColor: 'var(--sig-red)', color: '#fafaf9' }
          }
        >
          {emergency ? (
            <><RotateCcw size={16} aria-hidden="true" />Resume adaptive</>
          ) : armed ? (
            <><AlertTriangle size={16} aria-hidden="true" />Confirm all-red</>
          ) : (
            <><Siren size={16} aria-hidden="true" />Emergency all-red</>
          )}
        </button>
      </div>
    </div>
  )
}

function HealthSection({ state }) {
  const { connected, cpu, ram, esp32Online } = state
  const showCpu = typeof cpu === 'number'
  const showRam = typeof ram === 'number'

  return (
    <div className="ember-band space-y-5 pt-6">
      <div>
        <p className="type-eyebrow mb-1">/node-health</p>
        <h3 className="type-h4" style={{ color: 'var(--fg)' }}>Node Health</h3>
      </div>

      {showCpu || showRam ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          {showCpu && (
            <ProgressBar
              value={cpu}
              max={90}
              label="CPU temperature"
              valueText={`${cpu.toFixed(1)} °C`}
              color={cpu >= 70 ? 'var(--accent-amber)' : 'var(--primary)'}
            />
          )}
          {showRam && (
            <ProgressBar
              value={ram}
              max={100}
              label="RAM usage"
              valueText={`${ram.toFixed(1)}%`}
              color={ram >= 80 ? 'var(--accent-amber)' : 'var(--primary)'}
            />
          )}
        </div>
      ) : (
        <p className="text-sm" style={{ color: 'var(--fg-secondary)' }}>
          No host metrics received yet. CPU and RAM appear once Raspberry Pi telemetry arrives.
        </p>
      )}

      <div className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
        <div className="flex items-center gap-2.5">
          {connected ? <Wifi size={15} aria-hidden="true" style={{ color: 'var(--sig-green)' }} /> : <WifiOff size={15} aria-hidden="true" style={{ color: 'var(--fg-secondary)' }} />}
          <span style={{ color: 'var(--fg)' }}>Master WebBridge</span>
          <Chip tone={connected ? 'GREEN' : 'OFF'}>{connected ? 'Online' : 'Offline'}</Chip>
        </div>
        <div className="flex items-center gap-2.5">
          <Server size={15} aria-hidden="true" style={{ color: esp32Online ? 'var(--sig-green)' : 'var(--sig-yellow)' }} />
          <span style={{ color: 'var(--fg)' }}>ESP32-S3 serial</span>
          <Chip tone={esp32Online ? 'GREEN' : 'YELLOW'}>{esp32Online ? 'Online' : 'Offline'}</Chip>
        </div>
      </div>
    </div>
  )
}

function SignalHead({ color, onPick, disabled, label }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex flex-col gap-2 rounded-lg p-2" style={{ backgroundColor: 'var(--lamp-housing)' }}>
        {['RED', 'YELLOW', 'GREEN'].map((c) => {
          const on = color === c
          const m = SIGNAL_META[c]
          return (
            <button
              key={c}
              type="button"
              disabled={disabled}
              onClick={() => onPick(on ? 'OFF' : c)}
              title={on ? `Turn ${label} off` : `Set ${label} to ${c}`}
              aria-label={`${label} ${c}`}
              aria-pressed={on}
              className="h-10 w-10 rounded-full border-2 transition sm:h-9 sm:w-9"
              style={{
                backgroundColor: on ? m.lamp : 'var(--lamp-off)',
                borderColor: on ? '#fafaf9' : 'transparent',
                opacity: disabled && !on ? 0.5 : 1,
              }}
            />
          )
        })}
      </div>
      <span className="font-mono text-xs font-semibold" style={{ color: 'var(--fg)' }}>{label}</span>
    </div>
  )
}

function ManualSection({ state, dispatch }) {
  const { manual, emergency, signals, laneGroups, connected } = state
  const editable = manual && !emergency && connected

  return (
    <section className="ember-band pt-8 md:pt-10">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-xl">
          <p className="type-eyebrow mb-2">/manual-control</p>
          <h2 className="type-h2" style={{ color: 'var(--fg)' }}>
            Manual Lamp Control
          </h2>
          <p className="type-p2 mt-2" style={{ color: 'var(--fg-secondary)' }}>
            {!connected
              ? 'Backend is offline. Manual lamp controls are locked.'
              : emergency
                ? 'Preemption is active. Resume adaptive control before overriding lamps.'
                : manual
                  ? 'Adaptive FSM is paused. Click a lamp circle to send CMD_MANUAL_SET, or click a lit lamp to turn it off.'
                  : 'Showing live lamp states from ESP32-S3. Enable manual mode to override individual streams.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => dispatch({ type: 'test-lamps' })}
            disabled={!editable}
            className="ember-btn-secondary inline-flex min-h-[40px] items-center gap-1.5 px-3 text-sm disabled:opacity-45"
          >
            <Play size={14} aria-hidden="true" />
            Test lamps
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'manual-all', color: 'OFF' })}
            disabled={!editable}
            className="ember-btn-secondary min-h-[40px] px-3 text-sm disabled:opacity-45"
          >
            All off
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'manual-all', color: 'RED' })}
            disabled={!editable}
            className="ember-btn-secondary min-h-[40px] px-3 text-sm disabled:opacity-45"
          >
            All red
          </button>
          {/* Single primary terracotta CTA on Overview */}
          <button
            type="button"
            role="switch"
            aria-checked={manual}
            disabled={emergency || !connected}
            onClick={() => dispatch({ type: 'manual-toggle' })}
            className={`${manual ? 'ember-btn-secondary' : 'ember-btn-primary'} min-h-[40px] px-4 text-sm disabled:opacity-45`}
            style={manual ? { borderColor: 'var(--primary)', color: 'var(--primary-text)', backgroundColor: 'var(--primary-soft)' } : undefined}
          >
            {manual ? 'Exit manual mode' : 'Enable manual mode'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
        {laneGroups.map((arm, i) => {
          const streams = Array.isArray(arm.streams) ? arm.streams : []
          const title = streams.length === 1 ? `Stream S${streams[0]}` : `Streams ${streams.map((s) => `S${s}`).join(' & ')}`
          return (
            <div key={i} className="ember-surface-flat p-5">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--fg)' }}>{title}</h3>
              <div className="mt-4 flex justify-around gap-3">
                {streams.map((sid) => (
                  <SignalHead
                    key={sid}
                    label={`S${sid}`}
                    color={signals[sid] ?? 'OFF'}
                    disabled={!editable}
                    onPick={(c) => editable && dispatch({ type: 'manual-set', sid, color: c })}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

function StreamTableSection({ rows, connected }) {
  return (
    <div>
      <p className="type-eyebrow mb-2">/stream-queues</p>
      <h2 className="type-h3 mb-4" style={{ color: 'var(--fg)' }}>
        Active Stream Queues
      </h2>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b" style={{ borderColor: 'var(--border)' }}>
              <th scope="col" className="py-3 pr-4 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-secondary)' }}>Stream</th>
              <th scope="col" className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-secondary)' }}>Lanes</th>
              <th scope="col" className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-secondary)' }}>Lamp</th>
              <th scope="col" className="py-3 pl-4 text-right text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-secondary)' }}>Queue</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-6 text-center" style={{ color: 'var(--fg-secondary)' }}>
                  No active streams configured. Open Configuration to enable streams.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-b transition hover:bg-black/[0.02]" style={{ borderColor: 'var(--border)' }}>
                  <td className="py-3 pr-4 font-mono font-semibold" style={{ color: 'var(--fg)' }}>S{row.id}</td>
                  <td className="px-4 py-3 tabular-nums" style={{ color: 'var(--fg-secondary)' }}>{row.laneCount}</td>
                  <td className="px-4 py-3"><Chip tone={row.color}>{row.color}</Chip></td>
                  <td className="py-3 pl-4 text-right font-mono tabular-nums" style={{ color: 'var(--fg)' }}>
                    {connected ? Math.round(row.queue) : 'n/a'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs" style={{ color: 'var(--fg-secondary)' }}>
        Live telemetry values. Historical traffic trend series are not emitted by this node.
      </p>
    </div>
  )
}

function LogsSection({ logs }) {
  return (
    <div>
      <p className="type-eyebrow mb-2">/fsm-logs</p>
      <h2 className="type-h3 mb-4" style={{ color: 'var(--fg)' }}>
        Recent FSM Logs
      </h2>
      {logs.length === 0 ? (
        <p className="ember-surface-flat px-4 py-6 text-center text-sm" style={{ color: 'var(--fg-secondary)' }}>
          No log entries received yet. Connect Master WebBridge to stream controller events.
        </p>
      ) : (
        <ul className="max-h-[300px] divide-y overflow-y-auto pr-1" style={{ borderColor: 'var(--border)' }}>
          {logs.slice(0, 12).map((l, i) => (
            <li key={`${l.t}-${i}`} className="flex items-start justify-between gap-3 py-3 text-sm" style={{ borderColor: 'var(--border)' }}>
              <span className="min-w-0 break-words" style={{ color: 'var(--fg)' }}>{l.msg}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums" style={{ color: 'var(--fg-secondary)' }}>{l.t}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ───────────── views ───────────── */

function OverviewView({ state, dispatch, openMonitor, layout, setLayout, onResync }) {
  return (
    <div className="space-y-10 md:space-y-12">
      {/* Band 1: open 2-column operational stage (zero bento borders) */}
      <section className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
        <div className="lg:col-span-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b" style={{ borderColor: 'var(--border)' }}>
            <div role="tablist" aria-label="Diagram view" className="flex gap-5">
              {[
                { id: 'intersection', label: '4-way intersection' },
                { id: 'construction', label: 'Construction zone' },
              ].map((tab) => {
                const active = layout === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setLayout(tab.id)}
                    className="-mb-px min-h-[44px] border-b-2 text-sm font-semibold transition"
                    style={
                      active
                        ? { borderColor: 'var(--primary)', color: 'var(--primary-text)' }
                        : { borderColor: 'transparent', color: 'var(--fg-secondary)' }
                    }
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              onClick={openMonitor}
              className="ember-btn-ghost min-h-[36px] px-2 text-sm"
              style={{ color: 'var(--primary-text)' }}
            >
              View cameras
            </button>
          </div>

          <button
            type="button"
            onClick={openMonitor}
            aria-label="Open camera feeds view"
            className="ember-surface-flat flex w-full items-center justify-center p-6 transition hover:opacity-95"
          >
            {layout === 'intersection' ? <IntersectionDiagram state={state} /> : <ConstructionDiagram state={state} />}
          </button>
        </div>

        <div className="space-y-6 lg:col-span-6">
          <PhaseSection state={state} onResync={onResync} />
          <SafetyOverrideSection
            emergency={state.emergency}
            connected={state.connected}
            onToggle={() => dispatch({ type: 'emergency' })}
          />
          <HealthSection state={state} />
        </div>
      </section>

      {/* Band 2: manual lamp control */}
      <ManualSection state={state} dispatch={dispatch} />

      {/* Band 3: stream queues table + logs */}
      <section className="ember-band grid grid-cols-1 gap-10 pt-8 md:pt-10 lg:grid-cols-12 lg:gap-12">
        <div className="lg:col-span-7">
          <StreamTableSection rows={state.streamRows} connected={state.connected} />
        </div>
        <div className="lg:col-span-5">
          <LogsSection logs={state.logs} />
        </div>
      </section>
    </div>
  )
}

function CameraTile({ dir, state, feed }) {
  const { signals, queues, connected, laneGroups } = state
  const pos = CAM_POS[dir]
  const arm = laneGroups?.[pos]
  const sid = arm?.streams?.[0]
  const color = sid != null ? (signals[sid] ?? 'OFF') : 'OFF'
  const queue = sid != null ? queues[sid] : 0
  const hasSnapshot = Boolean(feed && feed.image)
  const count = hasSnapshot ? feed.count : (connected ? Math.floor(queue) : 0)
  const down = !hasSnapshot && !connected

  return (
    <article className="space-y-3">
      <div className="relative aspect-video overflow-hidden rounded-xl" style={{ backgroundColor: 'var(--surface)' }}>
        {hasSnapshot ? (
          <img
            src={feed.image}
            width={640}
            height={360}
            alt={`Camera ${dir} snapshot for stream ${sid != null ? `S${sid}` : 'unassigned'}`}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
            <Video size={26} aria-hidden="true" style={{ color: 'var(--fg-secondary)' }} />
            <p className="mt-2 text-sm font-semibold" style={{ color: 'var(--fg)' }}>
              {down ? 'No snapshot received' : 'Waiting for next frame'}
            </p>
            <p className="mt-1 max-w-xs text-xs" style={{ color: 'var(--fg-secondary)' }}>
              {down ? 'Connect Master WebBridge to stream camera frames.' : 'Bridge connected; waiting for image payload.'}
            </p>
          </div>
        )}

        <span
          className="absolute left-3 top-3 rounded px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide"
          style={{ backgroundColor: '#1c1917', color: down ? '#fde68a' : '#fafaf9' }}
        >
          {down ? 'Offline' : hasSnapshot ? 'Snapshot' : 'Waiting'}
        </span>
        <span
          className="absolute right-3 top-3 rounded px-2 py-0.5 font-mono text-xs tabular-nums"
          style={{ backgroundColor: 'rgba(28, 25, 23, 0.82)', color: '#fafaf9' }}
        >
          {feed?.captured_at || state.clock}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="type-h4" style={{ color: 'var(--fg)' }}>
            Camera {dir}{' '}
            <span className="font-mono text-sm font-normal" style={{ color: 'var(--fg-secondary)' }}>
              {sid != null ? `S${sid}` : 'Unassigned'}
            </span>
          </h3>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm" style={{ color: 'var(--fg-secondary)' }}>
            <Car size={15} aria-hidden="true" />
            {down ? 'No vehicle count available' : <><strong className="font-mono font-semibold tabular-nums" style={{ color: 'var(--fg)' }}>{count}</strong> vehicles detected</>}
          </p>
        </div>
        <Chip tone={color}>{color}</Chip>
      </div>
    </article>
  )
}

function MonitoringView({ state, feeds, connected, wsUrl }) {
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4 text-sm" style={{ borderColor: 'var(--border)' }}>
        <span style={{ color: 'var(--fg-secondary)' }}>
          WebSocket bridge: <code className="rounded px-1.5 py-0.5 text-xs" style={{ backgroundColor: 'var(--surface)', color: 'var(--fg)' }}>{wsUrl}</code>
        </span>
        <Chip tone={connected ? 'GREEN' : 'OFF'}>
          {connected ? 'Connected' : 'Waiting for connection'}
        </Chip>
      </div>

      <div className="grid grid-cols-1 gap-8 md:grid-cols-2 md:gap-10">
        {DIRS.map((d) => (
          <CameraTile key={d} dir={d} state={state} feed={feeds[d]} />
        ))}
      </div>
    </div>
  )
}

/* ───────────── root app with top navbar ───────────── */

export default function App() {
  const {
    wsUrl, status, config, feeds, wsConnected,
    setMode, setManualStream, setManualAll, testLamps, preempt, resync, refreshConfig, saveConfig,
  } = useBridge()

  const [page, setPage] = useState('dashboard')
  const [layout, setLayout] = useState('intersection')
  const [clock, setClock] = useState(now)
  const [theme, setTheme] = useState(readInitialTheme)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const configDirtyRef = useRef(false)
  const menuBtnRef = useRef(null)

  useEffect(() => {
    const id = setInterval(() => setClock(now()), 1000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem(THEME_KEY, theme)
    } catch {
      /* ignore storage errors */
    }
  }, [theme])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (!mobileOpen) return
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setMobileOpen(false)
        menuBtnRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mobileOpen])

  const state = deriveState(status, config, clock)
  const meta = PAGE_META[page] || PAGE_META.dashboard

  const navigate = (nextPage) => {
    if (nextPage === page) {
      setMobileOpen(false)
      return
    }
    if (page === 'config' && configDirtyRef.current) {
      if (!window.confirm('You have unsaved configuration changes. Leave this page?')) return
    }
    setPage(nextPage)
    setMobileOpen(false)
  }

  const dispatch = (action) => {
    if (action.type === 'emergency') {
      if (state.emergency) resync()
      else preempt()
    } else if (action.type === 'manual-toggle') {
      setMode(state.manual ? 'AUTO' : 'MANUAL')
    } else if (action.type === 'manual-set') {
      setManualStream(action.sid, action.color)
    } else if (action.type === 'manual-all') {
      setManualAll(action.color || 'RED')
    } else if (action.type === 'test-lamps') {
      testLamps(true, 400)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      {/* Single sticky top navbar (glass element #1; border appears on scroll) */}
      <header
        className="ember-topbar sticky top-0 z-30 transition-colors"
        style={{ borderBottom: scrolled || mobileOpen ? '1px solid var(--border)' : '1px solid transparent' }}
      >
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-6">
          <div className="flex min-w-0 items-center gap-8">
            <button
              type="button"
              onClick={() => navigate('dashboard')}
              className="shrink-0 text-left text-base font-medium tracking-tight"
              style={{ fontFamily: 'var(--font-suisse)', color: 'var(--fg)' }}
            >
              Ember Console
            </button>

            <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
              {NAV_ITEMS.map((item) => {
                const active = page === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className="relative flex h-16 items-center px-3 text-sm font-semibold transition"
                    style={{ color: active ? 'var(--primary-text)' : 'var(--fg-secondary)' }}
                  >
                    <span>{item.label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 left-3 right-3 h-[2px]"
                        style={{ backgroundColor: 'var(--primary)' }}
                      />
                    )}
                  </button>
                )
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden sm:block">
              <ModeChip state={state} />
            </div>
            <span className="hidden font-mono text-sm tabular-nums lg:inline" style={{ color: 'var(--fg-secondary)' }} aria-label="Local node clock">
              {state.clock}
            </span>
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              aria-pressed={theme === 'dark'}
              className="ember-btn-ghost flex h-11 w-11 items-center justify-center sm:h-9 sm:w-9"
              style={{ color: 'var(--fg)' }}
            >
              {theme === 'light' ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
            </button>
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => setMobileOpen((o) => !o)}
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
              className="ember-btn-ghost flex min-h-[44px] items-center gap-1.5 px-2.5 text-sm md:hidden"
              style={{ color: 'var(--fg)' }}
            >
              {mobileOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
              <span>Menu</span>
            </button>
          </div>
        </div>

        {/* Mobile dropdown navigation */}
        {mobileOpen && (
          <nav
            aria-label="Mobile navigation"
            className="border-t px-6 py-3 md:hidden"
            style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)' }}
          >
            <ul className="space-y-1">
              {NAV_ITEMS.map((item) => {
                const active = page === item.id
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => navigate(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className="flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 text-left text-sm font-semibold"
                      style={
                        active
                          ? { backgroundColor: 'var(--primary-soft)', color: 'var(--primary-soft-fg)' }
                          : { color: 'var(--fg-secondary)' }
                      }
                    >
                      <span>{item.label}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className="mt-3 flex items-center justify-between border-t pt-3 sm:hidden" style={{ borderColor: 'var(--border)' }}>
              <ModeChip state={state} />
              <span className="font-mono text-xs tabular-nums" style={{ color: 'var(--fg-secondary)' }}>{state.clock}</span>
            </div>
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-[1200px] flex-1 px-6 pb-16 pt-6 md:pt-10">
        <div className="mb-10 md:mb-12">
          <p className="type-eyebrow mb-3">{meta.eyebrow}</p>
          <h1 className="type-h1" style={{ color: 'var(--fg)' }}>
            {meta.title}
          </h1>
          <p className="type-p1 mt-3" style={{ color: 'var(--fg-secondary)' }}>
            {meta.subtitle}
          </p>
        </div>

        {page === 'dashboard' && (
          <OverviewView
            state={state}
            dispatch={dispatch}
            openMonitor={() => navigate('monitor')}
            layout={layout}
            setLayout={setLayout}
            onResync={resync}
          />
        )}

        {page === 'monitor' && (
          <MonitoringView
            state={state}
            feeds={feeds}
            connected={wsConnected}
            wsUrl={wsUrl}
          />
        )}

        {page === 'config' && (
          <ConfigEditor
            remoteConfig={config}
            wsConnected={wsConnected}
            onReloadConfig={refreshConfig}
            onSaveConfig={saveConfig}
            onDirtyChange={(dirty) => { configDirtyRef.current = dirty }}
          />
        )}
      </main>
    </div>
  )
}
