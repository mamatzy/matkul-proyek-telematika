const PORT_LABELS = ['N', 'NW', 'W', 'SW', 'S', 'SE', 'E', 'NE']

export const DEFAULTS = {
  min_green: 10,
  max_extra_green: 40,
  y_sec: 3,
  conflict_zone_meter: 150,
  vehicle_speed_kmh: 36,
  saturation_headway_sec: 2.1,
  re_evaluate_interval_sec: 10,
  serial_port: '/dev/ttyUSB0',
  baud_rate: 115200,
  yolo_poll_interval_sec: 2,
}

const IDENTITY8 = [0, 1, 2, 3, 4, 5, 6, 7]

function clampInt(v, min, max, d) {
  const n = Number(v)
  if (!Number.isFinite(n)) return d
  return Math.min(max, Math.max(min, Math.round(n)))
}
function clampNum(v, min, max, d) {
  const n = Number(v)
  if (!Number.isFinite(n)) return d
  return Math.min(max, Math.max(min, n))
}

export function pairEven(odd) {
  return (odd + 7) % 8
}

export function evenOfOdd(o) {
  return pairEven(o)
}

export function isOddEvenPair(a, b) {
  const set = new Set([a, b])
  return set.has(0) && set.has(1) || set.has(2) && set.has(3) || set.has(4) && set.has(5) || set.has(6) && set.has(7)
}

export function defaultRotatedPorts() {
  return { '1': false, '3': false, '5': false, '7': false }
}

function normalizeRotatedPorts(meta) {
  if (meta && meta.rotatedPorts && typeof meta.rotatedPorts === 'object') {
    return { '1': !!meta.rotatedPorts['1'], '3': !!meta.rotatedPorts['3'], '5': !!meta.rotatedPorts['5'], '7': !!meta.rotatedPorts['7'] }
  }
  if (meta && meta.rotated45) {
    return { '1': true, '3': true, '5': true, '7': true }
  }
  return defaultRotatedPorts()
}

function identity8() {
  return Array.from({ length: 8 }, (_, i) =>
    Array.from({ length: 8 }, (_, j) => (i === j ? 0 : 1)),
  )
}

export function padMatrix(matrix8) {
  return Array.from({ length: 8 }, (_, i) =>
    Array.from({ length: 8 }, (_, j) => {
      const v = matrix8?.[i]?.[j]
      return i === j ? 0 : (v ? 1 : 0)
    }),
  )
}

export function extractActiveMatrix(m, activeIds) {
  return activeIds.map((a) =>
    activeIds.map((b) => (a === b ? 0 : (m?.[a]?.[b] ? 1 : 0))),
  )
}

export function inferMetaFromRaw(raw) {
  const meta = raw?._ui_meta
  const ports = Array.from({ length: 8 }, (_, p) => {
    const found = meta && Array.isArray(meta.ports) ? meta.ports.find((x) => x?.port === p) : undefined
    return { port: p, enabled: found ? !!found.enabled : [0, 2, 4, 6].includes(p) }
  })
  const streamPortMap = IDENTITY8.slice()
  const rotatedPorts = normalizeRotatedPorts(meta)
  const rightTurn = Array.from({ length: 8 }, (_, i) => !!meta?.rightTurn?.[i])
  const pairedPort = Array.from({ length: 8 }, (_, i) => {
    const v = meta?.pairedPort?.[i]
    return Number.isInteger(v) && v >= 0 && v < 8 ? v : null
  })
  return { version: 2, ports, rotatedPorts, streamPortMap, rightTurn, pairedPort }
}

export function syncLanes(meta) {
  const lanes = Array.from({ length: 8 }, () => [])
  const ports = meta?.ports || []
  for (let p = 0; p < 8; p++) {
    if (ports[p]?.enabled) lanes[p] = [p]
  }
  return lanes
}

export function ensurePairConsistency(meta) {
  const ports = meta?.ports || []
  meta.rightTurn = Array.from({ length: 8 }, (_, p) => {
    const on = !!meta.rightTurn?.[p]
    const pp = meta.pairedPort?.[p]
    return on && pp != null && ports[pp]?.enabled && pp !== p
  })
  meta.pairedPort = Array.from({ length: 8 }, (_, p) => (meta.rightTurn[p] ? meta.pairedPort[p] : null))
}

