const BUNDLED_MODULES = import.meta.glob('../templates/*.json', { eager: true })

function getBundledTemplates() {
  return Object.entries(BUNDLED_MODULES)
    .map(([filePath, mod]) => {
      const name = filePath.split('/').pop()
      const data = mod?.default ?? mod
      if (!name || !data || typeof data !== 'object' || Array.isArray(data)) {
        return { name: name || filePath, valid: false, error: 'Invalid JSON file.', data: null }
      }
      const activeStreams = new Set()
      if (Array.isArray(data.lanes)) {
        for (const lane of data.lanes) {
          if (lane && Array.isArray(lane.streams)) {
            for (const sid of lane.streams) {
              if (Number.isInteger(sid) && sid >= 0 && sid < 8) activeStreams.add(sid)
            }
          }
        }
      }
      const sorted = [...activeStreams].sort((a, b) => a - b)
      return {
        name,
        valid: true,
        activeStreams: sorted,
        streamCount: sorted.length,
        laneGroupCount: Array.isArray(data.lanes) ? data.lanes.length : 0,
        fallbackCount: Array.isArray(data.fallback_sequence) ? data.fallback_sequence.length : 0,
        data,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

function isJsonResponse(res) {
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  return ct.includes('application/json') || ct.includes('+json')
}

export async function listTemplates() {
  let status = null
  try {
    const res = await fetch('/__templates', { cache: 'no-store' })
    status = res.status
    if (res.ok && isJsonResponse(res)) {
      const payload = await res.json()
      if (Array.isArray(payload?.templates)) {
        return { templates: payload.templates, source: 'server' }
      }
    }
  } catch {
    /* fall back to bundled templates */
  }
  const bundled = getBundledTemplates().map((item) => {
    const { data: _data, ...meta } = item
    return meta
  })
  if (bundled.length > 0) {
    return { templates: bundled, source: 'bundled' }
  }
  throw new Error(status ? `HTTP ${status}` : 'Network error')
}

export async function loadTemplate(filename) {
  let serverError = null
  try {
    const res = await fetch(`/__templates/${encodeURIComponent(filename)}`, { cache: 'no-store' })
    if (res.ok && isJsonResponse(res)) {
      return await res.json()
    }
    if (!res.ok && isJsonResponse(res)) {
      const errPayload = await res.json().catch(() => ({}))
      serverError = errPayload?.error || `HTTP ${res.status}`
    } else if (res.ok) {
      serverError = 'Local templates/ endpoint returned HTML instead of JSON.'
    } else {
      serverError = `HTTP ${res.status}`
    }
  } catch (err) {
    serverError = err?.message || 'Network error'
  }
  const bundled = getBundledTemplates().find((item) => item.name === filename)
  if (bundled && bundled.valid && bundled.data) {
    return structuredClone(bundled.data)
  }
  throw new Error(serverError || 'Template not found')
}

export async function saveConfigToTemplates(config, filename = 'config.json') {
  const res = await fetch('/__templates/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename, config }),
  })
  if (!isJsonResponse(res)) {
    const err = new Error('Local templates/ endpoint unavailable.')
    err.status = res.ok ? 503 : res.status
    throw err
  }
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(payload?.error || `HTTP ${res.status}`)
    err.status = res.status
    throw err
  }
  return payload
}
