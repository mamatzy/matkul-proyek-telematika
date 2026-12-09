import { useCallback, useEffect, useRef, useState } from 'react'

const DIRS = { N: true, E: true, S: true, W: true }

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
  const reconnectDelayRef = useRef(1000)
  const pendingRef = useRef(new Map())

  const sendAction = useCallback((action, payload = {}) => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ action, ...payload }))
      return true
    }
    return false
  }, [])

  const fetchStatusHttp = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/status`)
      if (!res.ok) return
      const json = await res.json()
      const data = json.data ?? json
      if (data && Array.isArray(data.streams)) setStatus(data)
    } catch {
      /* abaikan saat offline */
    }
  }, [apiBase])

  const fetchConfig = useCallback(async () => {
    if (sendAction('GET_CONFIG')) return config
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
  }, [apiBase, config, sendAction])

  useEffect(() => {
    let closed = false
    let pollTimer = null

    const startPoll = () => {
      if (!pollTimer) pollTimer = setInterval(fetchStatusHttp, 1000)
    }
    const stopPoll = () => {
      if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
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
      const ws = new WebSocket(url)
      wsRef.current = ws

      ws.onopen = () => {
        setWsConnected(true)
        setError(null)
        stopPoll()
        reconnectDelayRef.current = 1000
        ws.send(JSON.stringify({ action: 'GET_CONFIG' }))
        ws.send(JSON.stringify({ action: 'GET_STATUS' }))
      }

      ws.onerror = () => {
        ws.close()
      }

      ws.onclose = () => {
        setWsConnected(false)
        wsRef.current = null
        startPoll()
        rejectAllPending('Koneksi WebSocket ke Raspberry Pi terputus')
        if (!closed) {
          const delay = reconnectDelayRef.current
          reconnectDelayRef.current = Math.min(delay * 2, 5000)
          reconnectTimerRef.current = setTimeout(connect, delay)
        }
      }

      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data)
          if (!m || typeof m !== 'object') return

          // Broadcast telemetry dari web_bridge.py (setiap 0.25s)
          if (m.type === 'telemetry' && Array.isArray(m.streams)) {
            setStatus(m)
            return
          }

          // Broadcast config terbaru
          if (m.type === 'config' && m.data) {
            setConfig(m.data)
            return
          }

          // Balasan langsung atas perintah action
          if (m.type === 'response') {
            if (m.action === 'GET_CONFIG' && m.ok && m.data) {
              setConfig(m.data)
            }
            if (m.action === 'GET_STATUS' && m.ok && m.data) {
              setStatus(m.data)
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

          // Feed kamera YOLO (jika dikirim lewat WS)
          if (m.dir && DIRS[m.dir]) {
            const boxes = Array.isArray(m.boxes) ? m.boxes : []
            setFeeds((prev) => ({
              ...prev,
              [m.dir]: {
                image: m.image
                  ? (m.image.startsWith('data:') ? m.image : `data:image/jpeg;base64,${m.image}`)
                  : null,
                width: m.width || 1280,
                height: m.height || 720,
                boxes,
                count: m.count ?? boxes.length,
                ts: Date.now(),
              },
            }))
          }
        } catch {
          /* abaikan pesan rusak */
        }
      }
    }

    fetchConfig()
    fetchStatusHttp()
    connect()

    return () => {
      closed = true
      stopPoll()
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
      rejectAllPending('Koneksi ditutup')
      wsRef.current?.close()
    }
  }, [url, fetchConfig, fetchStatusHttp])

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

    // Fallback HTTP POST /api/config jika WS sedang reconnect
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
    refreshConfig: fetchConfig,
    saveConfig,
  }
}