export function syncPairedLaneCounts(draft) {
  const nd = structuredClone(draft)
  const meta = nd._ui_meta || {}
  const ports = meta?.ports || []
  const rotatedPorts = normalizeRotatedPorts(meta)
  for (let o of [1, 3, 5, 7]) {
    const e = pairEven(o)
    if (rotatedPorts[String(o)] && ports[o]?.enabled && ports[e]?.enabled) {
      const laneCountO = nd.streams?.[o]?.lane_count || 1
      nd.streams[e].lane_count = laneCountO
    }
  }
  return nd
}

export function buildUnifiedLanes(draft, meta) {
  const ports = meta?.ports || []
  const rotatedPorts = normalizeRotatedPorts(meta)
  const enabledSet = new Set(ports.filter((p) => p.enabled).map((p) => p.port))
  const laneCount = Array.from({ length: 8 }, (_, i) => {
    return draft.streams?.[i]?.lane_count || 0
  })

  const lanes = []
  const armOrder = [[0, 1], [2, 3], [4, 5], [6, 7]]

  for (const [a, b] of armOrder) {
    const aEnabled = enabledSet.has(a)
    const bEnabled = enabledSet.has(b)

    if (aEnabled && bEnabled) {
      // Both enabled - check if paired (not unfolded)
      const aIsOdd = a % 2 === 1
      const bIsOdd = b % 2 === 1
      const odd = aIsOdd ? a : bIsOdd ? b : null
      const even = aIsOdd ? b : bIsOdd ? a : null

      if (odd !== null && rotatedPorts[String(odd)]) {
        // Paired arm (both enabled and unfolded)
        lanes.push({ streams: [even, odd], lane_count: Math.max(laneCount[even], laneCount[odd]) })
      } else {
        // Either not paired or not unfolded - emit separate entries
        if (aEnabled) lanes.push({ streams: [a], lane_count: laneCount[a] })
        if (bEnabled) lanes.push({ streams: [b], lane_count: laneCount[b] })
      }
    } else if (aEnabled) {
      lanes.push({ streams: [a], lane_count: laneCount[a] })
    } else if (bEnabled) {
      lanes.push({ streams: [b], lane_count: laneCount[b] })
    }
  }

  // Ensure at least 2 entries (existing behavior default)
  if (lanes.length < 2) {
    const order = [0, 2, 4, 6, 1, 3, 5, 7]
    for (const sid of order) {
      if (enabledSet.has(sid)) {
        lanes.push({ streams: [sid], lane_count: laneCount[sid] || 1 })
      }
      if (lanes.length >= 2) break
    }
  }

  return lanes
}

