import { useCallback, useEffect, useRef, useState } from 'react'

const DIRS = { N: true, E: true, S: true, W: true }

export function resolveWsUrl() {
  const envUrl = import.meta.env.VITE_WS_URL || import.meta.env.VITE_API_URL
  if (envUrl && String(envUrl).trim()) {
    return String(envUrl).trim().replace(/^http/i, 'ws')
  }
  const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost'
  const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${host}:8765`
}

export function useBridge(customUrl) {
  const url = customUrl || resolveWsUrl()
  const [status, setStatus] = useState(null)
  const [config, setConfig] = useState(null)
  const [feeds, setFeeds] = useState({})
  const [wsConnected, setWsConnected] = useState(false)
  const [error, setError] = useState(null)

  const wsRef = useRef(null)
  const reconnectTimerRef = useRef(null)
  const reconnectDelayRef = useRef(1000)
  const pendingSavesRef = useRef(new Map())

  const sendJson = useCallback((obj) => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError('WebSocket belum terhubung ke Raspberry Pi')
      return false
    }
    ws.send(JSON.stringify(obj))
    return true
  }, [])

  useEffect(() => {
    let closed = false

    const rejectAllPending = (msg) => {
      for (const [, pending] of pendingSavesRef.current) {
        clearTimeout(pending.timer)
        pending.reject(new Error(msg))
      }
      pendingSavesRef.current.clear()
    }

    const connect = () => {
      if (closed) return
      const ws = new WebSocket(url)
      wsRef.current = ws

      ws.onopen = () => {
        setWsConnected(true)
        setError(null)
        reconnectDelayRef.current = 1000
        ws.send(JSON.stringify({ type: 'config-get' }))
      }

      ws.onerror = () => {
        ws.close()
      }

      ws.onclose = () => {
        setWsConnected(false)
        setStatus(null)
        wsRef.current = null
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

          if (m.type === 'state' && m.state) {
            setStatus(m.state)
            return
          }

          if (m.type === 'config' && m.config) {
            setConfig(m.config)
            return
          }

          if (m.type === 'config-save-result') {
            const reqId = m.request_id
            const pending = pendingSavesRef.current.get(reqId)
            if (m.ok && m.config) setConfig(m.config)
            if (pending) {
              clearTimeout(pending.timer)
              pendingSavesRef.current.delete(reqId)
              if (m.ok) {
                pending.resolve(m)
              } else {
                const detail = Array.isArray(m.errors) ? m.errors.join('; ') : (m.error || 'Validasi gagal di Raspi')
                pending.reject(new Error(detail))
              }
            }
            return
          }

          // Kompatibel dengan frame kamera YOLO (dir: N/E/S/W)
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
          /* abaikan frame rusak */
        }
      }
    }

    connect()
    return () => {
      closed = true
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
      rejectAllPending('Koneksi ditutup')
      wsRef.current?.close()
    }
  }, [url])

  const setMode = useCallback((mode) => {
    sendJson({ type: 'set-mode', mode })
  }, [sendJson])

  const setManualStream = useCallback((stream_id, color) => {
    sendJson({ type: 'manual-set', stream_id, color })
  }, [sendJson])

  const setManualAll = useCallback((color = 'RED') => {
    sendJson({ type: 'manual-all', color })
  }, [sendJson])

  const preempt = useCallback(() => {
    sendJson({ type: 'preempt' })
  }, [sendJson])

  const resync = useCallback(() => {
    sendJson({ type: 'resync' })
  }, [sendJson])

  const refreshConfig = useCallback(() => {
    sendJson({ type: 'config-get' })
  }, [sendJson])

  const saveConfig = useCallback((configBody) => {
    return new Promise((resolve, reject) => {
      const ws = wsRef.current
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error(`Tidak terhubung ke Raspi (${url})`))
        return
      }
      const request_id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const timer = setTimeout(() => {
        pendingSavesRef.current.delete(request_id)
        reject(new Error('Timeout menunggu konfirmasi simpan dari Raspberry Pi'))
      }, 10000)

      pendingSavesRef.current.set(request_id, { resolve, reject, timer })
      ws.send(JSON.stringify({ type: 'config-save', request_id, config: configBody }))
    })
  }, [url])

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
    preempt,
    resync,
    refreshConfig,
    saveConfig,
  }
}