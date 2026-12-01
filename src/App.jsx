import { useEffect, useReducer, useRef, useState } from 'react'
import {
  Activity, AlertTriangle, ArrowUp, Car, Cpu, CornerUpRight, MemoryStick,
  Radio, RotateCcw, ScrollText, Server, ShieldCheck, Siren, SlidersHorizontal,
  Thermometer, Timer, TrendingUp, Video, Wifi, WifiOff, ArrowLeft,
} from 'lucide-react'

const defaultHost = typeof window !== 'undefined' ? window.location.hostname : 'localhost'
const WS_URL = import.meta.env.VITE_WS_URL ?? `ws://${defaultHost}:8765`

/* ───────────── constants & helpers ───────────── */
const blank = (c = 'RED') => Object.fromEntries(Object.keys(DIRS).map((d) => [d, { straight: c, right: c }]))

const DIRS = {
  N: { name: 'North Bound', label: 'Utara', streams: [0, 1] },
  E: { name: 'East Bound', label: 'Timur', streams: [2, 3] },
  S: { name: 'South Bound', label: 'Selatan', streams: [4, 5] },
  W: { name: 'West Bound', label: 'Barat', streams: [6, 7] },
}

const STREAM_LIST = [
  { id: 0, dir: 'N', set: 'straight', name: 'Utara Lurus' },
  { id: 1, dir: 'N', set: 'right', name: 'Utara Kanan' },
  { id: 2, dir: 'E', set: 'straight', name: 'Timur Lurus' },
  { id: 3, dir: 'E', set: 'right', name: 'Timur Kanan' },
  { id: 4, dir: 'S', set: 'straight', name: 'Selatan Lurus' },
  { id: 5, dir: 'S', set: 'right', name: 'Selatan Kanan' },
  { id: 6, dir: 'W', set: 'straight', name: 'Barat Lurus' },
  { id: 7, dir: 'W', set: 'right', name: 'Barat Kanan' },
]

const TONE = {
  GREEN: { text: 'text-emerald-400', bg: 'bg-emerald-500/15', ring: 'ring-emerald-500/30', hex: '#34d399' },
  YELLOW: { text: 'text-amber-400', bg: 'bg-amber-500/15', ring: 'ring-amber-500/30', hex: '#fbbf24' },
  RED: { text: 'text-rose-400', bg: 'bg-rose-500/15', ring: 'ring-rose-500/30', hex: '#fb7185' },
}

const TREND = [12, 9, 14, 28, 46, 62, 58, 44, 39, 41, 47, 55, 63, 71, 66, 52]
const now = () => new Date().toLocaleTimeString('en-GB')

/* ───────────── fallback local state (saat WS belum connect) ───────────── */
function init() {
  return {
    fsm_state: 'OFFLINE',
    serial_connected: false,
    serial_port: '/dev/ttyUSB0',
    emergency: false,
    manual: false,
    active_streams: [],
    total: 10,
    left: 0,
    signals: blank('RED'),
    streams: Object.fromEntries(
      STREAM_LIST.map((s) => [
        String(s.id),
        { id: s.id, dir: s.dir, set: s.set, label: s.name, color: 'RED', command_byte: '0x00 (RED)', left: null, total: 10, queue: 0 },
      ])
    ),
    vehicles: { N: 0, E: 0, S: 0, W: 0 },
    cpu: 0,
    ram: 0,
    clock: now(),
    logs: [{ t: now(), kind: 'warn', msg: `Menunggu koneksi ke backend Python (${WS_URL})...` }],
  }
}

function reducer(s, a) {
  if (a.type === 'tick') return { ...s, clock: now() }
  if (a.type === 'emergency') return { ...s, emergency: !s.emergency }
  if (a.type === 'manual-toggle') return s.emergency ? s : { ...s, manual: !s.manual }
  if (a.type === 'manual-all') return { ...s, signals: blank('RED') }
  if (a.type === 'manual-set') {
    const { dir, set, color } = a
    return { ...s, signals: { ...s.signals, [dir]: { ...s.signals[dir], [set]: color } } }
  }
  return s
}