export function normalizeConfig(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const meta = inferMetaFromRaw(r)
  const ports = meta.ports
  let enabledPorts = ports.filter((p) => p.enabled).map((p) => p.port)
  if (enabledPorts.length < 2) {
    const order = [0, 2, 4, 6, 1, 3, 5, 7]
    enabledPorts = order.slice(0, 2)
    ports.forEach((p) => { p.enabled = enabledPorts.includes(p.port) })
  }

  // Parse unified lanes format: array of {streams, lane_count} objects
  // Also support legacy lanes: [[0], [1,2], ...] and top-level streams array fallback
  let laneEntries = Array.isArray(r.lanes) ? r.lanes : []

  // Fallback: if no lanes, try top-level streams array
  if (!laneEntries.length && Array.isArray(r.streams)) {
    laneEntries = r.streams.map((s, i) => ({
      streams: Array.isArray(s) ? s : [i],
      lane_count: Number.isInteger(s) ? s : 1,
    })).filter((x) => x.streams.length > 0)
  }

  // Build activeIds and laneCount from laneEntries
  const activeIds = []
  const laneCount = Array.from({ length: 8 }, () => 0)

  laneEntries.forEach((entry) => {
    const streams = Array.isArray(entry.streams) ? entry.streams : [entry.streams].filter((s) => Number.isInteger(s) && s >= 0 && s < 8)
    const lc = Number.isInteger(entry.lane_count) && entry.lane_count >= 1 && entry.lane_count <= 3 ? entry.lane_count : 1
    streams.forEach((sid) => {
      if (Number.isInteger(sid) && sid >= 0 && sid < 8) {
        activeIds.push(sid)
        laneCount[sid] = lc
      }
    })
  })

  // Remove duplicates from activeIds while preserving order
  const seen = new Set()
  const uniqueActiveIds = []
  activeIds.forEach((sid) => {
    if (!seen.has(sid)) {
      seen.add(sid)
      uniqueActiveIds.push(sid)
    }
  })

  // Enforce >=2 active (existing behavior: default to [0,2] if <2)
  if (uniqueActiveIds.length < 2) {
    uniqueActiveIds.push(0, 2)
    // Filter to only enabled
    uniqueActiveIds.filter((sid) => enabledPorts.includes(sid))
    if (uniqueActiveIds.length < 2) {
      uniqueActiveIds.length = 0
      enabledPorts = order.slice(0, 2)
      ports.forEach((p) => { p.enabled = enabledPorts.includes(p.port) })
    }
  }

  // Determine meta.ports (enabled flag per stream 0..7)
  const _portsForMeta = Array.from({ length: 8 }, (p) => ({
    port: p,
    enabled: enabledPorts.includes(p),
  }))

  // Determine meta.rotatedPorts
  let rotatedPorts = normalizeRotatedPorts(meta)
  // Enforce rotatedPorts based on lane entries with {streams: [odd, even]}
  if (laneEntries.length > 0) {
    for (const odd of [1, 3, 5, 7]) {
      const even = pairEven(odd)
      const oddActive = enabledPorts.includes(odd)
      const evenActive = enabledPorts.includes(even)
      const hasPairedEntry = laneEntries.some((entry) => {
        const s = Array.isArray(entry.streams) ? entry.streams : []
        return s.length === 2 && ((s[0] === even && s[1] === odd) || (s[0] === odd && s[1] === even))
      })

      if (oddActive && evenActive && hasPairedEntry) {
        // Unified pair entry exists → unfolded/paired
        rotatedPorts[String(odd)] = true
      } else if (oddActive && evenActive && !hasPairedEntry) {
        // Both active but no unified pair → separate/diagonal
        rotatedPorts[String(odd)] = false
      } else if (oddActive && !evenActive) {
        // Only odd active
        rotatedPorts[String(odd)] = false
      }
    }
  }
  meta.rotatedPorts = rotatedPorts

  // Build meta.conflict_matrix - start from raw, then zero paired arms
  let matrix8 = identity8()
  if (Array.isArray(r.conflict_matrix)) {
    const m = r.conflict_matrix
    if (m.length === 8 && m.every((row) => Array.isArray(row) && row.length === 8)) {
      matrix8 = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => (i === j ? 0 : (m[i]?.[j] ? 1 : 0))))
    }
  }
  matrix8 = padMatrix(matrix8)

  // Zero conflict matrix for paired arms (both enabled && !rotated[odd])
  for (const odd of [1, 3, 5, 7]) {
    const even = pairEven(odd)
    const oddEnabled = enabledPorts.includes(odd)
    const evenEnabled = enabledPorts.includes(even)
    const hasPairedEntry = laneEntries.some((entry) => {
      const s = Array.isArray(entry.streams) ? entry.streams : []
      return s.length === 2 && ((s[0] === even && s[1] === odd) || (s[0] === odd && s[1] === even))
    })
    if (oddEnabled && evenEnabled && !hasPairedEntry) {
      // unfolded - keep conflict
    } else if (oddEnabled && evenEnabled && hasPairedEntry) {
      // paired and not unfolded - zero the conflict
      matrix8[odd][even] = 0
      matrix8[even][odd] = 0
    }
  }

  // Build meta.fallback_sequence from raw, filtering active_streams to enabled
  let fs = Array.isArray(r.fallback_sequence) ? r.fallback_sequence : []
  fs = fs.map((ph) => ({
    active_streams: [...new Set((ph?.active_streams || []).filter((x) => Number.isInteger(x) && x >= 0 && x < 8 && enabledPorts.includes(x)))],
    duration_s: clampInt(ph?.duration_s, 1, 600, 30),
  })).filter((ph) => ph.active_streams.length > 0)

  // Build draft.streams 8-element {lane_count} array from laneCount
  const draftStreams = Array.from({ length: 8 }, (_, i) => ({
    lane_count: laneCount[i] >= 1 && laneCount[i] <= 3 ? laneCount[i] : 0,
  }))

  // Build draft.lanes 8-element slot array via syncLanes(meta) (internal, unchanged)
  const draftLanes = syncLanes(meta)

  const draft = {
    min_green: clampInt(r.min_green, 1, 600, DEFAULTS.min_green),
    max_extra_green: clampInt(r.max_extra_green, 0, 600, DEFAULTS.max_extra_green),
    y_sec: clampNum(r.y_sec, 0, 60, DEFAULTS.y_sec),
    conflict_zone_meter: clampNum(r.conflict_zone_meter, 0.1, 100000, DEFAULTS.conflict_zone_meter),
    vehicle_speed_kmh: clampNum(r.vehicle_speed_kmh, 0.1, 300, DEFAULTS.vehicle_speed_kmh),
    saturation_headway_sec: clampNum(r.saturation_headway_sec, 0.1, 60, DEFAULTS.saturation_headway_sec),
    re_evaluate_interval_sec: clampNum(r.re_evaluate_interval_sec, 0.1, 3600, DEFAULTS.re_evaluate_interval_sec),
    lanes: draftLanes,
    streams: draftStreams,
    conflict_matrix: matrix8,
    fallback_sequence: fs,
    serial_port: typeof r.serial_port === 'string' ? r.serial_port : DEFAULTS.serial_port,
    baud_rate: clampInt(r.baud_rate, 1, 10000000, DEFAULTS.baud_rate),
    yolo_poll_interval_sec: clampNum(r.yolo_poll_interval_sec, 0.1, 3600, DEFAULTS.yolo_poll_interval_sec),
    _ui_meta: meta,
  }
  return { draft, original: r }
}

