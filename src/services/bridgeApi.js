const HTTP_ENV = import.meta.env.VITE_BRIDGE_HTTP_URL
const WS_ENV = import.meta.env.VITE_BRIDGE_WS_URL

function resolveHttp() {
  if (HTTP_ENV) return HTTP_ENV.replace(/\/$/, '')
  if (typeof window !== 'undefined' && window.location.port === '8000') return window.location.origin
  return 'http://127.0.0.1:8000'
}

function resolveWs() {
  if (WS_ENV) return WS_ENV
  if (typeof window !== 'undefined' && window.location.port === '8000') return `ws://${window.location.host}/ws`
  return 'ws://127.0.0.1:8000/ws'
}

export const BRIDGE_HTTP = resolveHttp()
export const BRIDGE_WS = resolveWs()

export const DEFAULT_TELEMETRY = {
  master_state: 'OFFLINE',
  is_transitioning: false,
  clearance_remaining_sec: 0,
  streams: [],
  conflict_matrix: [],
  health: { cpu_temp: null, ram_pct: null, esp32_online: false },
  logs: [],
}

let toastFn = null
export function setToastHandler(fn) { toastFn = fn }
function toast(msg) { if (toastFn) toastFn(msg) }

async function rest(path, method = 'GET', body) {
  try {
    const res = await fetch(`${BRIDGE_HTTP}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch { data = text }
    const payload = (data && (data.data ?? data)) ?? data
    const ok = res.ok && (data?.ok !== false)
    const message = (data && data.message) || (res.ok ? 'OK' : `HTTP ${res.status}`)
    if (!ok) toast(message)
    return { ok, message, data: payload }
  } catch (e) {
    const message = e?.message || 'Network error'
    toast(message)
    return { ok: false, message, data: null }
  }
}

export const setMode = (mode) => rest('/api/mode', 'POST', { mode })
export const setManualLamp = (stream, color) => rest('/api/manual/set', 'POST', { stream, color })
export const setManualBatch = (items) => rest('/api/manual/batch', 'POST', { items })
export const setManualAll = (color) => rest('/api/manual/all', 'POST', { color })
export const setManualBlink = (enabled, streams, intervalMs = 500) => rest('/api/manual/blink', 'POST', { enabled, streams, interval_ms: intervalMs })
export const triggerEmergency = () => rest('/api/emergency', 'POST', {})
export const triggerPreempt = (streams, durationSec = 30) => rest('/api/preempt', 'POST', { streams, duration_sec: durationSec })
export const getConfig = () => rest('/api/config', 'GET')
export const saveConfig = (configObj) => rest('/api/config', 'POST', { config: configObj })
export const resyncHardware = () => rest('/api/hw/resync', 'POST', {})
export const testLamps = (enabled, stepMs = 500) => rest('/api/hw/test', 'POST', { enabled, step_ms: stepMs })
export const getStatus = () => rest('/api/status', 'GET')

export function connectTelemetry(onMessage, onStatus) {
  let ws = null
  let closed = false
  let timer = null
  const connect = () => {
    if (closed) return
    try {
      ws = new WebSocket(BRIDGE_WS)
    } catch { schedule(); return }
    ws.onopen = () => onStatus(true)
    ws.onclose = () => { onStatus(false); schedule() }
    ws.onerror = () => { try { ws.close() } catch {} }
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data)
        if (msg?.type !== 'telemetry') return
        const payload = msg.data ?? msg
        onMessage(payload)
      } catch {}
    }
  }
  const schedule = () => {
    if (closed) return
    clearTimeout(timer)
    timer = setTimeout(connect, 2000)
  }
  connect()
  return { close() { closed = true; clearTimeout(timer); try { ws?.close() } catch {} } }
}
