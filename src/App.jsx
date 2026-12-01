import { useEffect, useState } from 'react'
import ConfigEditor from './ConfigEditor.jsx'
import {
  BRIDGE_WS, DEFAULT_TELEMETRY, connectTelemetry, getStatus,
  setMode, setManualLamp, setManualAll, setManualBlink, triggerEmergency, triggerPreempt,
  resyncHardware, testLamps, setToastHandler,
} from './services/bridgeApi.js'

const TONE = { GREEN: { hex: '#34d399' }, YELLOW: { hex: '#fbbf24' }, RED: { hex: '#fb7185' }, OFF: { hex: '#64748b' } }

function useTelemetry() {
  const [telemetry, setTelemetry] = useState(null)
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    getStatus().then((r) => { if (r.ok && r.data) setTelemetry(r.data) })
    const conn = connectTelemetry(setTelemetry, setConnected)
    return () => conn.close()
  }, [])
  return { telemetry: telemetry || DEFAULT_TELEMETRY, connected }
}

export default function App() {
  const { telemetry, connected } = useTelemetry()
  const [toast, setToast] = useState(null)
  useEffect(() => { setToastHandler((m) => { setToast(m); setTimeout(() => setToast(null), 4000) }) }, [])
  const [page, setPage] = useState('dashboard')
  const [testOn, setTestOn] = useState(false)
  const [blinkOn, setBlinkOn] = useState(false)

  useEffect(() => { setStreams(telemetry.streams || []) }, [telemetry])

  const masterState = telemetry.master_state || 'OFFLINE'
  const streamsList = telemetry.streams || []
  const conflict = telemetry.conflict_matrix || []
  const health = telemetry.health || DEFAULT_TELEMETRY.health
  const logs = telemetry.logs || []

  // green-on-green conflict detection
  const greenStreams = streamsList.filter((s) => s.color === 'GREEN').map((s) => s.id)
  const hasConflict = greenStreams.some((a, i) => greenStreams.slice(i + 1).some((b) => conflict?.[a]?.[b] === 1))

  const manual = masterState === 'MANUAL'

  return (
    <div className="min-h-screen bg-[#0c1116] p-4 font-sans text-slate-200 md:p-8">
      <div className="mx-auto max-w-[1400px]">
        {toast && <div className="mb-4 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300 ring-1 ring-rose-500/30">{toast}</div>}
        {masterState === 'PREEMPTION' && (
          <div className="mb-4 flex items-center justify-between rounded-lg bg-amber-500/10 px-4 py-3 ring-1 ring-amber-500/30">
            <span className="text-amber-300 font-semibold">PREEMPTION active — {telemetry.clearance_remaining_sec}s clearance remaining</span>
            <button onClick={() => setMode('AUTO')} className="rounded bg-amber-500 px-3 py-1.5 text-sm font-bold text-slate-900">Resume AUTO</button>
          </div>
        )}
        {hasConflict && (
          <div className="mb-4 rounded-lg bg-rose-500/10 px-4 py-3 text-rose-300 ring-1 ring-rose-500/30">
            <strong>Green-on-Green Conflict Warning</strong> — two conflicting streams are both GREEN.
          </div>
        )}
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-bold text-slate-100">Location Node 01</h1>
            <p className="text-sm text-slate-500">Adaptive signal control, edge dashboard</p>
            <nav className="mt-2 flex flex-wrap gap-1">
              <button onClick={() => setPage('dashboard')} className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold ${page === 'dashboard' ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/30' : 'text-slate-400 hover:bg-[#1a222b]'}`}>Dashboard</button>
              <button onClick={() => setPage('config')} className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold ${page === 'config' ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/30' : 'text-slate-400 hover:bg-[#1a222b]'}`}>Konfigurasi</button>
              <button onClick={() => setPage('monitor')} className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold ${page === 'monitor' ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/30' : 'text-slate-400 hover:bg-[#1a222b]'}`}>Monitoring</button>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <span className={`rounded-md px-2 py-0.5 text-xs font-bold ring-1 ${masterState === 'AUTO' ? 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30' : masterState === 'MANUAL' ? 'bg-amber-500/15 text-amber-400 ring-amber-500/30' : 'bg-rose-500/15 text-rose-400 ring-rose-500/30'}`}>{masterState}</span>
            <span className={`text-xs ${connected ? 'text-emerald-400' : 'text-slate-500'}`}>{connected ? 'WS connected' : 'WS disconnected'}</span>
            <span className="font-display text-2xl tabular-nums text-slate-300">{new Date().toLocaleTimeString('en-GB')}</span>
          </div>
        </header>

        {page === 'dashboard' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-12">
              <div className="rounded-2xl border border-[#232c36] bg-[#141a21] p-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-300">Streams</h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {streamsList.map((s) => (
                    <div key={s.id} className="rounded-xl border border-[#232c36] bg-[#10161c] p-4">
                      <div className="mb-2 flex items-center justify-between">
                        <h3 className="font-semibold text-slate-200">{s.label} <span className="text-slate-500">(S{s.id})</span></h3>
                        <span className="text-xs text-slate-400">{s.lane_count ?? 1} lane</span>
                      </div>
                      <p className="text-sm text-slate-300">Vehicles: <b>{s.lane_count ? s.lane_count : 0}</b> · Queue: <b>{s.queue ?? 0}</b></p>
                      <p className="mt-2 text-sm">Status: <span style={{ color: TONE[s.color]?.hex || '#fff' }} className="font-bold">{s.color}</span></p>
                      <div className="mt-3 flex flex-wrap gap-1">
                        {['RED','YELLOW','GREEN','OFF'].map((c) => (
                          <button key={c} disabled={!manual} onClick={() => setManualLamp(s.id, c)}
                            className="rounded border border-[#2b3540] bg-[#1a222b] px-2 py-1 text-xs text-slate-200 disabled:opacity-40">{c}</button>
                        ))}
                      </div>
                    </div>
                  ))}
                  {streamsList.length === 0 && <p className="text-sm text-slate-500">Waiting for telemetry…</p>}
                </div>
              </div>
            </div>

            <div className="lg:col-span-4">
              <div className="rounded-2xl border border-[#232c36] bg-[#141a21] p-5 h-full">
                <h2 className="mb-3 text-sm font-semibold text-slate-300">System health</h2>
                <p className="text-sm text-slate-300">CPU temp: <b>{health.cpu_temp ?? '—'}°C</b></p>
                <p className="text-sm text-slate-300">RAM: <b>{health.ram_pct ?? '—'}%</b></p>
                <p className="text-sm text-slate-300">ESP32: <b>{health.esp32_online ? 'Online' : 'Offline'}</b></p>
              </div>
            </div>

            <div className="lg:col-span-8">
              <div className="rounded-2xl border border-[#232c36] bg-[#141a21] p-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-300">Quick actions</h2>
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => setMode('AUTO')} className="rounded bg-emerald-500/20 px-3 py-1.5 text-xs font-bold text-emerald-300">AUTO</button>
                  <button onClick={() => setMode('MANUAL')} className="rounded bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-300">MANUAL</button>
                  <button onClick={() => { setManualAll('RED') }} className="rounded bg-rose-500/20 px-3 py-1.5 text-xs font-bold text-rose-300">All RED</button>
                  <button onClick={() => { setManualAll('YELLOW') }} className="rounded bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-300">All YELLOW</button>
                  <button onClick={() => { setManualAll('OFF') }} className="rounded bg-slate-500/20 px-3 py-1.5 text-xs font-bold text-slate-300">All OFF</button>
                  <button onClick={() => { const en = !blinkOn; setBlinkOn(en); setManualBlink(en, streamsList.map(s=>s.id), 500) }} className="rounded bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-300">Blink {blinkOn?'ON':'OFF'}</button>
                  <button onClick={() => triggerEmergency()} className="rounded bg-rose-600 px-3 py-1.5 text-xs font-bold text-white">Emergency</button>
                  <button onClick={() => triggerPreempt(streamsList.map(s=>s.id), 30)} className="rounded bg-violet-500/20 px-3 py-1.5 text-xs font-bold text-violet-300">Preempt 30s</button>
                  <button onClick={() => resyncHardware()} className="rounded bg-slate-500/20 px-3 py-1.5 text-xs font-bold text-slate-300">Resync HW</button>
                  <button onClick={() => { const en = !testOn; setTestOn(en); testLamps(en, 500) }} className="rounded bg-slate-500/20 px-3 py-1.5 text-xs font-bold text-slate-300">Test Lamps {testOn?'ON':'OFF'}</button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-12">
              <div className="rounded-2xl border border-[#232c36] bg-[#141a21] p-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-300">Recent logs</h2>
                <ul className="max-h-[200px] space-y-1 overflow-y-auto">
                  {logs.slice(0, 20).map((l, i) => (
                    <li key={i} className="flex items-start gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-[#1a222b]">
                      <span className="text-slate-300">{l.message}</span>
                      <span className="ml-auto shrink-0 tabular-nums text-slate-500">{l.time}</span>
                    </li>
                  ))}
                  {logs.length === 0 && <li className="text-sm text-slate-500">No logs</li>}
                </ul>
              </div>
            </div>
          </div>
        )}

        {page === 'config' && <ConfigEditor state={{ emergency: false, manual, clock: new Date().toLocaleTimeString('en-GB') }} page={page} onNavigate={setPage} />}
        {page === 'monitor' && (
          <div className="rounded-2xl border border-[#232c36] bg-[#141a21] p-5">
            <button onClick={() => setPage('dashboard')} className="mb-3 rounded border border-[#2b3540] bg-[#1a222b] px-3 py-2 text-sm text-slate-200">Back</button>
            <p className="text-sm text-slate-400">Camera monitoring now driven by backend telemetry (streams). Bridge WS: {BRIDGE_WS}</p>
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              {streamsList.map((s) => (
                <div key={s.id} className="rounded-xl border border-[#232c36] bg-[#10161c] p-4">
                  <h3 className="font-semibold text-slate-200">{s.label}</h3>
                  <p className="text-sm text-slate-300">Color: {s.color} · Queue: {s.queue ?? 0}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