export function serializeConfig(draft, originalRaw) {
  const meta = draft._ui_meta || {}
  const ports = meta.ports || []
  const enabledPorts = ports.filter((p) => p.enabled).map((p) => p.port)
  const lanes = buildUnifiedLanes(draft, meta)
  const matrix8 = padMatrix(draft.conflict_matrix)
  const fs = (draft.fallback_sequence || []).map((ph) => ({
    active_streams: (ph.active_streams || []).filter((x) => Number.isInteger(x) && x >= 0 && x < 8 && enabledPorts.includes(x)),
    duration_s: clampInt(ph.duration_s, 1, 600, 30),
  })).filter((ph) => ph.active_streams.length)
  const outMeta = { ...meta }
  outMeta.rotatedPorts = normalizeRotatedPorts(outMeta)
  outMeta.version = 2
  outMeta.streamPortMap = IDENTITY8.slice()
  delete outMeta.rotated45
  // Build conflict matrix: zero paired arms (both enabled && !rotated[odd])
  const matrix8Final = padMatrix(draft.conflict_matrix)
  for (const odd of [1, 3, 5, 7]) {
    const even = pairEven(odd)
    const oddEnabled = enabledPorts.includes(odd)
    const evenEnabled = enabledPorts.includes(even)
    const hasPairedEntry = lanes.some((l) => Array.isArray(l.streams) && l.streams.length === 2 && ((l.streams[0] === even && l.streams[1] === odd) || (l.streams[0] === odd && l.streams[1] === even)))
    if (oddEnabled && evenEnabled && !hasPairedEntry) {
      // unfolded - keep conflict
    } else if (oddEnabled && evenEnabled && hasPairedEntry) {
      // paired and not unfolded - zero the conflict
      matrix8Final[odd][even] = 0
      matrix8Final[even][odd] = 0
    }
  }

  const base = { ...(originalRaw && typeof originalRaw === 'object' ? originalRaw : {}) }
  Object.assign(base, {
    min_green: clampInt(draft.min_green, 1, 600, DEFAULTS.min_green),
    max_extra_green: clampInt(draft.max_extra_green, 0, 600, DEFAULTS.max_extra_green),
    y_sec: Number(draft.y_sec),
    conflict_zone_meter: Number(draft.conflict_zone_meter),
    vehicle_speed_kmh: Number(draft.vehicle_speed_kmh),
    saturation_headway_sec: Number(draft.saturation_headway_sec),
    re_evaluate_interval_sec: Number(draft.re_evaluate_interval_sec),
    lanes,
    conflict_matrix: matrix8Final,
    fallback_sequence: fs,
    serial_port: String(draft.serial_port ?? DEFAULTS.serial_port),
    baud_rate: clampInt(draft.baud_rate, 1, 10000000, DEFAULTS.baud_rate),
    yolo_poll_interval_sec: Number(draft.yolo_poll_interval_sec),
    _ui_meta: outMeta,
  })
  // Ensure no top-level streams key
  delete base.streams
  return base
}