function lampStatus(s, dir) {
  const sig = s.signals?.[dir] ?? { straight: 'RED', right: 'RED' }
  const color =
    sig.straight === 'GREEN' || sig.right === 'GREEN'
      ? 'GREEN'
      : sig.straight === 'YELLOW' || sig.right === 'YELLOW'
        ? 'YELLOW'
        : 'RED'

  const dirStreams = DIRS[dir].streams.map((id) => s.streams?.[String(id)]).filter(Boolean)
  const activeStream = dirStreams.find((st) => st.color === 'GREEN' || st.color === 'YELLOW')
  return {
    color,
    straight: sig.straight,
    right: sig.right,
    dur: activeStream?.total ?? null,
    left: activeStream?.left ?? null,
    note: s.emergency ? 'Emergency all-red' : s.manual ? 'Manual override' : null,
  }
}

/* ───────────── WebSocket hook ───────────── */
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

/* ───────────── shared UI ───────────── */
const Card = ({ title, icon: Icon, right, className = '', children }) => (
  <section className={`flex flex-col rounded-2xl border border-[#232c36] bg-[#141a21] p-5 ${className}`}>
    <header className="mb-4 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-300">
        <Icon size={16} className="text-slate-500" />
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
  const cars = {
    N: { x: 128, y: 88, dx: 0, dy: -15, w: 10, h: 12 },
    S: { x: 182, y: 220, dx: 0, dy: 15, w: 10, h: 12 },
    E: { x: 222, y: 128, dx: 15, dy: 0, w: 12, h: 10 },
    W: { x: 76, y: 182, dx: -15, dy: 0, w: 12, h: 10 },
  }
  const heads = {
    N: { straight: [104, 104], right: [104, 84] },
    E: { straight: [216, 104], right: [236, 104] },
    S: { straight: [216, 216], right: [216, 236] },
    W: { straight: [104, 216], right: [84, 216] },
  }
  const labels = { N: [160, 16], E: [308, 164], S: [160, 316], W: [12, 164] }

  return (
    <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[380px]" role="img" aria-label="Intersection diagram">
      <rect x="0" y="120" width="320" height="80" fill="#1e262f" />
      <rect x="120" y="0" width="80" height="320" fill="#1e262f" />
      <g stroke="#3a4655" strokeWidth="2" strokeDasharray="10 8">
        <line x1="0" y1="160" x2="120" y2="160" /><line x1="200" y1="160" x2="320" y2="160" />
        <line x1="160" y1="0" x2="160" y2="120" /><line x1="160" y1="200" x2="160" y2="320" />
      </g>
      <g stroke="#e2e8f0" strokeWidth="3" opacity=".7">
        <line x1="122" y1="118" x2="158" y2="118" /><line x1="162" y1="202" x2="198" y2="202" />
        <line x1="202" y1="122" x2="202" y2="158" /><line x1="118" y1="162" x2="118" y2="198" />
      </g>
      {Object.keys(DIRS).map((d) => {
        const sig = state.signals?.[d] ?? { straight: 'RED', right: 'RED' }
        const c = cars[d]
        const [sx, sy] = heads[d].straight
        const [rx, ry] = heads[d].right
        const [lx, ly] = labels[d]
        const n = Math.min(state.vehicles?.[d] ?? 0, 5)
        return (
          <g key={d}>
            {Array.from({ length: n }).map((_, i) => (
              <rect key={i} x={c.x + c.dx * i} y={c.y + c.dy * i} width={c.w} height={c.h} rx="2" fill="#64748b" />
            ))}
            {/* Kepala lampu Lurus */}
            <circle cx={sx} cy={sy} r="10" fill={TONE[sig.straight].hex} opacity=".25" />
            <circle cx={sx} cy={sy} r="5.5" fill={TONE[sig.straight].hex} />
            {/* Kepala lampu Kanan */}
            <circle cx={rx} cy={ry} r="8" fill={TONE[sig.right].hex} opacity=".25" />
            <circle cx={rx} cy={ry} r="4.5" fill={TONE[sig.right].hex} />
            <text x={lx} y={ly} textAnchor="middle" dominantBaseline="middle" className="fill-slate-400 text-[13px] font-semibold">{d}</text>
          </g>
        )
      })}
    </svg>
  )
}

