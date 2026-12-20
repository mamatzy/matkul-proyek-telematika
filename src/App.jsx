import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle, Car, ChevronLeft, ChevronRight, LayoutDashboard,
  Menu, Moon, Play, RotateCcw, Server, Siren, SlidersHorizontal,
  Sun, Video, Wifi, WifiOff, X,
} from 'lucide-react'
import { useBridge } from './bridgeApi.js'
import ConfigEditor from './ConfigEditor.jsx'

/* ───────────── constants & state derivation ───────────── */

const SIGNAL_META = {
  GREEN: {
    label: 'GREEN',
    lamp: 'var(--sig-green-lamp)',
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
    lamp: 'var(--sig-red-lamp)',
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
const THEME_KEY = 'edge-console-theme'

const NAV_GROUPS = [
  {
    label: 'Operations',
    items: [
      { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
      { id: 'monitor', label: 'Camera Feeds', icon: Video },
    ],
  },
  {
    label: 'System',
    items: [
      { id: 'config', label: 'Configuration', icon: SlidersHorizontal },
    ],
  },
]

const PAGE_TITLES = {
  dashboard: 'Location Node 01',
  monitor: 'Camera Feeds',
  config: 'Configuration',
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

function StatusPill({ tone = 'OFF', children }) {
  const m = SIGNAL_META[tone] || SIGNAL_META.OFF
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-wide"
      style={{ backgroundColor: m.bg, color: m.text, borderColor: m.border }}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: m.lamp }}
      />
      {children}
    </span>
  )
}

function Panel({ title, right, className = '', children }) {
  return (
    <section className={`card-surface flex min-w-0 flex-col p-5 md:p-6 ${className}`}>
      {(title || right) && (
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && (
            <h2 className="text-base font-bold tracking-tight" style={{ color: 'var(--fg-strong)' }}>
              {title}
            </h2>
          )}
          {right}
        </header>
      )}
      {children}
    </section>
  )
}

function Meter({ value, max = 100, warn = 70, label }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100))
  const isWarn = value >= warn
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={max}
      className="h-2 w-full overflow-hidden rounded-full"
      style={{ backgroundColor: 'var(--surface-soft)' }}
    >
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{
          width: `${pct}%`,
          backgroundColor: isWarn ? 'var(--accent)' : 'var(--fg-muted)',
        }}
      />
    </div>
  )
}

function ModeBadge({ state }) {
  if (!state.connected) return <StatusPill tone="OFF">DISCONNECTED</StatusPill>
  if (state.emergency) return <StatusPill tone="RED">PREEMPTION</StatusPill>
  if (state.isFault) return <StatusPill tone="RED">FAULT</StatusPill>
  if (state.manual) return <StatusPill tone="YELLOW">MANUAL</StatusPill>
  return <StatusPill tone="GREEN">ADAPTIVE</StatusPill>
}

/* ───────────── intersection diagrams ───────────── */