export function portLabel(p) {
  return PORT_LABELS[p]
}

export function isIntercardinal(p) { return p % 2 === 1 }

export function pivotPortFor(p) {
  return isIntercardinal(p) ? p - 1 : null
}

export function basePortAngleDeg(p) { return p * 45 }

function toRadCCW(deg) {
  return (-deg - 90) * Math.PI / 180
}

function pointOnRing(cx, cy, r, deg) {
  const a = toRadCCW(deg)
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }
}

export function getPortPosition(p, rotatedPorts, cx, cy, r) {
  const base = basePortAngleDeg(p)
  const rotated = isIntercardinal(p) && !!rotatedPorts?.[String(p)]
  if (!rotated) {
    const pt = pointOnRing(cx, cy, r, base)
    return { x: pt.x, y: pt.y, angleDeg: base, rotated: false, pivot: null }
  }
  const pivot = pivotPortFor(p)
  const pivotPt = pointOnRing(cx, cy, r, basePortAngleDeg(pivot))
  const arm = r * 0.2
  const swing = basePortAngleDeg(pivot) + 15
  const a = toRadCCW(swing)
  const x = pivotPt.x + arm * Math.cos(a)
  const y = pivotPt.y + arm * Math.sin(a)
  return { x, y, angleDeg: base, rotated: true, pivot, pivotX: pivotPt.x, pivotY: pivotPt.y }
}

export function facingRotationDeg(p, rotatedPorts) {
  return (isIntercardinal(p) && !!rotatedPorts?.[String(p)]) ? 45 : 0
}

export function adjacentPort(p) { return (p + 7) % 8 }

export function activeStreamCount(meta) {
  return (meta?.ports || []).filter((p) => p.enabled).length
}

export function canAddRightTurn(draft) {
  return activeStreamCount(draft._ui_meta) < 8
}

export function computeMaximalSafeSets(matrix8, activeIds) {
  const n = activeIds.length
  const adj = Array.from({ length: n }, () => Array(n).fill(false))
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j && !matrix8[activeIds[i]]?.[activeIds[j]]) adj[i][j] = true
  const results = []
  const all = new Set(Array.from({ length: n }, (_, i) => i))

  function intersect(a, b) { const r = new Set(); for (const x of a) if (b.has(x)) r.add(x); return r }
  function union(a, b) { const r = new Set(a); for (const x of b) r.add(x); return r }
  function neighbors(v) { const s = new Set(); for (let i = 0; i < n; i++) if (adj[v][i]) s.add(i); return s }

  function bronKerbosch(R, P, X) {
    if (P.size === 0 && X.size === 0) {
      results.push([...R].map((i) => activeIds[i]).sort((a, b) => a - b))
      return
    }
    const uSet = union(P, X)
    let u = null, best = -1
    for (const cand of uSet) {
      let c = 0
      for (const v of P) if (adj[cand][v]) c++
      if (c > best) { best = c; u = cand }
    }
    const nu = u == null ? new Set() : neighbors(u)
    const candidates = [...P].filter((v) => !nu.has(v))
    for (const v of candidates) {
      const nv = neighbors(v)
      bronKerbosch(union(R, new Set([v])), intersect(P, nv), intersect(X, nv))
      P.delete(v)
      X.add(v)
    }
  }
  if (n > 0) bronKerbosch(new Set(), all, new Set())
  results.sort((a, b) => b.length - a.length || a.join(',').localeCompare(b.join(',')))
  return results
}

export function isSetSafe(matrix8, set) {
  for (let i = 0; i < set.length; i++) for (let j = i + 1; j < set.length; j++) {
    if (matrix8[set[i]]?.[set[j]]) return false
  }
  return true
}

export function clearanceSeconds(meters, kmh) {
  const m = Number(meters), k = Number(kmh)
  if (!Number.isFinite(m) || !Number.isFinite(k) || k <= 0) return null
  const mps = (k * 1000) / 3600
  if (mps <= 0) return null
  return m / mps
}

