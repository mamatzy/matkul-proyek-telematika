import { useEffect, useRef, useState } from 'react'
import {
  Activity, AlertTriangle, ArrowLeft, Car, MemoryStick, RotateCcw,
  ScrollText, Server, ShieldCheck, Siren, SlidersHorizontal, Thermometer,
  Timer, Video, Wifi, WifiOff,
} from 'lucide-react'
import { useBridge } from './bridgeApi.js'
import ConfigEditor from './ConfigEditor.jsx'

/* ───────────── color map ───────────── */

const TONE = {
  GREEN: { text: 'text-emerald-400', bg: 'bg-emerald-500/15', ring: 'ring-emerald-500/30', hex: '#34d399' },
  YELLOW: { text: 'text-amber-400', bg: 'bg-amber-500/15', ring: 'ring-amber-500/30', hex: '#fbbf24' },
  RED: { text: 'text-rose-400', bg: 'bg-rose-500/15', ring: 'ring-rose-500/30', hex: '#fb7185' },
  OFF: { text: 'text-slate-500', bg: 'bg-slate-500/10', ring: 'ring-slate-500/20', hex: '#64748b' },
}

/* Fallback lane groups used only while `config` has not loaded. */
const DEFAULT_LANES = [
  { streams: [0], lane_count: 1 },
  { streams: [2], lane_count: 1 },
  { streams: [4], lane_count: 1 },
  { streams: [6], lane_count: 1 },
]

/* Kept only so `useCameraFeeds` (port 8765, off-limits) can validate `m.dir` keys.
   No direction/role/latency data is used for signal logic anywhere else. */
const DIRS = { N: {}, E: {}, S: {}, W: {} }
const CAM_POS = { N: 0, E: 1, S: 2, W: 3 }

const WS_URL = 'ws://localhost:8765'
const STALE_MS = 3000

function useBridge(url = WS_URL) {
  const [feeds, setFeeds] = useState({})
  const [connected, setConnected] = useState(false)
  const [remote, setRemote] = useState(null)
  const wsRef = useRef(null)

  useEffect(() => {
    let ws, retry
    let closed = false
    const connect = () => {
      ws = new WebSocket(url)
      wsRef.current = ws
      ws.onopen = () => setConnected(true)
      ws.onerror = () => ws.close()
      ws.onclose = () => {
        setConnected(false)
        setRemote(null)
        if (!closed) retry = setTimeout(connect, 2000)
      }
      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data)
          if (m.type === 'state') {
            setRemote(m.state)
            return
          }
          if (!m.dir || !DIRS[m.dir]) return
          const boxes = Array.isArray(m.boxes) ? m.boxes : []
          setFeeds((f) => ({
            ...f,
            [m.dir]: {
              image: m.image ? (m.image.startsWith('data:') ? m.image : `data:image/jpeg;base64,${m.image}`) : null,
              width: m.width || 1280,
              height: m.height || 720,
              boxes,
              count: m.count ?? boxes.length,
              ts: Date.now(),
            },
          }))
        } catch {
          /* abaikan frame rusak */
        }
      }
    }
    connect()
    return () => {
      closed = true
      clearTimeout(retry)
      ws?.close()
    }
  }, [url])

  const send = (obj) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(obj))
    }
  }
  return { feeds, connected, remote, send }
}

const now = () => new Date().toLocaleTimeString('en-GB')

/* ───────────── derive real-time state from useBridge() ───────────── */

function deriveState(status, config) {
  const connected = status != null
  const master_state = status?.master_state ?? null
  const health = status?.health ?? {}
  const streams = Array.isArray(status?.streams) ? status.streams : []
  const manual = master_state === 'MANUAL'
  const emergency = master_state === 'PREEMPTION'
  const isFault = master_state === 'FAULT' || health.esp32_online === false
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

  const laneGroups = config?.lanes && config.lanes.length ? config.lanes : DEFAULT_LANES

  const logs = (status?.logs || []).map((entry) => {
    const str = typeof entry === 'string' ? entry : String(entry?.msg ?? entry)
    const m = str.match(/^\[([^\]]+)\]\s*(.*)$/s)
    return { t: m ? m[1] : now(), msg: m ? m[2] : str, kind: 'fsm' }
  })

  return {
    connected,
    clock: now(),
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
    signals,
    queues,
    greenStreams,
    yellowStreams,
    logs,
  }
}