function ConstructionDiagram({ state }) {
  const stE = lampStatus(state, 'E')
  const stW = lampStatus(state, 'W')
  return (
    <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[380px]" role="img" aria-label="Construction diagram">
      <rect x="0" y="120" width="320" height="80" fill="#1e262f" />
      <line x1="0" y1="160" x2="320" y2="160" stroke="#3a4655" strokeWidth="2" strokeDasharray="10 8" />
      <rect x="120" y="122" width="80" height="36" rx="4" fill="#fbbf24" opacity="0.8" />
      <text x="160" y="140" textAnchor="middle" dominantBaseline="middle" className="fill-amber-900 text-[10px] font-bold">AREA KONSTRUKSI</text>
      <g>
        <circle cx="100" cy="180" r="12" fill={TONE[stE.color].hex} opacity=".22" />
        <circle cx="100" cy="180" r="6" fill={TONE[stE.color].hex} />
        <text x="100" y="210" textAnchor="middle" className="fill-slate-400 text-[12px] font-semibold">East (S2/S3)</text>
      </g>
      <g>
        <circle cx="220" cy="140" r="12" fill={TONE[stW.color].hex} opacity=".22" />
        <circle cx="220" cy="140" r="6" fill={TONE[stW.color].hex} />
        <text x="220" y="110" textAnchor="middle" className="fill-slate-400 text-[12px] font-semibold">West (S6/S7)</text>
      </g>
    </svg>
  )
}