export function validateDraft(draft, messages = null) {
  const errors = []
  const meta = draft._ui_meta || {}
  const ports = meta.ports || []
  const enabledPorts = ports.filter((p) => p.enabled).map((p) => p.port)
  const n = enabledPorts.length
  if (n < 2) errors.push(messages?.valMinStreams || 'Minimal 2 stream/titik aktif.')
  if (n > 8) errors.push(messages?.valMaxStreams || 'Maksimal 8 stream.')
  if (!Array.isArray(draft.conflict_matrix) || draft.conflict_matrix.length !== 8 || draft.conflict_matrix.some((row) => !Array.isArray(row) || row.length !== 8)) {
    errors.push(messages?.valMatrixSize || 'conflict_matrix harus 8x8.')
  }
  ;(draft.streams || []).forEach((s, i) => {
    if (enabledPorts.includes(i)) {
      if (!(s && s.lane_count >= 1 && s.lane_count <= 3)) {
        errors.push(messages?.valLaneCount ? messages.valLaneCount(i) : `Stream ${i}: lane_count 1..3.`)
      }
    }
  })
  if (!(Number(draft.vehicle_speed_kmh) > 0)) errors.push(messages?.valVehicleSpeed || 'vehicle_speed_kmh harus > 0.')
  if (!(Number(draft.conflict_zone_meter) > 0)) errors.push(messages?.valConflictZone || 'conflict_zone_meter harus > 0.')
  const fallback = Array.isArray(draft.fallback_sequence) ? draft.fallback_sequence : []
  if (fallback.length === 0) {
    errors.push(messages?.valFallbackRequired || 'Urutan fallback wajib diisi (minimal 1 fase) sebelum menyimpan.')
  } else {
    const covered = new Set()
    fallback.forEach((ph) => {
      if (Array.isArray(ph?.active_streams)) {
        ph.active_streams.forEach((sid) => {
          if (enabledPorts.includes(sid)) covered.add(sid)
        })
      }
    })
    const missing = enabledPorts.filter((sid) => !covered.has(sid))
    if (missing.length > 0) {
      const list = missing.map((sid) => `S${sid}`).join(', ')
      errors.push(
        messages?.valFallbackMissingStreams
          ? messages.valFallbackMissingStreams(list)
          : `Urutan fallback harus mencakup semua stream aktif. Belum masuk: ${list}.`,
      )
    }
  }
  fallback.forEach((ph, i) => {
    const streams = Array.isArray(ph?.active_streams) ? ph.active_streams : []
    if (streams.length === 0) {
      errors.push(messages?.valPhaseEmpty ? messages.valPhaseEmpty(i + 1) : `Fase ${i + 1}: minimal 1 stream aktif.`)
    }
    if (!(ph?.duration_s > 0)) {
      errors.push(messages?.valPhaseDuration ? messages.valPhaseDuration(i + 1) : `Fase ${i + 1}: durasi harus > 0.`)
    }
    if (!isSetSafe(draft.conflict_matrix, streams)) {
      errors.push(messages?.valPhaseConflict ? messages.valPhaseConflict(i + 1) : `Fase ${i + 1}: kombinasi stream konflik.`)
    }
  })
  return errors
}

export function resetDependents(draft) {
  const nd = {
    ...draft,
    conflict_matrix: padMatrix(identity8()),
    fallback_sequence: [],
  }
  nd.lanes = syncLanes(nd._ui_meta)
  return nd
}

export function buildStructuralSignature(meta, streams, lanes) {
  return JSON.stringify({ spm: meta.streamPortMap, rt: meta.rightTurn, pp: meta.pairedPort, rp: meta.rotatedPorts, n: streams.length, lanes })
}

export function pairedPartner(meta, si) {
  const rotatedPorts = normalizeRotatedPorts(meta)
  const ports = meta?.ports || []
  const enabled = ports.filter((p) => p.enabled).map((p) => p.port)

  if (si % 2 === 1) {
    const even = pairEven(si)
    return (enabled.includes(si) && enabled.includes(even) && rotatedPorts[String(si)]) ? even : null
  }

  if (si % 2 === 0) {
    const odd = (si + 1) % 8
    return (enabled.includes(odd) && enabled.includes(si) && rotatedPorts[String(odd)]) ? odd : null
  }

  return null
}