/* ───────────── shared UI ───────────── */

const Card = ({ title, icon: Icon, right, className = '', children }) => (
  <section className={`flex flex-col rounded-2xl border border-[#232c36] bg-[#141a21] p-5 ${className}`}>
    <header className="mb-4 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-300">
        {Icon && <Icon size={16} className="text-slate-500" />}
        {title}
      </h2>
      {right}
    </header>
    {children}
  </section>
)

const Badge = ({ color, children, pulse }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-bold ring-1 ${TONE[color].bg} ${TONE[color].text} ${TONE[color].ring} ${pulse ? 'animate-pulse' : ''}`}>
    <span className="h-1.5 w-1.5 rounded-full" style={{ background: TONE[color].hex }} />
    {children}
  </span>
)

const Meter = ({ value, max = 100, warn = 70 }) => (
  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#232c36]">
    <div
      className={`h-full rounded-full transition-all duration-700 ${value >= warn ? 'bg-amber-400' : 'bg-sky-400'}`}
      style={{ width: `${Math.min(100, (value / max) * 100)}%` }}
    />
  </div>
)

/* ───────────── dashboard cards ───────────── */
function IntersectionDiagram({ state }) {
  const { laneGroups, signals, queues, connected } = state
  const N = laneGroups.length
  const cx = 160, cy = 160, hubR = 30, armLen = 122, stopDist = 70, lampR = 9

  if (!N) {
    return (
      <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[380px]" role="img" aria-label="Intersection diagram">
        <text x="160" y="160" textAnchor="middle" dominantBaseline="central" className="fill-slate-500 text-[14px] leading-none">
          {connected ? 'Waiting for config…' : 'Disconnected — waiting for backend'}
        </text>
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[380px]" role="img" aria-label="Intersection diagram">
      <circle cx={cx} cy={cy} r={hubR} fill="#0c1116" stroke="#232c36" strokeWidth="1" />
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
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#1e262f" strokeWidth={roadW} strokeLinecap="round" />
            {Array.from({ length: laneCount - 1 }).map((_, k) => {
              const t = (k + 1) / laneCount
              const dx = px * roadW * (t - 0.5), dy = py * roadW * (t - 0.5)
              return (
                <line key={k} x1={x1 + dx} y1={y1 + dy} x2={x2 + dx} y2={y2 + dy} stroke="#3a4655" strokeWidth="1" strokeDasharray="4 4" />
              )
            })}
            <line x1={scx - px * roadW / 2} y1={scy - py * roadW / 2} x2={scx + px * roadW / 2} y2={scy + py * roadW / 2} stroke="#e2e8f0" strokeWidth="2" opacity=".8" />
            {streams.map((sid, k) => {
              const off = offsets[k] ?? 0
              const hx = scx + px * off, hy = scy + py * off
              const color = signals[sid] ?? 'OFF'
              const q = Math.min(Math.max(Math.round(queues[sid] ?? 0), 0), 5)
              const tone = TONE[color]
              const lx = hx - c * (lampR + 11), ly = hy - s * (lampR + 11)
              return (
                <g key={sid}>
                  {Array.from({ length: q }).map((_, m) => {
                    const bx = hx + c * (lampR + 6 + m * 9) + px * off
                    const by = hy + s * (lampR + 6 + m * 9) + py * off
                    return (
                      <rect key={m} x={bx - 3} y={by - 3} width={6} height={6} rx="1" fill="#64748b" />
                    )
                  })}
                  <g>
                    <circle cx={hx} cy={hy} r={lampR + 4} fill={tone.hex} opacity=".22" />
                    <circle cx={hx} cy={hy} r={lampR} fill={tone.hex} />
                  </g>
                  <text x={lx} y={ly} textAnchor="middle" dominantBaseline="central" fill="#e2e8f0" fontSize="11" fontWeight="700"
                    transform={`rotate(${-angleDeg}, ${lx}, ${ly})`}>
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
  const color0 = s0 != null ? signals[s0] : 'OFF'
  const color1 = s1 != null ? signals[s1] : 'OFF'
  const tone0 = TONE[color0]
  const tone1 = TONE[color1]
  const q0 = Math.min(Math.max(Math.round(queues[s0 ?? -1] ?? 0), 0), 4)
  const q1 = Math.min(Math.max(Math.round(queues[s1 ?? -1] ?? 0), 0), 4)

  return (
    <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[380px]" role="img" aria-label="Construction diagram">
      <rect x="0" y="120" width="320" height="80" fill="#1e262f" />
      <line x1="0" y1="160" x2="320" y2="160" stroke="#3a4655" strokeWidth="2" strokeDasharray="10 8" />
      <rect x="120" y="122" width="80" height="36" rx="4" fill="#fbbf24" opacity="0.8" />
      <text x="160" y="140" textAnchor="middle" dominantBaseline="middle" className="fill-amber-900 text-[10px] font-bold">AREA KONSTRUKSI</text>

      <g>
        <circle cx="100" cy="180" r="12" fill={tone0.hex} opacity=".22" />
        <circle cx="100" cy="180" r="6" fill={tone0.hex} />
        <text x="100" y="210" textAnchor="middle" className="fill-slate-400 text-[12px] font-semibold">S{s0 ?? '—'}</text>
        {Array.from({ length: q0 }).map((_, i) => (
          <rect key={i} x={60 - i * 10} y="172" width="6" height="6" rx="1" fill="#64748b" />
        ))}
      </g>

      <g>
        <circle cx="220" cy="140" r="12" fill={tone1.hex} opacity=".22" />
        <circle cx="220" cy="140" r="6" fill={tone1.hex} />
        <text x="220" y="110" textAnchor="middle" className="fill-slate-400 text-[12px] font-semibold">S{s1 ?? '—'}</text>
        {Array.from({ length: q1 }).map((_, i) => (
          <rect key={i} x={248 + i * 10} y="132" width="6" height="6" rx="1" fill="#64748b" />
        ))}
      </g>
    </svg>
  )
}

function PhaseCard({ state }) {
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
  } else {
    if (stopwatchRef.current.key !== null) stopwatchRef.current = { key: null, start: null }
  }

  const activeLabel = greenStreams.length ? greenStreams.map((s) => `S${s}`).join(' + ')
    : yellowStreams.length ? yellowStreams.map((s) => `S${s}`).join(' + ') : '—'

  if (emergency) {
    return (
      <Card title="Current active phase" icon={Timer} className="border-rose-500/40">
        <p className="font-display text-5xl font-bold text-rose-400">All red</p>
        <p className="mt-2 text-sm text-slate-400">PREEMPTION active. All lamps holding red.</p>
      </Card>
    )
  }
  if (isFault) {
    return (
      <Card title="Current active phase" icon={Timer} className="border-rose-500/40">
        <p className="font-display text-5xl font-bold text-rose-400">FAULT</p>
        <p className="mt-2 text-sm text-slate-400">Hardware fault; serial link down. Resync to recover.</p>
      </Card>
    )
  }
  if (manual) {
    return (
      <Card title="Perintah ESP32 saat ini" icon={Timer} className="border-amber-500/40">
        <p className="font-display text-4xl font-bold text-amber-400">MANUAL OVERRIDE</p>
        <p className="mt-2 text-sm text-slate-400">
          Stream hijau: {activeIds.length ? activeLabels : 'Tidak ada (Semua Merah)'}
        </p>
      </Card>
    )
  }
  if (!connected) {
    return (
      <Card title="Current active phase" icon={Timer} className="border-[#232c36]">
        <p className="font-display text-5xl font-bold text-slate-500">—</p>
        <p className="mt-2 text-sm text-slate-400">Waiting for backend telemetry.</p>
      </Card>
    )
  }

  const progress = isTransitioning && peakRef.current ? Math.round((clearanceRemaining / peakRef.current) * 100) : 0
  const showSec = isTransitioning ? Math.ceil(clearanceRemaining) : (elapsed != null ? elapsed : null)

  return (
    <Card title="Current active phase" icon={Timer} right={<Badge color={greenStreams.length ? 'GREEN' : 'YELLOW'}>{activeLabel}</Badge>}>
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="font-display text-4xl font-bold leading-none text-slate-100">{activeLabel}</p>
          <p className="mt-2 text-sm text-slate-400">State: {master_state}</p>
        </div>
        <p className={`font-display text-7xl font-bold leading-none tabular-nums ${isTransitioning ? TONE.YELLOW.text : TONE.GREEN.text}`}>
          {String(showSec != null ? showSec : 0).padStart(2, '0')}
          <span className="ml-1 text-2xl text-slate-500">s</span>
        </p>
      </div>
      {isTransitioning ? (
        <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-[#232c36]">
          <div className="h-full rounded-full bg-emerald-400 transition-all duration-1000 ease-linear" style={{ width: `${progress}%` }} />
        </div>
      ) : elapsed != null ? (
        <p className="mt-3 text-xs text-slate-500">Elapsed: {elapsed}s · green set {activeLabel}</p>
      ) : null}
    </Card>
  )
}

function HealthCard({ state }) {
  const { connected, cpu, ram, esp32Online } = state
  const showCpu = typeof cpu === 'number'
  const showRam = typeof ram === 'number'
  const hot = showCpu && cpu >= 70

  return (
    <Card title="System and hardware health" icon={Server} className="h-full">
      <div className="space-y-5">
        {showCpu && (
          <>
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 text-slate-400"><Thermometer size={15} />CPU temperature</span>
              <span className={`font-semibold tabular-nums ${hot ? 'text-amber-400' : 'text-slate-100'}`}>{cpu.toFixed(1)}°C</span>
            </div>
            <Meter value={cpu} max={90} warn={70} />
          </>
        )}
        {showRam && (
          <>
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 text-slate-400"><MemoryStick size={15} />RAM usage</span>
              <span className="font-semibold tabular-nums text-slate-100">{ram.toFixed(1)}%</span>
            </div>
            <Meter value={ram} />
          </>
        )}
      </div>
      <div className="mt-6 border-t border-[#232c36] pt-4">
        <p className="mb-3 text-sm font-semibold text-slate-300">Connections</p>
        <ul className="space-y-2.5 text-sm">
          <li className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-slate-300"><Wifi size={15} className={connected ? 'text-emerald-400' : 'text-slate-500'} />Master WebBridge</span>
            <span className={`tabular-nums ${connected ? 'text-emerald-400' : 'text-slate-500'}`}>{connected ? 'Online' : 'Offline'}</span>
          </li>
          <li className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-slate-300"><Wifi size={15} className={esp32Online ? 'text-emerald-400' : 'text-amber-400'} />ESP32-S3 serial link</span>
            <span className={`tabular-nums ${esp32Online ? 'text-emerald-400' : 'text-amber-400'}`}>{esp32Online ? 'Online' : 'Offline'}</span>
          </li>
        </ul>
      </div>
    </Card>
  )
}

function TrendCard() {
  return (
    <Card title="Traffic trend today">
      <div className="h-48 flex flex-col items-center justify-center text-center">
        <p className="text-sm text-slate-500">No data</p>
        <p className="text-xs text-slate-600 mt-1">No real-time trend source in backend telemetry.</p>
      </div>
    </Card>
  )
}

function ActionsCard({ emergency, onToggle }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(t)
  }, [armed])

  const click = () => {
    if (emergency) return onToggle()
    if (!armed) return setArmed(true)
    setArmed(false)
    onToggle()
  }
  return (
    <Card title="Quick actions" icon={Siren}>
      <button
        onClick={click}
        className={`flex w-full items-center justify-center gap-3 rounded-xl px-5 py-5 text-lg font-bold transition focus:outline-none focus-visible:ring-4 focus-visible:ring-rose-400/40 ${
          emergency
            ? 'bg-slate-100 text-slate-900 hover:bg-white'
            : armed
              ? 'animate-pulse bg-rose-500 text-white'
              : 'bg-rose-600 text-white hover:bg-rose-500'
        }`}
      >
        {emergency ? <><RotateCcw size={22} />Resume adaptive mode</> : armed ? <><AlertTriangle size={22} />Press again to confirm</> : <><Siren size={22} />Emergency all-red</>}
      </button>
      <p className="mt-3 text-sm text-slate-500">
        {emergency ? 'All lamps are red. Click to resume adaptive YOLO control.' : 'Forces every stream (S0–S7) to red on ESP32 immediately. Confirm within 3 seconds.'}
      </p>
    </Card>
  )
}

function LogsCard({ logs }) {
  return (
    <Card title="Recent controller & ESP32 logs" icon={ScrollText} className="h-full">
      <ul className="max-h-[230px] space-y-1 overflow-y-auto pr-1">
        {logs.slice(0, 7).map((l, i) => (
          <li key={`${l.t}-${i}`} className="flex items-start gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-[#1a222b]">
            <Activity size={15} className="mt-0.5 shrink-0 text-sky-400" />
            <span className="text-slate-300">{l.msg}</span>
            <span className="ml-auto shrink-0 tabular-nums text-slate-500">{l.t}</span>
          </li>
        ))}
        {logs.length === 0 && <li className="px-2 py-1.5 text-xs text-slate-500">No logs yet.</li>}
      </ul>
    </Card>
  )
}

/* ───────────── manual control ───────────── */

function SignalHead({ color, onPick, disabled, label }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <span className="font-mono text-[11px] font-bold text-slate-500">S{streamId}</span>
      <div className="flex flex-col gap-1.5 rounded-xl border border-[#232c36] bg-[#0c1116] p-2">
        {['RED', 'YELLOW', 'GREEN'].map((c) => {
          const on = color === c
          // ESP32 transisi YELLOW otomatis saat GREEN -> RED, jadi klik langsung hanya untuk RED & GREEN
          const isYellowBtn = c === 'YELLOW'
          const btnDisabled = disabled || isYellowBtn
          return (
            <button
              key={c} type="button" disabled={disabled} onClick={() => onPick(c)}
              aria-label={`${label}: ${c}`} aria-pressed={on}
              className={`h-8 w-8 rounded-full border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${disabled ? 'cursor-not-allowed' : 'hover:scale-110'}`}
              style={{
                background: on ? TONE[c].hex : '#1a222b',
                borderColor: on ? TONE[c].hex : '#2b3540',
                boxShadow: on ? `0 0 14px ${TONE[c].hex}66` : 'none',
              }}
            />
          )
        })}
      </div>
      <span className="flex items-center gap-1 text-xs font-semibold text-slate-400">{label}</span>
    </div>
  )
}

function ManualCard({ state, dispatch }) {
  const [notice, setNotice] = useState(null)
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(t)
  }, [notice])

  const { manual, emergency, signals, laneGroups, connected } = state
  const editable = manual && !emergency && connected

  const pick = (sid, color) => {
    if (!editable) return
    dispatch({ type: 'manual-set', sid, color })
  }

  return (
    <Card
      title="Kontrol lampu manual (Kirim ke ESP32)"
      icon={SlidersHorizontal}
      right={
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setNotice(null); dispatch({ type: 'manual-all' }) }}
            disabled={!editable}
            className="rounded-lg border border-[#2b3540] bg-[#1a222b] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-[#222c37] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Semua merah
          </button>
          <button
            role="switch" aria-checked={manual} disabled={emergency || !connected}
            onClick={() => { setNotice(null); dispatch({ type: 'manual-toggle' }) }}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
              manual ? 'bg-amber-400 text-slate-900' : 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
            }`}
          >
            {manual ? 'Mode manual aktif' : 'Aktifkan mode manual'}
          </button>
        </div>
      }
    >
      <p className="mb-4 text-sm text-slate-500">
        {!connected
          ? 'Backend terputus, kontrol manual dikunci.'
          : emergency
            ? 'PREEMPTION aktif, kontrol manual dikunci.'
            : manual
              ? 'FSM adaptif dijeda. Klik bulatan lampu untuk mengubah warna.'
              : 'Menampilkan status lampu otomatis. Aktifkan mode manual untuk mengubah lampu (FSM adaptif dijeda).'}
      </p>
      {notice && (
        <p role="alert" className="mb-4 flex items-start gap-2 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300 ring-1 ring-rose-500/30">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />{notice}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {laneGroups.map((arm, i) => {
          const streams = Array.isArray(arm.streams) ? arm.streams : []
          const label = streams.length === 1 ? `Stream S${streams[0]}` : `Stream ${streams.map((s) => `S${s}`).join(' & ')}`
          return (
            <div key={i} className="rounded-xl border border-[#232c36] bg-[#10161c] p-4">
              <h3 className="font-display text-lg font-bold text-slate-100">{label}</h3>
              <div className="mt-3 flex gap-3">
                {streams.map((sid) => (
                  <SignalHead
                    key={sid} label={`S${sid}`} color={signals[sid] ?? 'OFF'}
                    disabled={!editable} onPick={(c) => pick(sid, c)} />
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

/* ───────────── pages ───────────── */
function Header({ state, wsConnected, right }) {
  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        {right}
        <div>
          <h1 className="font-display text-3xl font-bold text-slate-100">Location Node 01</h1>
          <p className="text-sm text-slate-500">Adaptive signal control, edge dashboard</p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        {!state.connected ? <Badge color="OFF" pulse>DISCONNECTED</Badge>
          : state.emergency ? <Badge color="RED" pulse>PREEMPTION</Badge>
          : state.isFault ? <Badge color="RED">FAULT</Badge>
          : state.manual ? <Badge color="YELLOW">MANUAL OVERRIDE</Badge>
          : <Badge color="GREEN">ADAPTIVE MODE</Badge>}
        <span className="font-display text-2xl tabular-nums text-slate-300">{state.clock}</span>
      </div>
    </header>
  )
}

function Dashboard({ state, dispatch, open, layout, setLayout, onConfig }) {
  return (
    <>
      <Header state={state} right={
        <button onClick={onConfig} className="flex items-center gap-2 rounded-lg bg-sky-500/20 px-3 py-1.5 text-sm font-semibold text-sky-300 ring-1 ring-sky-500/30">
          <SlidersHorizontal size={16} />Konfigurasi
        </button>
      } />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card
          title="Intersection map"
          icon={ShieldCheck}
          className="lg:col-span-5 lg:row-span-2"
          right={
            <div className="flex items-center gap-2">
              <select
                value={layout}
                onChange={(e) => {
                  e.stopPropagation()
                  setLayout(e.target.value)
                }}
                className="cursor-pointer rounded-md border border-[#2b3540] bg-[#1a222b] px-2 py-1.5 text-xs font-semibold text-slate-300 outline-none transition focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
              >
                <option value="intersection">4 Persimpangan</option>
                <option value="construction">Jalan Konstruksi</option>
              </select>
              <span className="hidden items-center gap-1.5 rounded-md bg-sky-500/10 px-2 py-1.5 text-xs font-semibold text-sky-300 sm:flex">
                <Video size={13} />Live cameras
              </span>
            </div>
          }
        >
          <button
            onClick={open}
            aria-label="Open live monitoring"
            className="group relative flex flex-1 items-center justify-center overflow-hidden rounded-xl border border-transparent p-2 transition hover:border-sky-500/40 hover:bg-[#10161c] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {layout === 'intersection' ? <IntersectionDiagram state={state} /> : <ConstructionDiagram state={state} />}
          </button>
        </Card>
        <div className="lg:col-span-4"><PhaseCard state={state} /></div>
        <div className="lg:col-span-3 lg:row-span-2"><HealthCard state={state} wsConnected={wsConnected} /></div>
        <div className="lg:col-span-4"><ActionsCard emergency={state.emergency} onToggle={() => dispatch({ type: 'emergency' })} /></div>
        <div className="lg:col-span-12"><StreamMatrixCard state={state} /></div>
        <div className="lg:col-span-12"><ManualCard state={state} dispatch={dispatch} /></div>
        <div className="lg:col-span-7"><TrendCard /></div>
        <div className="lg:col-span-5"><LogsCard logs={state.logs} /></div>
      </div>
    </>
  )
}

/* ───────────── camera monitoring ───────────── */

function CameraTile({ dir, state, feed, stale }) {
  const { signals, queues, connected, laneGroups } = state
  const pos = CAM_POS[dir]
  const arm = laneGroups?.[pos]
  const sid = arm?.streams?.[0]
  const color = sid != null ? (signals[sid] ?? 'OFF') : 'OFF'
  const queue = sid != null ? queues[sid] : 0
  const live = !!feed && !stale
  const count = live ? feed.count : (connected ? Math.floor(queue) : 0)
  const down = !live && !connected

  return (
    <article className="group overflow-hidden rounded-2xl border border-[#232c36] bg-[#141a21]">
      <div className="relative aspect-video overflow-hidden bg-gradient-to-br from-[#10161c] to-[#1b242d]">
        {live && feed.image ? (
          <img src={feed.image} alt={`Camera feed ${dir}`} className="absolute inset-0 h-full w-full object-cover" />
        ) : null}

        {!live && (
          <div className="absolute inset-0 opacity-30 [background-image:linear-gradient(#2a3541_1px,transparent_1px),linear-gradient(90deg,#2a3541_1px,transparent_1px)] [background-size:32px_32px]" />
        )}

        <span className={`absolute left-3 top-3 flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-bold shadow ${down ? 'bg-amber-500/90 text-slate-900' : 'bg-rose-600 text-white'}`}>
          <span className={`h-1.5 w-1.5 rounded-full bg-current ${down ? '' : 'animate-pulse'}`} />{down ? 'OFFLINE' : 'LIVE'}
        </span>
        <span className="absolute right-3 top-3 rounded bg-black/40 px-1.5 py-0.5 text-xs tabular-nums text-slate-200 backdrop-blur-sm">
          {state.clock}
        </span>
      </div>

      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-xl font-bold text-slate-100">Camera {dir} <span className="text-slate-500">S{sid ?? '—'}</span></h3>
          <span className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold ${down ? 'bg-amber-500/15 text-amber-300' : 'bg-emerald-500/10 text-emerald-300'}`}>
            {down ? <WifiOff size={13} /> : <Wifi size={13} />}
            {down ? 'No signal' : sid != null ? `Stream S${sid}` : 'No stream configured'}
          </span>
        </div>
        <p className="flex items-center gap-2 text-sm text-slate-300">
          <Car size={15} className="text-slate-500" />
          {down ? <>No data</> : <><b className="tabular-nums">{count}</b> vehicles detected</>}
        </p>
        <p className="flex items-center gap-2 text-sm text-slate-300">
          Lamp: <Badge color={color}>{color}</Badge>
        </p>
      </div>
    </article>
  )
}

function Monitoring({ state, back, feeds, connected, onConfig }) {
  return (
    <>
      <Header
        state={state}
        wsConnected={wsConnected}
        right={
          <div className="flex items-center gap-2">
            <button onClick={back} className="flex items-center gap-2 rounded-lg border border-[#2b3540] bg-[#141a21] px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-[#1b232c] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
              <ArrowLeft size={16} />Back to dashboard
            </button>
            <button onClick={onConfig} className="flex items-center gap-2 rounded-lg bg-sky-500/20 px-3 py-1.5 text-sm font-semibold text-sky-300 ring-1 ring-sky-500/30">
              <SlidersHorizontal size={16} />Konfigurasi
            </button>
          </div>
        }
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {Object.keys(DIRS).map((d) => {
          const feed = feeds[d]
          const stale = feed ? Date.now() - feed.ts > STALE_MS : false
          return <CameraTile key={d} dir={d} state={state} feed={feed} stale={stale} />
        })}
      </div>
    </>
  )
}

/* ───────────── app ───────────── */

export default function App() {
  const { status, config, setMode, setManualStream, setManualAll, preempt, resync, refreshConfig } = useBridge()
  const [page, setPage] = useState('dashboard')
  const [layout, setLayout] = useState('intersection')
  const { feeds, connected: cameraConnected } = useCameraFeeds()

  const state = deriveState(status, config)

  const dispatch = (action) => {
    if (action.type === 'emergency') {
      if (state.emergency) { resync() } else { preempt() }
    } else if (action.type === 'manual-toggle') {
      setMode(state.manual ? 'AUTO' : 'MANUAL')
    } else if (action.type === 'manual-set') {
      setManualStream(action.sid, action.color)
    } else if (action.type === 'manual-all') {
      setManualAll('RED')
    }
  }

  const pageContent = page === 'dashboard'
    ? <Dashboard state={state} dispatch={dispatch} open={() => setPage('monitor')} layout={layout} setLayout={setLayout} onConfig={() => setPage('config')} />
    : page === 'monitor'
    ? <Monitoring state={state} back={() => setPage('dashboard')} feeds={feeds} connected={cameraConnected} onConfig={() => setPage('config')} />
    : <ConfigEditor state={state} page={page} onNavigate={setPage} onConfigSaved={() => refreshConfig()} />

  return (
    <div className="min-h-screen bg-[#0c1116] p-4 font-sans text-slate-200 md:p-8">
      <div className="mx-auto max-w-[1400px]">
        {pageContent}
      </div>
    </div>
  )
}
