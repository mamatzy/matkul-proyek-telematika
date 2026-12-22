import { useCallback, useEffect, useRef, useState } from 'react'

const PORT_LABELS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
const DIRS = { N: true, NE: true, E: true, SE: true, S: true, SW: true, W: true, NW: true }

export function resolveWsUrl() {
  const envUrl = import.meta.env.VITE_WS_URL || import.meta.env.VITE_API_URL
  if (envUrl && String(envUrl).trim()) {
    let url = String(envUrl).trim().replace(/^http/i, 'ws')
    if (typeof window !== 'undefined' && window.location.protocol === 'https:') {
      url = url.replace(/^ws:\/\//i, 'wss://')
    }
    return url
  }
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost:8000'
  const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${host}/ws`
}

export function resolveApiBase() {
  const envApi = import.meta.env.VITE_API_URL
  if (envApi && String(envApi).trim()) {
    const clean = String(envApi).trim().replace(/^ws/i, 'http').replace(/\/ws\/?$/, '').replace(/\/$/, '')
    return clean.endsWith('/api') ? clean : `${clean}/api`
  }
  const envWs = import.meta.env.VITE_WS_URL
  if (envWs && String(envWs).trim()) {
    let clean = String(envWs).trim().replace(/^ws/i, 'http').replace(/\/ws\/?$/, '').replace(/\/$/, '')
    if (typeof window !== 'undefined' && window.location.protocol === 'https:') {
      clean = clean.replace(/^http:\/\//i, 'https://')
    }
    return `${clean}/api`
  }
  return '/api'
}

export function useBridge(customUrl) {
  const url = customUrl || resolveWsUrl()
  const apiBase = resolveApiBase()

  const [status, setStatus] = useState(null)
  const [config, setConfig] = useState(null)
  const [feeds, setFeeds] = useState({})
  const [wsConnected, setWsConnected] = useState(false)
  const [error, setError] = useState(null)

  const wsRef = useRef(null)
  const reconnectTimerRef = useRef(null)
  const reconnectDelayRef = useRef(1500)
  const pendingRef = useRef(new Map())
  const lastTelemetryTsRef = useRef(0)

  const sendAction = useCallback((action, payload = {}) => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ action, ...payload }))
      return true
    }
    return false
  }, [])

  const applyTelemetry = useCallback((data) => {
    if (!data || !Array.isArray(data.streams)) return
    const ts = Number(data.ts || 0)
    // Tolak paket telat/basi agar state & timer tidak pernah loncat mundur
    if (ts > 0 && ts < lastTelemetryTsRef.current) return
    if (ts > 0) lastTelemetryTsRef.current = ts
    setStatus(data)
  }, [])

  const mergeCameraSnapshot = useCallback((dir, m) => {
    if (!m || !m.image) return
    const posDir = Number.isInteger(m.pos) && m.pos >= 0 && m.pos < PORT_LABELS.length
      ? PORT_LABELS[m.pos]
      : null
    const resolvedDir = posDir || dir
    if (!DIRS[resolvedDir]) return
    const incomingRawTs = Number(m.ts || 0)
    const boxes = Array.isArray(m.boxes) ? m.boxes : []
    const imgSrc = m.image.startsWith('data:') ? m.image : `data:image/jpeg;base64,${m.image}`

    setFeeds((prev) => {
      const existing = prev[resolvedDir]
      if (existing && incomingRawTs > 0 && existing.rawTs && incomingRawTs < existing.rawTs) {
        return prev
      }
      return {
        ...prev,
        [resolvedDir]: {
          image: imgSrc,
          width: m.width || 640,
          height: m.height || 480,
          boxes,
          count: m.count ?? boxes.length,
          captured_at: m.captured_at || existing?.captured_at || null,
          rawTs: incomingRawTs || existing?.rawTs || 0,
        },
      }
    })
  }, [])

  const refreshConfig = useCallback(async () => {
    if (sendAction('GET_CONFIG')) return null
    try {
      const res = await fetch(`${apiBase}/config`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setConfig(data)
      return data
    } catch (e) {
      setError(e.message)
      return null
    }
  }, [apiBase, sendAction])

  useEffect(() => {
    let closed = false
    let pollTimer = null
    let pollAbort = null

    const stopPoll = () => {
      if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      if (pollAbort) {
        pollAbort.abort()
        pollAbort = null
      }
    }

    const fetchStatusOnce = async () => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return
      if (pollAbort) pollAbort.abort()
      pollAbort = new AbortController()
      try {
        const res = await fetch(`${apiBase}/status`, { signal: pollAbort.signal })
        if (!res.ok) return
        const json = await res.json()
        applyTelemetry(json.data ?? json)
      } catch {
        /* abaikan saat dibatalkan/offline */
      }
    }

    const fetchCamerasOnce = async () => {
      try {
        const res = await fetch(`${apiBase}/cameras`)
        if (!res.ok) return
        const json = await res.json()
        const snaps = json.data ?? {}
        if (!snaps || typeof snaps !== 'object') return
        for (const [dir, m] of Object.entries(snaps)) {
          mergeCameraSnapshot(dir, m)
        }
      } catch {
        /* abaikan saat offline */
      }
    }

    const startPoll = () => {
      if (!pollTimer) {
        pollTimer = setInterval(() => {
          fetchStatusOnce()
          fetchCamerasOnce()
        }, 1500)
      }
    }

    const rejectAllPending = (msg) => {
      for (const [, item] of pendingRef.current) {
        clearTimeout(item.timer)
        item.reject(new Error(msg))
      }
      pendingRef.current.clear()
    }

    const connect = () => {
      if (closed) return
      if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
        return
      }

      const ws = new WebSocket(url)
      wsRef.current = ws

      ws.onopen = () => {
        if (closed) {
          ws.close()
          return
        }
        setWsConnected(true)
        setError(null)
        stopPoll()
        reconnectDelayRef.current = 1500
      }

      ws.onerror = () => {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close()
        }
      }

      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null
        setWsConnected(false)
        rejectAllPending('Koneksi WebSocket ke Raspberry Pi terputus')
        if (!closed) {
          startPoll()
          const delay = reconnectDelayRef.current
          reconnectDelayRef.current = Math.min(delay * 2, 8000)
          reconnectTimerRef.current = setTimeout(connect, delay)
        }
      }

      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data)
          if (!m || typeof m !== 'object') return

          if (m.type === 'telemetry') {
            applyTelemetry(m)
            return
          }

          if (m.type === 'config' && m.data) {
            setConfig(m.data)
            return
          }

          if (m.type === 'response') {
            if (m.action === 'GET_CONFIG' && m.ok && m.data) {
              setConfig(m.data)
            }
            if (m.action === 'GET_STATUS' && m.ok && m.data) {
              applyTelemetry(m.data)
            }
            if (m.request_id && pendingRef.current.has(m.request_id)) {
              const item = pendingRef.current.get(m.request_id)
              clearTimeout(item.timer)
              pendingRef.current.delete(m.request_id)
              if (m.ok) {
                if (m.data) setConfig(m.data)
                item.resolve(m)
              } else {
                const errs = m.data?.errors
                const detail = Array.isArray(errs) ? errs.join('; ') : (m.message || 'Perintah ditolak')
                item.reject(new Error(detail))
              }
            }
            return
          }

          if ((m.dir && DIRS[m.dir]) || (Number.isInteger(m.pos) && m.pos >= 0 && m.pos < PORT_LABELS.length)) {
            mergeCameraSnapshot(m.dir, m)
          }
        } catch {
          /* abaikan pesan rusak */
        }
      }
    }

    // Ambil snapshot kamera & config awal sekali, lalu buka 1 koneksi WebSocket permanen
    fetchCamerasOnce()
    connect()

    return () => {
      closed = true
      stopPoll()
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
      rejectAllPending('Koneksi ditutup')
      if (wsRef.current) {
        const ws = wsRef.current
        wsRef.current = null
        ws.close()
      }
    }
  }, [url, apiBase, applyTelemetry, mergeCameraSnapshot])

  const setMode = useCallback(async (mode) => {
    if (sendAction('SET_MODE', { mode })) return
    await fetch(`${apiBase}/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    })
  }, [apiBase, sendAction])

  const setManualStream = useCallback(async (stream, color) => {
    if (sendAction('MANUAL_SET', { stream, color })) return
    await fetch(`${apiBase}/manual/set`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stream, color }),
    })
  }, [apiBase, sendAction])

  const setManualAll = useCallback(async (color) => {
    if (sendAction('MANUAL_ALL', { color })) return
    await fetch(`${apiBase}/manual/all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ color }),
    })
  }, [apiBase, sendAction])

  const testLamps = useCallback(async (enabled = true, step_ms = 500) => {
    if (sendAction('TEST_LAMPS', { enabled, step_ms })) return
    await fetch(`${apiBase}/hw/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled, step_ms }),
    })
  }, [apiBase, sendAction])

  const preempt = useCallback(async () => {
    if (sendAction('EMERGENCY_ALL_RED', {})) return
    await fetch(`${apiBase}/emergency`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
  }, [apiBase, sendAction])

  const resync = useCallback(async () => {
    if (sendAction('RESYNC_HW', {})) return
    await fetch(`${apiBase}/hw/resync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
  }, [apiBase, sendAction])

  const saveConfig = useCallback((configBody) => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      return new Promise((resolve, reject) => {
        const request_id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        const timer = setTimeout(() => {
          pendingRef.current.delete(request_id)
          reject(new Error('Timeout menunggu konfirmasi simpan dari Raspberry Pi'))
        }, 10000)

        pendingRef.current.set(request_id, { resolve, reject, timer })
        ws.send(JSON.stringify({ action: 'UPDATE_CONFIG', request_id, config: configBody }))
      })
    }

    return fetch(`${apiBase}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(configBody),
    }).then(async (res) => {
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const errs = data?.errors
        throw new Error(Array.isArray(errs) ? errs.join('; ') : (data?.error || `HTTP ${res.status}`))
      }
      setConfig(configBody)
      return data
    })
  }, [apiBase])

  return {
    wsUrl: url,
    status,
    config,
    feeds,
    wsConnected,
    error,
    setMode,
    setManualStream,
    setManualAll,
    testLamps,
    preempt,
    resync,
    refreshConfig,
    saveConfig,
  }
}