function IntersectionDiagram({ state }) {
  const { laneGroups, signals, queues, connected } = state
  const N = laneGroups.length
  const cx = 160, cy = 160, hubR = 30, armLen = 122, stopDist = 70, lampR = 9

  if (!N) {
    return (
      <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[360px]" role="img" aria-label="Intersection diagram waiting for configuration">
        <text x="160" y="160" textAnchor="middle" dominantBaseline="central" style={{ fill: 'var(--fg-muted)', fontSize: 13 }}>
          {connected ? 'Waiting for configuration' : 'Disconnected: waiting for backend'}
        </text>
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[360px]" role="img" aria-label="Intersection signal and queue diagram">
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
                  <circle cx={hx} cy={hy} r={lampR + 2.5} style={{ fill: 'var(--lamp-housing)' }} />
                  <circle cx={hx} cy={hy} r={lampR - 0.5} style={{ fill: m.lamp }} />
                  <text
                    x={lx}
                    y={ly}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="11"
                    fontWeight="700"
                    style={{ fill: 'var(--fg-strong)' }}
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
    <svg viewBox="0 0 320 260" className="mx-auto w-full max-w-[360px]" role="img" aria-label="Single-lane construction zone diagram">
      <rect x="0" y="90" width="320" height="80" rx="6" style={{ fill: 'var(--road-fill)' }} />
      <line x1="0" y1="130" x2="320" y2="130" style={{ stroke: 'var(--road-dash)' }} strokeWidth="2" strokeDasharray="10 8" />
      <rect x="116" y="94" width="88" height="32" rx="4" style={{ fill: '#ffb74d', stroke: '#874b00' }} strokeWidth="1" />
      <text x="160" y="111" textAnchor="middle" dominantBaseline="middle" fontSize="9.5" fontWeight="700" fill="#2b1e00">
        WORK ZONE
      </text>

      <g>
        <circle cx="96" cy="150" r="10" style={{ fill: 'var(--lamp-housing)' }} />
        <circle cx="96" cy="150" r="7" style={{ fill: m0.lamp }} />
        <text x="96" y="190" textAnchor="middle" fontSize="12" fontWeight="700" style={{ fill: 'var(--fg-strong)' }}>
          {s0 != null ? `S${s0}` : 'Unassigned'}
        </text>
        {Array.from({ length: q0 }).map((_, i) => (
          <rect key={i} x={62 - i * 10} y="147" width="6" height="6" rx="1" style={{ fill: 'var(--queue-fill)' }} />
        ))}
      </g>

      <g>
        <circle cx="224" cy="110" r="10" style={{ fill: 'var(--lamp-housing)' }} />
        <circle cx="224" cy="110" r="7" style={{ fill: m1.lamp }} />
        <text x="224" y="72" textAnchor="middle" fontSize="12" fontWeight="700" style={{ fill: 'var(--fg-strong)' }}>
          {s1 != null ? `S${s1}` : 'Unassigned'}
        </text>
        {Array.from({ length: q1 }).map((_, i) => (
          <rect key={i} x={250 + i * 10} y="107" width="6" height="6" rx="1" style={{ fill: 'var(--queue-fill)' }} />
        ))}
      </g>
    </svg>
  )
}

/* ───────────── dashboard sections ───────────── */

function PhasePanel({ state, onResync }) {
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

  if (emergency) {
    return (
      <Panel title="Active Phase" right={<StatusPill tone="RED">ALL RED</StatusPill>}>
        <p className="text-4xl font-bold tracking-tight" style={{ color: 'var(--sig-red-fg)' }}>All red</p>
        <p className="mt-2 text-sm" style={{ color: 'var(--fg-muted)' }}>
          Preemption is active. Every signal head is holding red until you resume adaptive mode.
        </p>
      </Panel>
    )
  }

  if (isFault) {
    return (
      <Panel
        title="Active Phase"
        right={
          <button
            type="button"
            onClick={onResync}
            className="min-h-[44px] rounded-md border px-3 py-1.5 text-xs font-semibold transition sm:min-h-[36px]"
            style={{ backgroundColor: 'var(--sig-red-bg)', color: 'var(--sig-red-fg)', borderColor: 'var(--sig-red-border)' }}
          >
            Resync hardware
          </button>
        }
      >
        <p className="text-4xl font-bold tracking-tight" style={{ color: 'var(--sig-red-fg)' }}>Fault</p>
        <p className="mt-2 text-sm" style={{ color: 'var(--fg-muted)' }}>
          ESP32-S3 serial link is down or reported a fault. Run Resync hardware after checking the cable.
        </p>
      </Panel>
    )
  }

  if (manual) {
    return (
      <Panel title="Active Phase" right={<StatusPill tone="YELLOW">MANUAL</StatusPill>}>
        <p className="text-4xl font-bold tracking-tight" style={{ color: 'var(--sig-yellow-fg)' }}>Manual hold</p>
        <p className="mt-2 text-sm" style={{ color: 'var(--fg-muted)' }}>
          Adaptive FSM is paused. Currently lit: <strong style={{ color: 'var(--fg-strong)' }}>{activeLabel}</strong>
        </p>
      </Panel>
    )
  }

  if (!connected) {
    return (
      <Panel title="Active Phase" right={<StatusPill tone="OFF">OFFLINE</StatusPill>}>
        <p className="text-3xl font-bold tracking-tight" style={{ color: 'var(--fg-muted)' }}>Waiting for telemetry</p>
        <p className="mt-2 text-sm" style={{ color: 'var(--fg-muted)' }}>
          Connect the Master WebBridge service to view active signal phases and clearance timing.
        </p>
      </Panel>
    )
  }

  const progress = isTransitioning && peakRef.current ? Math.round((clearanceRemaining / peakRef.current) * 100) : 0
  const showSec = isTransitioning ? Math.ceil(clearanceRemaining) : (elapsed ?? 0)

  return (
    <Panel title="Active Phase" right={<StatusPill tone={greenStreams.length ? 'GREEN' : 'YELLOW'}>{activeLabel}</StatusPill>}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--fg-muted)' }}>
            {isTransitioning ? 'Clearance countdown' : `FSM state: ${master_state}`}
          </p>
          <p className="mt-1 text-3xl font-bold tracking-tight" style={{ color: 'var(--fg-strong)' }}>
            {activeLabel}
          </p>
        </div>
        <p
          className="font-mono text-5xl font-semibold leading-none tabular-nums md:text-6xl"
          style={{ color: isTransitioning ? 'var(--sig-yellow-fg)' : 'var(--sig-green-fg)' }}
        >
          {String(showSec).padStart(2, '0')}
          <span className="ml-1 text-xl font-normal" style={{ color: 'var(--fg-muted)' }}>s</span>
        </p>
      </div>
      {isTransitioning && (
        <div
          className="mt-5 h-2 overflow-hidden rounded-full"
          style={{ backgroundColor: 'var(--surface-soft)' }}
          role="progressbar"
          aria-label="Clearance transition progress"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="h-full rounded-full transition-all duration-300 ease-linear" style={{ width: `${progress}%`, backgroundColor: 'var(--accent)' }} />
        </div>
      )}
    </Panel>
  )
}

