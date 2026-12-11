import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { basename, extname, join, resolve, sep } from 'node:path'

const ROOT = join(process.cwd(), 'data', 'media')
const MAX_BYTES = 20 * 1024 * 1024
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'])
const TEXT_EXT = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'json',
  'log',
  'yaml',
  'yml',
  'xml',
  'html',
  'css',
  'js',
  'ts',
  'tsx',
  'jsx',
  'py',
  'sql',
  'sh',
  'toml',
])

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
  ico: 'image/x-icon',
}

class MediaError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Stored = { path: string; name: string; kind: 'image' | 'text' }

export async function handleMedia(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname.startsWith('/media/')) {
      serve(res, decodeURIComponent(url.pathname.slice('/media/'.length)))
      return
    }
    if (url.pathname === '/api/media/import') {
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const body = parseJson(await readText(req, 16_000))
      if (!isRecord(body) || typeof body.path !== 'string') throw new MediaError(400, '数据格式不正确')
      send(res, 200, importLocal(body.path))
      return
    }
    if (url.pathname === '/api/media') {
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const mime = header(req, 'content-type').split(';')[0].trim().toLowerCase()
      const name = fileName(header(req, 'x-file-name'))
      const bytes = await readBytes(req, MAX_BYTES)
      send(res, 200, store(name, mime, bytes))
      return
    }
    send(res, 404, { error: '找不到文件' })
  } catch (error) {
    if (res.headersSent || res.writableEnded) return
    const rejected = error instanceof MediaError
    const broken = error instanceof SyntaxError
    send(res, rejected ? error.status : broken ? 400 : 500, {
      error: rejected ? error.message : broken ? '数据格式不正确' : '没能保存文件',
    })
  }
}

function serve(res: ServerResponse, name: string) {
  if (!/^[A-Za-z0-9_-]{8,32}\.[A-Za-z0-9]{1,8}$/.test(name)) {
    send(res, 404, { error: '找不到文件' })
    return
  }
  const file = resolve(ROOT, name)
  const root = resolve(ROOT)
  if (file !== join(root, name)) {
    send(res, 404, { error: '找不到文件' })
    return
  }
  let bytes: Buffer
  try {
    bytes = readFileSync(file)
  } catch {
    send(res, 404, { error: '找不到文件' })
    return
  }
  const ext = extname(name).slice(1).toLowerCase()
  res.statusCode = 200
  res.setHeader('content-type', contentType(ext))
  res.setHeader('content-length', String(bytes.length))
  res.setHeader('cache-control', 'public, max-age=31536000, immutable')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
  res.end(bytes)
}

function importLocal(raw: string): Stored {
  const path = normalizeLocal(raw)
  if (!path) throw new MediaError(400, '找不到文件')
  let real: string
  try {
    real = realpathSync(path)
  } catch {
    throw new MediaError(404, '找不到文件')
  }
  if (blocked(real)) throw new MediaError(400, '找不到文件')
  let info: ReturnType<typeof statSync>
  try {
    info = statSync(real)
  } catch {
    throw new MediaError(404, '找不到文件')
  }
  if (!info.isFile()) throw new MediaError(400, '找不到文件')
  if (info.size > MAX_BYTES) throw new MediaError(400, '文件过大')
  return store(basename(real), '', readFileSync(real))
}

function store(name: string, mime: string, bytes: Buffer): Stored {
  const kind = fileKind(name, mime)
  if (!kind) throw new MediaError(400, '只接收图片或文本')
  if (bytes.length > MAX_BYTES) throw new MediaError(400, '文件过大')
  if (kind === 'image' && bytes.length === 0) throw new MediaError(400, '文件是空的')
  const ext = extensionFor(name, mime, kind)
  mkdirSync(ROOT, { recursive: true })
  const filename = `${randomBytes(9).toString('base64url')}.${ext}`
  writeFileSync(join(ROOT, filename), bytes)
  return { path: `/media/${filename}`, name: displayName(name, kind), kind }
}

function fileKind(name: string, mime: string): 'image' | 'text' | null {
  const ext = extension(name)
  if (mime.startsWith('image/') || IMAGE_EXT.has(ext)) return 'image'
  if (mime.startsWith('text/') || mime === 'application/json' || TEXT_EXT.has(ext)) return 'text'
  return null
}

function extension(name: string): string {
  const clean = name.split(/[?#]/)[0] ?? ''
  const base = clean.split(/[/\\]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '')
}

function extensionFor(name: string, mime: string, kind: 'image' | 'text'): string {
  const ext = extension(name)
  if (kind === 'image' && IMAGE_EXT.has(ext)) return ext
  if (kind === 'text' && TEXT_EXT.has(ext)) return ext
  const fromMime: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
    'image/avif': 'avif',
    'image/x-icon': 'ico',
    'text/plain': 'txt',
    'text/markdown': 'md',
    'text/csv': 'csv',
    'application/json': 'json',
    'text/html': 'html',
  }
  return fromMime[mime] ?? (kind === 'image' ? 'png' : 'txt')
}

function contentType(ext: string): string {
  if (ext === 'svg') return 'image/svg+xml'
  if (IMAGE_EXT.has(ext)) return IMAGE_MIME[ext] ?? 'application/octet-stream'
  if (ext === 'json') return 'application/json; charset=utf-8'
  if (ext === 'csv') return 'text/csv; charset=utf-8'
  return 'text/plain; charset=utf-8'
}

function displayName(name: string, kind: 'image' | 'text'): string {
  let base = ''
  for (const char of basename(name)) {
    const code = char.codePointAt(0) ?? 0
    if (code >= 32 && code !== 127) base += char
  }
  return (base.trim() || (kind === 'image' ? 'image' : 'file')).slice(0, 120)
}

function normalizeLocal(raw: string): string {
  let path = raw.trim()
  if (path.startsWith('file://')) {
    try {
      path = decodeURIComponent(new URL(path).pathname)
    } catch {
      return ''
    }
  }
  if (path.startsWith('~/')) path = join(homedir(), path.slice(2))
  if (!path.startsWith('/')) return ''
  return path
}

function blocked(real: string): boolean {
  return ['/proc', '/sys', '/dev', '/run'].some((root) => real === root || real.startsWith(`${root}${sep}`))
}

function fileName(value: string): string {
  if (!value) return 'file'
  try {
    return decodeURIComponent(value).slice(0, 180) || 'file'
  } catch {
    return 'file'
  }
}

function header(req: IncomingMessage, name: string): string {
  const value = req.headers[name]
  return (Array.isArray(value) ? value[0] : value ?? '').trim()
}

function parseJson(raw: string): unknown {
  if (!raw) throw new MediaError(400, '数据格式不正确')
  return JSON.parse(raw) as unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function methodNotAllowed(res: ServerResponse, allow: string) {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function readText(req: IncomingMessage, limit: number): Promise<string> {
  return readBytes(req, limit).then((bytes) => bytes.toString('utf8'))
}

function readBytes(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolveBytes, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(error)
    }
    const done = (bytes: Buffer) => {
      if (settled) return
      settled = true
      resolveBytes(bytes)
    }
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        fail(new MediaError(400, '文件过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => done(Buffer.concat(chunks)))
    req.on('error', fail)
  })
}