function PhaseCard({ state }) {
  const activeIds = state.active_streams ?? []
  const activeLabels = activeIds.map((id) => `S${id} (${STREAM_LIST[id]?.name ?? ''})`).join(' + ')
  const total = Math.max(1, state.total || 10)
  const left = state.left ?? 0
  const elapsed = Math.min(100, Math.max(0, ((total - left) / total) * 100))

  const anyYellow = Object.values(state.streams ?? {}).some((st) => st.color === 'YELLOW')
  const badgeColor = state.emergency ? 'RED' : anyYellow ? 'YELLOW' : activeIds.length > 0 ? 'GREEN' : 'RED'

  if (state.emergency) {
    return (
      <Card title="Perintah ESP32 saat ini" icon={Timer} className="border-rose-500/40">
        <p className="font-display text-4xl font-bold text-rose-400">ALL RED (0x00)</p>
        <p className="mt-2 text-sm text-slate-400">Mode darurat aktif. Semua stream S0–S7 dikunci merah di ESP32.</p>
      </Card>
    )
  }
  if (state.manual) {
    return (
      <Card title="Perintah ESP32 saat ini" icon={Timer} className="border-amber-500/40">
        <p className="font-display text-4xl font-bold text-amber-400">MANUAL OVERRIDE</p>
        <p className="mt-2 text-sm text-slate-400">
          Stream hijau: {activeIds.length ? activeLabels : 'Tidak ada (Semua Merah)'}
        </p>
      </Card>
    )
  }
  return (
    <Card
      title="Perintah ESP32 saat ini"
      icon={Timer}
      right={<Badge color={badgeColor}>{anyYellow ? 'CLEARANCE' : state.fsm_state}</Badge>}
    >
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="font-display text-2xl font-bold leading-snug text-slate-100">
            {activeIds.length > 0 ? activeLabels : anyYellow ? 'Transisi Kuning / All-Red' : 'Menunggu fase'}
          </p>
          <p className="mt-2 text-xs text-slate-400">
            FSM: <span className="font-mono text-slate-300">{state.fsm_state}</span>
          </p>
        </div>
        <p className={`font-display text-6xl font-bold leading-none tabular-nums ${anyYellow ? TONE.YELLOW.text : TONE.GREEN.text}`}>
          {String(left).padStart(2, '0')}<span className="ml-1 text-xl text-slate-500">s</span>
        </p>
      </div>
      <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-[#232c36]">
        <div className="h-full rounded-full bg-emerald-400 transition-all duration-300 ease-linear" style={{ width: `${elapsed}%` }} />
      </div>
    </Card>
  )
}

function StreamMatrixCard({ state }) {
  return (
    <Card
      title="Status Realtime 8 Stream (Master → ESP32)"
      icon={Radio}
      right={<span className="font-mono text-xs text-slate-500">CMD_SET_STREAM (0x30)</span>}
    >
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
        {STREAM_LIST.map((item) => {
          const st = state.streams?.[String(item.id)] ?? { color: 'RED', command_byte: '0x00 (RED)', left: null, queue: 0 }
          const color = st.color || 'RED'
          return (
            <div
              key={item.id}
              className={`rounded-xl border p-3 transition ${
                color === 'GREEN'
                  ? 'border-emerald-500/40 bg-emerald-500/10'
                  : color === 'YELLOW'
                    ? 'border-amber-500/40 bg-amber-500/10'
                    : 'border-[#232c36] bg-[#10161c]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-slate-300">S{item.id}</span>
                <Badge color={color}>{color}</Badge>
              </div>
              <p className="mt-2 text-xs font-semibold text-slate-200">{item.name}</p>
              <p className="mt-1 font-mono text-[11px] text-slate-400">{st.command_byte}</p>
              <div className="mt-2 flex items-center justify-between border-t border-[#232c36] pt-1.5 text-[11px] text-slate-400">
                <span>PCU: <b className="text-slate-200">{st.queue ?? 0}</b></span>
                <span>{st.left != null ? `${st.left}s` : '-'}</span>
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

function HealthCard({ state, wsConnected }) {
  const hot = (state.cpu ?? 0) >= 70
  return (
    <Card title="System and hardware health" icon={Server} className="h-full">
      <div className="space-y-5">
        <div>
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="flex items-center gap-2 text-slate-400"><Thermometer size={15} />CPU temperature</span>
            <span className={`font-semibold tabular-nums ${hot ? 'text-amber-400' : 'text-slate-100'}`}>{(state.cpu ?? 0).toFixed(1)}°C</span>
          </div>
          <Meter value={state.cpu ?? 0} max={90} warn={70} />
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="flex items-center gap-2 text-slate-400"><MemoryStick size={15} />RAM usage</span>
            <span className="font-semibold tabular-nums text-slate-100">{(state.ram ?? 0).toFixed(1)}%</span>
          </div>
          <Meter value={state.ram ?? 0} />
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="flex items-center gap-2 text-slate-400"><Cpu size={15} />FSM State</span>
          <span className="font-mono text-xs font-semibold text-slate-100">{state.fsm_state}</span>
        </div>
      </div>
      <div className="mt-6 border-t border-[#232c36] pt-4">
        <p className="mb-3 text-sm font-semibold text-slate-300">Connections</p>
        <ul className="space-y-2.5 text-sm">
          <li className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-slate-300">
              {wsConnected ? <Wifi size={15} className="text-emerald-400" /> : <WifiOff size={15} className="text-rose-400" />}
              Python Master WS
            </span>
            <span className={wsConnected ? 'text-emerald-400' : 'text-rose-400'}>
              {wsConnected ? 'Online' : 'Offline'}
            </span>
          </li>
          <li className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-slate-300">
              {state.serial_connected ? <Wifi size={15} className="text-emerald-400" /> : <WifiOff size={15} className="text-amber-400" />}
              ESP32-S3 UART
            </span>
            <span className={state.serial_connected ? 'text-emerald-400' : 'text-amber-400'}>
              {state.serial_connected ? state.serial_port : 'Disconnected'}
            </span>
          </li>
        </ul>
      </div>
    </Card>
  )
}

function TrendCard() {
  const W = 520, H = 150, max = 80
  const pts = TREND.map((v, i) => [(i * W) / (TREND.length - 1), H - (v / max) * H])
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const peak = TREND.indexOf(Math.max(...TREND))
  return (
    <Card title="Traffic trend today" icon={TrendingUp} right={<span className="text-xs text-slate-500">Vehicles per hour</span>}>
      <svg viewBox={`0 0 ${W} ${H + 24}`} className="w-full" role="img" aria-label="Traffic volume line chart">
        <defs>
          <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#38bdf8" stopOpacity=".28" />
            <stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((g) => <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} stroke="#232c36" />)}
        <path d={`${line} L${W},${H} L0,${H} Z`} fill="url(#area)" />
        <path d={line} fill="none" stroke="#38bdf8" strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx={pts[peak][0]} cy={pts[peak][1]} r="5" fill="#0c1116" stroke="#38bdf8" strokeWidth="2.5" />
        <text x={pts[peak][0] - 8} y={pts[peak][1] - 10} textAnchor="end" className="fill-slate-300 text-[12px] font-semibold">Peak {TREND[peak]}</text>
        {TREND.map((_, i) => i % 3 === 0 && (
          <text key={i} x={pts[i][0]} y={H + 18} textAnchor={i === 0 ? 'start' : 'middle'} className="fill-slate-500 text-[11px]">{String(6 + i).padStart(2, '0')}:00</text>
        ))}
      </svg>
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

const LOG_ICON = {
  manual: { i: SlidersHorizontal, c: 'text-violet-400' },
  fsm: { i: Activity, c: 'text-sky-400' },
  net: { i: Wifi, c: 'text-emerald-400' },
  warn: { i: AlertTriangle, c: 'text-amber-400' },
  emg: { i: Siren, c: 'text-rose-400' },
}

function LogsCard({ logs = [] }) {
  return (
    <Card title="Recent controller & ESP32 logs" icon={ScrollText} className="h-full">
      <ul className="max-h-[230px] space-y-1 overflow-y-auto pr-1">
        {logs.slice(0, 12).map((l, i) => {
          const entry = LOG_ICON[l.kind] ?? LOG_ICON.fsm
          const Icon = entry.i
          return (
            <li key={`${l.t}-${i}`} className="flex items-start gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-[#1a222b]">
              <Icon size={15} className={`mt-0.5 shrink-0 ${entry.c}`} />
              <span className="text-slate-300">{l.msg}</span>
              <span className="ml-auto shrink-0 tabular-nums text-slate-500">{l.t}</span>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

const NAMA = { N: 'Utara', E: 'Timur', S: 'Selatan', W: 'Barat' }
const WARNA = { RED: 'merah', YELLOW: 'kuning', GREEN: 'hijau' }
const OPPOSITE = { N: 'S', S: 'N', E: 'W', W: 'E' }
const SETS = [
  { key: 'straight', label: 'Lurus', icon: ArrowUp },
  { key: 'right', label: 'Kanan', icon: CornerUpRight },
]

function conflicts(a, b) {
  if (a[0] === b[0]) return false
  if (OPPOSITE[a[0]] === b[0]) return a[1] !== b[1]
  return true
}

function SignalHead({ color, onPick, disabled, label, streamId, icon: Icon }) {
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
              key={c}
              type="button"
              disabled={btnDisabled}
              onClick={() => onPick(c)}
              title={isYellowBtn ? 'Kuning berjalan otomatis saat transisi Hijau ke Merah' : `Set S${streamId} ke ${c}`}
              aria-label={`${label}: ${WARNA[c]}`}
              aria-pressed={on}
              className={`h-8 w-8 rounded-full border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                btnDisabled ? 'cursor-not-allowed' : 'hover:scale-110'
              }`}
              style={{
                background: on ? TONE[c].hex : '#1a222b',
                borderColor: on ? TONE[c].hex : '#2b3540',
                boxShadow: on ? `0 0 14px ${TONE[c].hex}66` : 'none',
              }}
            />
          )
        })}
      </div>
      <span className="flex items-center gap-1 text-xs font-semibold text-slate-400"><Icon size={13} />{label}</span>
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

  const { manual, emergency } = state
  const editable = manual && !emergency

  const pick = (dir, set, color) => {
    if (color !== 'RED') {
      for (const d of Object.keys(DIRS)) {
        for (const { key, label } of SETS) {
          const other = state.signals?.[d]?.[key] ?? 'RED'
          if (other !== 'RED' && conflicts([dir, set], [d, key])) {
            const mine = SETS.find((x) => x.key === set).label
            setNotice(`Ditolak: ${NAMA[dir]} ${mine} tidak bisa ${WARNA[color]} karena ${NAMA[d]} ${label} masih ${WARNA[other]}. Merahkan dulu lampu yang bentrok.`)
            return
          }
        }
      }
    }
    setNotice(null)
    dispatch({ type: 'manual-set', dir, set, color })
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
            role="switch"
            aria-checked={manual}
            disabled={emergency}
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
        {emergency
          ? 'Emergency all-red aktif, kontrol manual dikunci.'
          : manual
            ? 'FSM adaptif dijeda. Klik lampu Merah atau Hijau untuk mengirim CMD_SET_STREAM ke ESP32 (Kuning berjalan otomatis saat pindah ke Merah).'
            : 'Menampilkan status lampu otomatis dari ESP32. Aktifkan mode manual untuk mengambil alih kontrol lampu.'}
      </p>
      {notice && (
        <p role="alert" className="mb-4 flex items-start gap-2 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300 ring-1 ring-rose-500/30">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />{notice}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Object.keys(DIRS).map((d) => {
          const [sStraight, sRight] = DIRS[d].streams
          const sig = state.signals?.[d] ?? { straight: 'RED', right: 'RED' }
          return (
            <div key={d} className="rounded-xl border border-[#232c36] bg-[#10161c] p-4">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-slate-100">{DIRS[d].name}</h3>
                <span className="font-mono text-xs text-slate-500">S{sStraight} / S{sRight}</span>
              </div>
              <div className="flex justify-around">
                <SignalHead
                  label="Lurus"
                  streamId={sStraight}
                  icon={ArrowUp}
                  color={sig.straight}
                  disabled={!editable}
                  onPick={(c) => pick(d, 'straight', c)}
                />
                <SignalHead
                  label="Kanan"
                  streamId={sRight}
                  icon={CornerUpRight}
                  color={sig.right}
                  disabled={!editable}
                  onPick={(c) => pick(d, 'right', c)}
                />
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
      <div className="flex flex-wrap items-center gap-3">
        {!wsConnected ? (
          <Badge color="RED">WS DISCONNECTED</Badge>
        ) : !state.serial_connected ? (
          <Badge color="YELLOW" pulse>ESP32 SERIAL OFFLINE</Badge>
        ) : state.emergency ? (
          <Badge color="RED" pulse>EMERGENCY ALL-RED</Badge>
        ) : state.manual ? (
          <Badge color="YELLOW">MANUAL OVERRIDE</Badge>
        ) : (
          <Badge color="GREEN">ESP32 ADAPTIVE LIVE</Badge>
        )}
        <span className="font-display text-2xl tabular-nums text-slate-300">{state.clock}</span>
      </div>
    </header>
  )
}

function Dashboard({ state, wsConnected, dispatch, open, layout, setLayout }) {
  return (
    <>
      <Header state={state} wsConnected={wsConnected} />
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

function BoxOverlay({ feed }) {
  const fs = feed.height * 0.035
  return (
    <svg viewBox={`0 0 ${feed.width} ${feed.height}`} preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full">
      {feed.boxes.map((b, i) => {
        const label = `${b.label ?? 'vehicle'}${b.conf != null ? ` ${Number(b.conf).toFixed(2)}` : ''}`
        const lw = label.length * fs * 0.6 + fs * 0.6
        return (
          <g key={i}>
            <rect x={b.x1} y={b.y1} width={b.x2 - b.x1} height={b.y2 - b.y1} fill="none" stroke="#34d399" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <rect x={b.x1} y={b.y1 - fs * 1.3} width={lw} height={fs * 1.3} fill="#34d399" opacity=".9" />
            <text x={b.x1 + fs * 0.3} y={b.y1 - fs * 0.35} fontSize={fs} fontWeight="700" fill="#0f172a">{label}</text>
          </g>
        )
      })}
    </svg>
  )
}

function CameraTile({ dir, state, feed, stale }) {
  const st = lampStatus(state, dir)
  const info = DIRS[dir]
  const live = !!feed && !stale
  const count = live ? feed.count : (state.vehicles?.[dir] ?? 0)

  return (
    <article className="group overflow-hidden rounded-2xl border border-[#232c36] bg-[#141a21]">
      <div className="relative aspect-video overflow-hidden bg-gradient-to-br from-[#10161c] to-[#1b242d]">
        {live && feed.image ? (
          <img src={feed.image} alt={`Camera feed ${dir}`} className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <img
            src={`/assets/cam-${dir.toLowerCase()}.png`}
            alt={`Camera feed ${dir}`}
            className="absolute inset-0 h-full w-full object-cover opacity-50 transition duration-1000 group-hover:scale-105"
          />
        )}
        {live && <BoxOverlay feed={feed} />}
        <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-md bg-rose-600 px-2 py-0.5 text-xs font-bold text-white shadow">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />LIVE
        </span>
        <span className="absolute right-3 top-3 rounded bg-black/40 px-1.5 py-0.5 text-xs tabular-nums text-slate-200 backdrop-blur-sm">
          {state.clock}
        </span>
      </div>

      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-xl font-bold text-slate-100">{info.name} <span className="text-slate-500">({info.label})</span></h3>
          <span className="font-mono text-xs text-slate-400">Streams S{info.streams[0]} & S{info.streams[1]}</span>
        </div>
        <p className="flex items-center gap-2 text-sm text-slate-300">
          <Car size={15} className="text-slate-500" />
          <b className="tabular-nums">{count}</b> vehicles detected
        </p>
        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300">
          <span>Lurus (S{info.streams[0]}): <Badge color={st.straight}>{st.straight}</Badge></span>
          <span>Kanan (S{info.streams[1]}): <Badge color={st.right}>{st.right}</Badge></span>
        </div>
      </div>
    </article>
  )
}

function Monitoring({ state, wsConnected, back, feeds }) {
  return (
    <>
      <Header
        state={state}
        wsConnected={wsConnected}
        right={
          <button onClick={back} className="flex items-center gap-2 rounded-lg border border-[#2b3540] bg-[#141a21] px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-[#1b232c] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
            <ArrowLeft size={16} />Back to dashboard
          </button>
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

export default function App() {
  const [local, dispatch] = useReducer(reducer, undefined, init)
  const [page, setPage] = useState('dashboard')
  const [layout, setLayout] = useState('intersection')
  const { feeds, connected, remote, send } = useBridge()

  const live = connected && remote
  const state = live ? { ...local, ...remote } : local
  const act = (a) => {
    if (live) {
      send(a)
    } else {
      dispatch(a)
    }
  }

  useEffect(() => {
    const id = setInterval(() => dispatch({ type: 'tick' }), 1000)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="min-h-screen bg-[#0c1116] p-4 font-sans text-slate-200 md:p-8">
      <div className="mx-auto max-w-[1400px]">
        {page === 'dashboard' ? (
          <Dashboard state={state} wsConnected={connected} dispatch={act} open={() => setPage('monitor')} layout={layout} setLayout={setLayout} />
        ) : (
          <Monitoring state={state} wsConnected={connected} back={() => setPage('dashboard')} feeds={feeds} />
        )}
      </div>
    </div>
  )
}