function EmergencyPanel({ emergency, connected, onToggle }) {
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
    <Panel title="Safety Override">
      <button
        type="button"
        disabled={!connected}
        onClick={handleClick}
        className="flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-lg px-4 py-3 text-base font-bold transition disabled:opacity-45"
        style={
          emergency
            ? { backgroundColor: 'var(--fg-strong)', color: 'var(--bg)' }
            : armed
              ? { backgroundColor: '#991b1b', color: '#ffffff' }
              : { backgroundColor: 'var(--sig-red)', color: '#ffffff' }
        }
      >
        {emergency ? (
          <><RotateCcw size={18} aria-hidden="true" />Resume adaptive control</>
        ) : armed ? (
          <><AlertTriangle size={18} aria-hidden="true" />Click again to force all-red</>
        ) : (
          <><Siren size={18} aria-hidden="true" />Trigger emergency all-red</>
        )}
      </button>
      <p className="mt-3 text-sm" style={{ color: 'var(--fg-muted)' }}>
        {!connected
          ? 'Locked while Master WebBridge is offline.'
          : emergency
            ? 'All signal heads are holding red. Resuming returns control to the adaptive FSM.'
            : armed
              ? 'Confirmation window open for 3 seconds.'
              : 'Requires two clicks to force every lamp to red immediately.'}
      </p>
    </Panel>
  )
}

