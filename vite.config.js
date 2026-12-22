import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url))
const TEMPLATES_DIR = path.resolve(ROOT_DIR, 'templates')
const SAFE_TEMPLATE_NAME = /^[a-zA-Z0-9._-]+\.json$/
const MAX_BODY_BYTES = 2 * 1024 * 1024

function resolveTemplatePath(filename) {
  if (typeof filename !== 'string' || !SAFE_TEMPLATE_NAME.test(filename) || filename.includes('..')) {
    return null
  }
  const full = path.resolve(TEMPLATES_DIR, filename)
  if (!full.startsWith(TEMPLATES_DIR + path.sep)) return null
  return full
}

function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(payload))
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function summarizeTemplate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { valid: false, error: 'Root JSON value must be an object.' }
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
  const sortedStreams = [...activeStreams].sort((a, b) => a - b)
  const fallbackCount = Array.isArray(data.fallback_sequence) ? data.fallback_sequence.length : 0
  return {
    valid: true,
    activeStreams: sortedStreams,
    streamCount: sortedStreams.length,
    laneGroupCount: Array.isArray(data.lanes) ? data.lanes.length : 0,
    fallbackCount,
  }
}

function createTemplatesMiddleware() {
  return async (req, res, next) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost')
    const pathname = reqUrl.pathname
    if (pathname !== '/__templates' && !pathname.startsWith('/__templates/')) {
      next()
      return
    }

    try {
      if (req.method === 'GET' && (pathname === '/__templates' || pathname === '/__templates/')) {
        let entries = []
        try {
          entries = await fs.readdir(TEMPLATES_DIR, { withFileTypes: true })
        } catch (err) {
          if (err && err.code === 'ENOENT') {
            sendJson(res, 200, { templates: [] })
            return
          }
          throw err
        }

        const jsonFiles = entries
          .filter((entry) => entry.isFile() && SAFE_TEMPLATE_NAME.test(entry.name))
          .map((entry) => entry.name)
          .sort((a, b) => a.localeCompare(b))

        const templates = await Promise.all(
          jsonFiles.map(async (name) => {
            const filePath = resolveTemplatePath(name)
            const stat = await fs.stat(filePath)
            try {
              const raw = await fs.readFile(filePath, 'utf8')
              const parsed = JSON.parse(raw)
              return { name, mtimeMs: stat.mtimeMs, size: stat.size, ...summarizeTemplate(parsed) }
            } catch {
              return { name, mtimeMs: stat.mtimeMs, size: stat.size, valid: false, error: 'Invalid JSON file.' }
            }
          }),
        )

        sendJson(res, 200, { templates })
        return
      }

      if (req.method === 'POST' && pathname === '/__templates/save') {
        const rawBody = await readRequestBody(req)
        let body
        try {
          body = JSON.parse(rawBody)
        } catch {
          sendJson(res, 400, { error: 'Request body must be valid JSON.' })
          return
        }

        const filename = body && typeof body.filename === 'string' && body.filename.trim()
          ? body.filename.trim()
          : 'config.json'
        const targetPath = resolveTemplatePath(filename)
        if (!targetPath) {
          sendJson(res, 400, { error: 'Invalid template filename.' })
          return
        }

        const config = body && typeof body === 'object' && 'config' in body ? body.config : body
        if (!config || typeof config !== 'object' || Array.isArray(config)) {
          sendJson(res, 400, { error: 'Configuration payload must be a JSON object.' })
          return
        }
        if (!Array.isArray(config.fallback_sequence) || config.fallback_sequence.length === 0) {
          sendJson(res, 400, { error: 'Fallback sequence is required before saving.' })
          return
        }
        const activeStreams = new Set()
        if (Array.isArray(config.lanes)) {
          for (const lane of config.lanes) {
            if (lane && Array.isArray(lane.streams)) {
              for (const sid of lane.streams) {
                if (Number.isInteger(sid) && sid >= 0 && sid < 8) activeStreams.add(sid)
              }
            }
          }
        }
        const coveredStreams = new Set()
        for (const phase of config.fallback_sequence) {
          const phaseStreams = Array.isArray(phase?.active_streams) ? phase.active_streams : []
          if (phaseStreams.length === 0 || !(Number(phase?.duration_s) > 0)) {
            sendJson(res, 400, { error: 'Every fallback phase must have active streams and duration > 0.' })
            return
          }
          for (const sid of phaseStreams) coveredStreams.add(sid)
        }
        const missingStreams = [...activeStreams].sort((a, b) => a - b).filter((sid) => !coveredStreams.has(sid))
        if (missingStreams.length > 0) {
          sendJson(res, 400, { error: `Fallback sequence must include all active streams. Missing: ${missingStreams.map((s) => `S${s}`).join(', ')}.` })
          return
        }

        await fs.mkdir(TEMPLATES_DIR, { recursive: true })
        const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`
        const serialized = `${JSON.stringify(config, null, 2)}\n`
        await fs.writeFile(tmpPath, serialized, 'utf8')
        await fs.rename(tmpPath, targetPath)

        sendJson(res, 200, { ok: true, filename, path: `templates/${filename}` })
        return
      }

      if (req.method === 'GET' && pathname.startsWith('/__templates/')) {
        let filename
        try {
          filename = decodeURIComponent(pathname.slice('/__templates/'.length))
        } catch {
          sendJson(res, 400, { error: 'Invalid template filename encoding.' })
          return
        }
        const targetPath = resolveTemplatePath(filename)
        if (!targetPath) {
          sendJson(res, 400, { error: 'Invalid template filename.' })
          return
        }
        try {
          const raw = await fs.readFile(targetPath, 'utf8')
          const parsed = JSON.parse(raw)
          sendJson(res, 200, parsed)
          return
        } catch (err) {
          if (err && err.code === 'ENOENT') {
            sendJson(res, 404, { error: 'Template not found.' })
            return
          }
          if (err instanceof SyntaxError) {
            sendJson(res, 400, { error: 'Template file contains invalid JSON.' })
            return
          }
          throw err
        }
      }

      sendJson(res, 405, { error: 'Method not allowed.' })
    } catch (err) {
      const status = err && Number.isInteger(err.status) ? err.status : 500
      sendJson(res, status, { error: err?.message || 'Template storage error.' })
    }
  }
}

function localTemplatesPlugin() {
  const middleware = createTemplatesMiddleware()
  return {
    name: 'local-templates-api',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localTemplatesPlugin()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:8000',
        ws: true,
      },
    },
  },
})
