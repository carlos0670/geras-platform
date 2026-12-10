import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, extname, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

type ServerFetchHandler = {
  fetch: (request: Request) => Promise<Response> | Response
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const clientDir = resolve(root, 'dist/client')
const serverEntryPath = resolve(root, 'dist/server/server.js')
const listenHost = process.env.HOST || '0.0.0.0'
const listenPort = Number(process.env.PORT || '3000')

const serverModule = (await import(pathToFileURL(serverEntryPath).href)) as {
  default?: ServerFetchHandler
}
if (!serverModule.default || typeof serverModule.default.fetch !== 'function') {
  throw new Error('dist/server/server.js não exporta default.fetch')
}
const serverEntry: ServerFetchHandler = serverModule.default

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

function tryServeStatic(req: IncomingMessage, res: ServerResponse, pathname: string): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false
  let decodedPath: string
  try {
    decodedPath = decodeURIComponent(pathname)
  } catch {
    return false
  }
  if (decodedPath === '/') return false

  const filePath = resolve(clientDir, '.' + decodedPath)
  if (!filePath.startsWith(clientDir + sep)) return false
  if (!existsSync(filePath)) return false

  const stats = statSync(filePath)
  if (!stats.isFile()) return false

  const ext = extname(filePath).toLowerCase()
  const contentType = CONTENT_TYPES[ext] ?? 'application/octet-stream'
  const cacheControl = decodedPath.startsWith('/assets/')
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'

  res.writeHead(200, {
    'content-type': contentType,
    'content-length': String(stats.size),
    'cache-control': cacheControl,
  })
  if (req.method === 'HEAD') {
    res.end()
    return true
  }
  createReadStream(filePath).pipe(res)
  return true
}

function buildWebHeaders(req: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item)
    } else {
      headers.set(key, value)
    }
  }
  return headers
}

async function readRequestBody(req: IncomingMessage): Promise<ArrayBuffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk))
  }
  const raw = Buffer.concat(chunks)
  return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const parsedUrl = new URL(req.url ?? '/', 'http://localhost')
    if (tryServeStatic(req, res, parsedUrl.pathname)) return

    const host = req.headers.host || `${listenHost}:${listenPort}`
    const protoHeader = req.headers['x-forwarded-proto']
    const proto = typeof protoHeader === 'string' && protoHeader ? protoHeader.split(',')[0]!.trim() : 'http'
    const requestUrl = new URL(req.url ?? '/', `${proto}://${host}`)
    const method = req.method ?? 'GET'
    const body = method !== 'GET' && method !== 'HEAD' ? await readRequestBody(req) : undefined

    const webReq = new Request(requestUrl.href, {
      method,
      headers: buildWebHeaders(req),
      body,
    })
    const webRes = await serverEntry.fetch(webReq)

    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return
      res.setHeader(key, value)
    })
    const setCookies = webRes.headers.getSetCookie()
    if (setCookies.length > 0) {
      res.setHeader('set-cookie', setCookies)
    }

    res.writeHead(webRes.status, webRes.statusText)
    if (webRes.body && method !== 'HEAD') {
      const reader = webRes.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) res.write(value)
      }
    }
    res.end()
  } catch (error) {
    console.error(error)
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
    }
    res.end('Internal Server Error')
  }
}

const server = createServer((req, res) => {
  void handleRequest(req, res)
})

const shutdown = () => {
  server.close(() => {
    process.exit(0)
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

server.listen(listenPort, listenHost, () => {
  console.log(`G.E.R.A.S. em produção a ouvir em http://${listenHost}:${listenPort}`)
})