function HealthPanel({ state }) {
  const { connected, cpu, ram, esp32Online } = state
  const showCpu = typeof cpu === 'number'
  const showRam = typeof ram === 'number'
  const hot = showCpu && cpu >= 70

  return (
    <Panel title="System & Link Health" className="h-full">
      {showCpu || showRam ? (
        <div className="space-y-5">
          {showCpu && (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-sm">
                <span style={{ color: 'var(--fg-muted)' }}>CPU temperature</span>
                <span className="font-mono font-semibold tabular-nums" style={{ color: hot ? 'var(--accent-text)' : 'var(--fg-strong)' }}>
                  {cpu.toFixed(1)} °C
                </span>
              </div>
              <Meter value={cpu} max={90} warn={70} label="CPU temperature" />
            </div>
          )}
          {showRam && (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-sm">
                <span style={{ color: 'var(--fg-muted)' }}>RAM usage</span>
                <span className="font-mono font-semibold tabular-nums" style={{ color: 'var(--fg-strong)' }}>
                  {ram.toFixed(1)}%
                </span>
              </div>
              <Meter value={ram} max={100} warn={80} label="RAM usage" />
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg px-3.5 py-3 text-sm" style={{ backgroundColor: 'var(--surface-soft)', color: 'var(--fg-muted)' }}>
          <p className="font-semibold" style={{ color: 'var(--fg-strong)' }}>No host metrics</p>
          <p className="mt-0.5">CPU temperature and RAM appear once telemetry packets arrive from the Raspberry Pi.</p>
        </div>
      )}

      <div className="mt-6 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--fg-muted)' }}>
          Connections
        </h3>
        <ul className="space-y-3 text-sm">
          <li className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2" style={{ color: 'var(--fg)' }}>
              {connected ? <Wifi size={15} aria-hidden="true" style={{ color: 'var(--sig-green)' }} /> : <WifiOff size={15} aria-hidden="true" style={{ color: 'var(--fg-muted)' }} />}
              Master WebBridge
            </span>
            <StatusPill tone={connected ? 'GREEN' : 'OFF'}>{connected ? 'Online' : 'Offline'}</StatusPill>
          </li>
          <li className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2" style={{ color: 'var(--fg)' }}>
              {esp32Online ? <Server size={15} aria-hidden="true" style={{ color: 'var(--sig-green)' }} /> : <Server size={15} aria-hidden="true" style={{ color: 'var(--sig-yellow)' }} />}
              ESP32-S3 serial
            </span>
            <StatusPill tone={esp32Online ? 'GREEN' : 'YELLOW'}>{esp32Online ? 'Online' : 'Offline'}</StatusPill>
          </li>
        </ul>
      </div>
    </Panel>
  )
}

function StreamTablePanel({ rows, connected }) {
  return (
    <Panel title="Active Stream Queues" className="h-full">
      <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border)' }}>
        <table className="min-w-full border-collapse text-left text-sm">
          <thead>
            <tr className="h-12" style={{ backgroundColor: 'var(--table-head-bg)', color: 'var(--table-head-fg)' }}>
              <th scope="col" className="px-4 text-xs font-semibold uppercase tracking-wider">Stream</th>
              <th scope="col" className="px-4 text-xs font-semibold uppercase tracking-wider">Lanes</th>
              <th scope="col" className="px-4 text-xs font-semibold uppercase tracking-wider">Lamp</th>
              <th scope="col" className="px-4 text-right text-xs font-semibold uppercase tracking-wider">Queue</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-sm" style={{ color: 'var(--fg-muted)' }}>
                  No active streams configured. Open Configuration to enable streams.
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => (
                <tr
                  key={row.id}
                  className="border-t"
                  style={{
                    borderColor: 'var(--border)',
                    backgroundColor: idx % 2 === 1 ? 'var(--table-stripe)' : 'transparent',
                  }}
                >
                  <td className="px-4 py-2.5 font-mono font-semibold" style={{ color: 'var(--fg-strong)' }}>
                    S{row.id}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums" style={{ color: 'var(--fg-muted)' }}>
                    {row.laneCount}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusPill tone={row.color}>{row.color}</StatusPill>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums" style={{ color: 'var(--fg-strong)' }}>
                    {connected ? Math.round(row.queue) : 'n/a'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs" style={{ color: 'var(--fg-muted)' }}>
        Live snapshots from backend telemetry. Historical traffic trends are not emitted by this node.
      </p>
    </Panel>
  )
}

function LogsPanel({ logs }) {
  return (
    <Panel title="Recent FSM Logs" className="h-full">
      {logs.length === 0 ? (
        <div className="rounded-lg px-4 py-6 text-center text-sm" style={{ backgroundColor: 'var(--surface-soft)', color: 'var(--fg-muted)' }}>
          No log entries received yet. Connect Master WebBridge to stream controller events.
        </div>
      ) : (
        <ul className="max-h-[280px] divide-y overflow-y-auto pr-1" style={{ borderColor: 'var(--border)' }}>
          {logs.slice(0, 12).map((l, i) => (
            <li
              key={`${l.t}-${i}`}
              className="flex items-start justify-between gap-3 py-2.5 text-sm"
              style={{ borderColor: 'var(--border)' }}
            >
              <span className="min-w-0 break-words" style={{ color: 'var(--fg)' }}>{l.msg}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums" style={{ color: 'var(--fg-muted)' }}>{l.t}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

/* ───────────── manual lamp control ───────────── */

function SignalHead({ color, onPick, disabled, label }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div
        className="flex flex-col gap-2 rounded-lg p-2"
        style={{ backgroundColor: 'var(--lamp-housing)' }}
      >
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
                borderColor: on ? '#ffffff' : 'transparent',
                opacity: disabled && !on ? 0.5 : 1,
              }}
            />
          )
        })}
      </div>
      <span className="font-mono text-xs font-semibold" style={{ color: 'var(--fg-strong)' }}>
        {label}
      </span>
    </div>
  )
}

function ManualPanel({ state, dispatch }) {
  const { manual, emergency, signals, laneGroups, connected } = state
  const editable = manual && !emergency && connected

  const pick = (sid, color) => {
    if (!editable) return
    dispatch({ type: 'manual-set', sid, color })
  }

  return (
    <Panel
      title="Manual Lamp Control (ESP32)"
      right={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => dispatch({ type: 'test-lamps' })}
            disabled={!editable}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-45 sm:min-h-[36px]"
            style={{ borderColor: 'var(--control-border)', color: 'var(--fg-strong)', backgroundColor: 'var(--surface-card)' }}
          >
            <Play size={13} aria-hidden="true" />
            Test lamps
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'manual-all', color: 'OFF' })}
            disabled={!editable}
            className="min-h-[44px] rounded-md border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-45 sm:min-h-[36px]"
            style={{ borderColor: 'var(--control-border)', color: 'var(--fg-strong)', backgroundColor: 'var(--surface-card)' }}
          >
            All off
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'manual-all', color: 'RED' })}
            disabled={!editable}
            className="min-h-[44px] rounded-md border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-45 sm:min-h-[36px]"
            style={{ borderColor: 'var(--control-border)', color: 'var(--fg-strong)', backgroundColor: 'var(--surface-card)' }}
          >
            All red
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={manual}
            disabled={emergency || !connected}
            onClick={() => dispatch({ type: 'manual-toggle' })}
            className={`min-h-[44px] rounded-md px-3.5 py-1.5 text-xs font-bold transition disabled:opacity-45 sm:min-h-[36px] ${manual ? '' : 'btn-primary'}`}
            style={
              manual
                ? { backgroundColor: 'var(--sig-yellow-bg)', color: 'var(--sig-yellow-fg)', border: '1px solid var(--sig-yellow-border)' }
                : undefined
            }
          >
            {manual ? 'Manual mode: ON' : 'Enable manual mode'}
          </button>
        </div>
      }
    >
      <p className="mb-4 text-sm" style={{ color: 'var(--fg-muted)' }}>
        {!connected
          ? 'Backend is disconnected. Manual control is locked until telemetry reconnects.'
          : emergency
            ? 'Preemption is active. Resume adaptive control before overriding individual lamps.'
            : manual
              ? 'Adaptive FSM is paused. Select a lamp circle to send CMD_MANUAL_SET, or click an active lamp to turn it OFF.'
              : 'Showing live lamp states from the ESP32-S3. Enable manual mode to override individual streams.'}
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {laneGroups.map((arm, i) => {
          const streams = Array.isArray(arm.streams) ? arm.streams : []
          const label = streams.length === 1 ? `Stream S${streams[0]}` : `Streams ${streams.map((s) => `S${s}`).join(' & ')}`
          return (
            <div
              key={i}
              className="rounded-lg p-4"
              style={{ backgroundColor: 'var(--surface-soft)' }}
            >
              <h3 className="text-sm font-bold" style={{ color: 'var(--fg-strong)' }}>{label}</h3>
              <div className="mt-3 flex justify-around gap-3">
                {streams.map((sid) => (
                  <SignalHead
                    key={sid}
                    label={`S${sid}`}
                    color={signals[sid] ?? 'OFF'}
                    disabled={!editable}
                    onPick={(c) => pick(sid, c)}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </Panel>
  )
}

/* ───────────── views ───────────── */

function DashboardView({ state, dispatch, openMonitor, layout, setLayout, onResync }) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Panel
          title="Intersection Map"
          className="lg:col-span-5 lg:row-span-2"
          right={
            <label className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--fg-muted)' }}>
              <span className="sr-only">Diagram layout</span>
              <select
                value={layout}
                onChange={(e) => setLayout(e.target.value)}
                className="min-h-[44px] rounded-md border px-2.5 py-1.5 text-xs font-semibold sm:min-h-[36px]"
                style={{
                  borderColor: 'var(--control-border)',
                  backgroundColor: 'var(--surface-card)',
                  color: 'var(--fg-strong)',
                }}
              >
                <option value="intersection">4-way intersection</option>
                <option value="construction">Construction zone</option>
              </select>
            </label>
          }
        >
          <button
            type="button"
            onClick={openMonitor}
            aria-label="Open camera feeds view"
            className="flex flex-1 flex-col items-center justify-center rounded-lg p-3 transition hover:opacity-95"
            style={{ backgroundColor: 'var(--surface-soft)' }}
          >
            {layout === 'intersection' ? <IntersectionDiagram state={state} /> : <ConstructionDiagram state={state} />}
            <span className="mt-3 text-xs font-semibold" style={{ color: 'var(--accent-text)' }}>
              Open camera feeds
            </span>
          </button>
        </Panel>

        <div className="lg:col-span-4">
          <PhasePanel state={state} onResync={onResync} />
        </div>

        <div className="lg:col-span-3 lg:row-span-2">
          <HealthPanel state={state} />
        </div>

        <div className="lg:col-span-4">
          <EmergencyPanel
            emergency={state.emergency}
            connected={state.connected}
            onToggle={() => dispatch({ type: 'emergency' })}
          />
        </div>
      </div>

      <ManualPanel state={state} dispatch={dispatch} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <StreamTablePanel rows={state.streamRows} connected={state.connected} />
        </div>
        <div className="lg:col-span-5">
          <LogsPanel logs={state.logs} />
        </div>
      </div>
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
    <article className="card-surface overflow-hidden">
      <div className="relative aspect-video overflow-hidden" style={{ backgroundColor: 'var(--surface-soft)' }}>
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
            <Video size={28} aria-hidden="true" style={{ color: 'var(--fg-muted)' }} />
            <p className="mt-2 text-sm font-semibold" style={{ color: 'var(--fg-strong)' }}>
              {down ? 'No camera snapshot' : 'Waiting for frame'}
            </p>
            <p className="mt-1 max-w-xs text-xs" style={{ color: 'var(--fg-muted)' }}>
              {down ? 'Connect Master WebBridge to receive snapshots for this approach.' : 'Bridge is online, waiting for the next image payload.'}
            </p>
          </div>
        )}

        <span
          className="absolute left-3 top-3 rounded-md px-2 py-0.5 text-xs font-bold tracking-wide"
          style={{
            backgroundColor: '#1a1612',
            color: down ? '#fde68a' : '#ffffff',
          }}
        >
          {down ? 'OFFLINE' : hasSnapshot ? 'SNAPSHOT' : 'WAITING'}
        </span>
        <span
          className="absolute right-3 top-3 rounded-md px-2 py-0.5 font-mono text-xs tabular-nums"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.78)', color: '#ffffff' }}
        >
          {feed?.captured_at || state.clock}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h3 className="text-base font-bold" style={{ color: 'var(--fg-strong)' }}>
            Camera {dir}{' '}
            <span className="font-mono text-sm font-medium" style={{ color: 'var(--fg-muted)' }}>
              {sid != null ? `S${sid}` : 'Unassigned'}
            </span>
          </h3>
          <p className="mt-1 flex items-center gap-1.5 text-sm" style={{ color: 'var(--fg-muted)' }}>
            <Car size={15} aria-hidden="true" />
            {down ? 'No vehicle count available' : <><strong className="font-mono tabular-nums" style={{ color: 'var(--fg-strong)' }}>{count}</strong> vehicles detected</>}
          </p>
        </div>
        <StatusPill tone={color}>{color}</StatusPill>
      </div>
    </article>
  )
}

