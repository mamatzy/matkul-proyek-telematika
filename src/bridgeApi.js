import { useEffect, useRef, useState } from 'react'

const API_BASE = '/api'

function wsUrl() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/ws`
}

export function useBridge() {
  const [status, setStatus] = useState(null)
  const [config, setConfig] = useState(null)
  const [wsConnected, setWsConnected] = useState(false)
  const [polling, setPolling] = useState(false)
  const [error, setError] = useState(null)

  const wsRef = useRef(null)
  const pollRef = useRef(null)
  const reconnectTimeoutRef = useRef(null)
  const reconnectDelayRef = useRef(1000)
  const isReconnectingRef = useRef(false)

  async function fetchStatus() {
    try {
      const res = await fetch(`${API_BASE}/status`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const payload = data.data ?? data
      if (payload && Array.isArray(payload.streams)) setStatus(payload)
      setError(null)
    } catch (e) {
      setError(e.message)
    }
  }

  function clearPoll() {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
    setPolling(false)
  }

  function startPoll() {
    clearPoll()
    pollRef.current = setInterval(fetchStatus, 500)
    setPolling(true)
  }

  function clearReconnect() {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current)
      reconnectTimeoutRef.current = null
    }
    reconnectDelayRef.current = 1000
    isReconnectingRef.current = false
  }

  function connectWS() {
    clearReconnect()
    const url = wsUrl()
    const ws = new WebSocket(url)
    wsRef.current = ws

    ws.onopen = () => {
      setWsConnected(true)
      clearPoll()
      reconnectDelayRef.current = 1000
      isReconnectingRef.current = false
    }

    ws.onclose = () => {
      setWsConnected(false)
      wsRef.current = null
      startPoll()
      if (!isReconnectingRef.current) scheduleReconnect()
    }

    ws.onerror = () => {
      setWsConnected(false)
      ws.close()
    }

    ws.onmessage = (e) => {
      try {
        let data = JSON.parse(e.data)
        data = data.data ?? data
        if (data && Array.isArray(data.streams)) setStatus(data)
      } catch {
        /* abaikan pesan rusak */
      }
    }
  }

  function scheduleReconnect() {
    isReconnectingRef.current = true
    reconnectTimeoutRef.current = setTimeout(() => {
      isReconnectingRef.current = false
      connectWS()
    }, reconnectDelayRef.current)
    reconnectDelayRef.current = Math.min(reconnectDelayRef.current * 2, 5000)
  }

  async function fetchConfig() {
    try {
      const res = await fetch(`${API_BASE}/config`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setConfig(data)
      return data
    } catch (e) {
      setError(e.message)
      return null
    }
  }

  useEffect(() => {
    fetchStatus()
    fetchConfig()
    connectWS()
    return () => {
      clearPoll()
      clearReconnect()
      if (wsRef.current) wsRef.current.close()
    }
  }, [])

  async function setMode(mode) {
    const res = await fetch(`${API_BASE}/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  }

  async function setManualStream(stream, color) {
    const res = await fetch(`${API_BASE}/manual/set`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stream, color }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  }

  async function setManualAll(color) {
    const res = await fetch(`${API_BASE}/manual/all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ color }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  }

  async function preempt() {
    const res = await fetch(`${API_BASE}/preempt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  }

  async function resync() {
    const res = await fetch(`${API_BASE}/resync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  }

  const refreshConfig = fetchConfig

  return {
    status,
    config,
    wsConnected,
    polling,
    error,
    setMode,
    setManualStream,
    setManualAll,
    preempt,
    resync,
    refreshConfig,
  }
}