function MonitoringView({ state, feeds, connected, wsUrl }) {
  return (
    <div className="space-y-4">
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-sm"
        style={{ backgroundColor: 'var(--surface-card)', borderColor: 'var(--border)' }}
      >
        <span style={{ color: 'var(--fg-muted)' }}>
          WebSocket bridge:{' '}
          <span className="font-mono" style={{ color: 'var(--fg-strong)' }}>{wsUrl}</span>
        </span>
        <StatusPill tone={connected ? 'GREEN' : 'OFF'}>
          {connected ? 'Connected' : 'Waiting for connection'}
        </StatusPill>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {DIRS.map((d) => (
          <CameraTile key={d} dir={d} state={state} feed={feeds[d]} />
        ))}
      </div>
    </div>
  )
}

/* ───────────── application shell (dark frosted chrome) ───────────── */

function SidebarContent({ page, collapsed, onSelect, onToggleCollapse, onCloseMobile, isMobile }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between gap-2 border-b px-4" style={{ borderColor: 'var(--shell-border)' }}>
        {(!collapsed || isMobile) && (
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-white">Edge Signal Console</p>
            <p className="truncate text-xs" style={{ color: 'var(--shell-fg-muted)' }}>Location Node 01</p>
          </div>
        )}
        {isMobile ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-white transition"
            style={{ backgroundColor: 'transparent' }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="mx-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-white transition hover:bg-white/10"
          >
            {collapsed ? <ChevronRight size={18} aria-hidden="true" /> : <ChevronLeft size={18} aria-hidden="true" />}
          </button>
        )}
      </div>

      <nav aria-label="Primary navigation" className="flex-1 space-y-5 overflow-y-auto p-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            {(!collapsed || isMobile) && (
              <p
                className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--shell-fg-muted)' }}
              >
                {group.label}
              </p>
            )}
            <ul className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon
                const active = page === item.id
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(item.id)}
                      aria-current={active ? 'page' : undefined}
                      aria-label={collapsed && !isMobile ? item.label : undefined}
                      title={collapsed && !isMobile ? item.label : undefined}
                      className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold transition sm:min-h-[40px] ${
                        collapsed && !isMobile ? 'justify-center px-0' : ''
                      } ${active ? '' : 'hover:bg-white/10'}`}
                      style={
                        active
                          ? { backgroundColor: 'var(--shell-nav-active-bg)', color: 'var(--shell-nav-active-fg)' }
                          : { color: 'var(--shell-fg-muted)' }
                      }
                    >
                      <Icon size={18} aria-hidden="true" className="shrink-0" />
                      {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>

      {(!collapsed || isMobile) && (
        <div className="border-t p-4 text-xs" style={{ borderColor: 'var(--shell-border)', color: 'var(--shell-fg-muted)' }}>
          <p className="font-semibold text-white">Raspberry Pi + ESP32-S3</p>
          <p className="mt-0.5">Adaptive intersection controller</p>
        </div>
      )}
    </div>
  )
}

/* ───────────── root app ───────────── */

export default function App() {
  const {
    wsUrl, status, config, feeds, wsConnected,
    setMode, setManualStream, setManualAll, testLamps, preempt, resync, refreshConfig, saveConfig,
  } = useBridge()

  const [page, setPage] = useState('dashboard')
  const [layout, setLayout] = useState('intersection')
  const [clock, setClock] = useState(now)
  const [theme, setTheme] = useState(readInitialTheme)
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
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
    <div className="flex min-h-dvh">
      {/* Desktop frosted sidebar (glass element #1) */}
      <aside
        className={`shell-glass sticky top-0 hidden h-dvh shrink-0 border-r transition-[width] duration-200 lg:block ${
          collapsed ? 'w-16' : 'w-64'
        }`}
        style={{ borderColor: 'var(--shell-border)' }}
      >
        <SidebarContent
          page={page}
          collapsed={collapsed}
          onSelect={navigate}
          onToggleCollapse={() => setCollapsed((c) => !c)}
          isMobile={false}
        />
      </aside>

      {/* Mobile navigation sheet */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => {
              setMobileOpen(false)
              menuBtnRef.current?.focus()
            }}
          />
          <aside
            className="shell-glass relative z-10 h-full w-64 max-w-[82vw] border-r"
            style={{ borderColor: 'var(--shell-border)' }}
          >
            <SidebarContent
              page={page}
              collapsed={false}
              onSelect={navigate}
              onCloseMobile={() => {
                setMobileOpen(false)
                menuBtnRef.current?.focus()
              }}
              isMobile
            />
          </aside>
        </div>
      )}

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Frosted top header (glass element #2) */}
        <header
          className="shell-glass sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b px-4 md:px-6"
          style={{ borderColor: 'var(--shell-border)' }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              className="flex min-h-[44px] items-center gap-2 rounded-md px-2.5 text-sm font-semibold text-white hover:bg-white/10 lg:hidden"
            >
              <Menu size={18} aria-hidden="true" />
              <span>Menu</span>
            </button>
            <h1 className="truncate text-lg font-bold tracking-tight text-white md:text-xl">
              {PAGE_TITLES[page] || 'Location Node 01'}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden sm:block">
              <ModeBadge state={state} />
            </div>
            <span className="hidden font-mono text-sm tabular-nums text-white md:inline" aria-label="Local node clock">
              {state.clock}
            </span>
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              aria-pressed={theme === 'dark'}
              className="flex h-11 w-11 items-center justify-center rounded-md text-white transition hover:bg-white/10 sm:h-9 sm:w-9"
            >
              {theme === 'light' ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
            </button>
          </div>
        </header>

        {/* Scrollable workspace */}
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 md:p-8">
          <div className="mb-4 flex items-center justify-between gap-2 sm:hidden">
            <ModeBadge state={state} />
            <span className="font-mono text-sm tabular-nums" style={{ color: 'var(--fg-muted)' }}>
              {state.clock}
            </span>
          </div>

          {page === 'dashboard' && (
            <DashboardView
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
    </div>
  )
}
