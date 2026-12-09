import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { openTaskStore, type StoredShare, type StoredTask } from './store.ts'

const OWNER = /^\/api\/shares\/([^/]+)$/
const ROTATE = /^\/api\/shares\/([^/]+)\/code$/
const PUBLIC = /^\/api\/s\/([^/]+)$/
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/
const SESSION_MS = 14 * 24 * 60 * 60 * 1000
const attempts = new Map<string, { count: number; reset: number }>()

class ShareHttp extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function handleShare(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
  const rotate = pathname.match(ROTATE)
  const owner = pathname.match(OWNER)
  const pub = pathname.match(PUBLIC)
  if (!rotate && !owner && !pub) return false

  try {
    const store = openTaskStore()
    if (pub) {
      await handlePublic(req, res, store, decodePart(pub[1]))
      return true
    }
    const taskId = decodePart((rotate ?? owner)?.[1] ?? '')
    if (rotate) {
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const task = shareableTask(store, taskId)
      if (!store.getShare(task.id)?.enabled) throw new ShareHttp(404, '这一页还没有开放')
      const share = store.rotateShareCode(task.id)
      if (!share) throw new ShareHttp(404, '这一页还没有开放')
      send(res, 200, ownerPayload(req, share))
      return true
    }
    if (req.method === 'GET') {
      shareableTask(store, taskId)
      const share = store.getShare(taskId)
      send(res, 200, share?.enabled ? ownerPayload(req, share) : { enabled: false })
      return true
    }
    if (req.method === 'PUT') {
      const task = shareableTask(store, taskId)
      const body = await readJson(req)
      if (!isRecord(body) || typeof body.enabled !== 'boolean') throw new ShareHttp(400, '数据格式不正确')
      if (!body.enabled) {
        store.disableShare(task.id)
        send(res, 200, { enabled: false })
        return true
      }
      send(res, 200, ownerPayload(req, store.enableShare(task.id)))
      return true
    }
    return methodNotAllowed(res, 'GET, PUT')
  } catch (error) {
    if (res.headersSent) throw error
    const status = error instanceof ShareHttp ? error.status : 500
    send(res, status, { error: error instanceof ShareHttp ? error.message : '没能完成分享操作' })
    return true
  }
}

async function handlePublic(
  req: IncomingMessage,
  res: ServerResponse,
  store: ReturnType<typeof openTaskStore>,
  token: string,
) {
  if (!TOKEN.test(token)) throw new ShareHttp(404, '这个页面没有开放')
  const found = store.getShareByToken(token)
  if (!found) throw new ShareHttp(404, '这个页面没有开放')
  if (req.method === 'GET') {
    if (!cookieMatches(store.secret(), req.headers.cookie, found.share)) {
      send(res, 401, { locked: true })
      return
    }
    send(res, 200, pagePayload(found.task))
    return
  }
  if (req.method !== 'POST') {
    methodNotAllowed(res, 'GET, POST')
    return
  }
  if (tooMany(token)) throw new ShareHttp(429, '试得太多了，请过一会儿再试')
  const body = await readJson(req)
  if (!isRecord(body) || typeof body.code !== 'string') throw new ShareHttp(400, '数据格式不正确')
  if (!codesMatch(found.share.code, body.code)) {
    markFail(token)
    throw new ShareHttp(401, '认证码不正确')
  }
  attempts.delete(token)
  res.setHeader('set-cookie', shareCookie(store.secret(), found.share, isHttps(req)))
  send(res, 200, pagePayload(found.task))
}

function shareableTask(store: ReturnType<typeof openTaskStore>, taskId: string): StoredTask {
  if (taskId.trim() === '' || taskId.length > 200) throw new ShareHttp(404, '只能分享项目计划或感想')
  const loaded = store.read()
  const task = loaded.tasks.find((item) => item.id === taskId)
  if (!task || task.category === 'log') throw new ShareHttp(404, '只能分享项目计划或感想')
  return task
}

function ownerPayload(req: IncomingMessage, share: StoredShare) {
  const path = `/s/${share.token}`
  return {
    enabled: true,
    token: share.token,
    code: share.code,
    path,
    links: lanLinks(req, path),
  }
}

function pagePayload(task: StoredTask) {
  return {
    title: task.title,
    body: task.body,
    due: task.due,
    tags: task.tags,
    kind: task.category === 'note' ? 'note' : task.category === 'draft' ? 'draft' : 'plan',
  }
}

function shareCookie(secret: string, share: StoredShare, secure: boolean): string {
  const payload = Buffer.from(
    JSON.stringify({ t: share.token, u: share.updatedAt, e: Date.now() + SESSION_MS }),
    'utf8',
  ).toString('base64url')
  const sig = createHmac('sha256', Buffer.from(secret, 'hex')).update(payload).digest('base64url')
  const parts = [
    `${cookieName(share.token)}=${payload}.${sig}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${SESSION_MS / 1000}`,
  ]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

function cookieMatches(secret: string, header: string | undefined, share: StoredShare): boolean {
  const raw = readCookie(header, cookieName(share.token))
  if (!raw) return false
  const dot = raw.lastIndexOf('.')
  if (dot <= 0) return false
  const payload = raw.slice(0, dot)
  const sig = raw.slice(dot + 1)
  const expected = createHmac('sha256', Buffer.from(secret, 'hex')).update(payload).digest('base64url')
  const actual = Buffer.from(sig)
  const wanted = Buffer.from(expected)
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) return false
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return false
  }
  if (!isRecord(parsed) || parsed.t !== share.token || parsed.u !== share.updatedAt) return false
  return typeof parsed.e === 'number' && parsed.e > Date.now()
}

function codesMatch(expected: string, given: string): boolean {
  const left = Buffer.from(normalizeCode(expected))
  const right = Buffer.from(normalizeCode(given))
  if (left.length === 0 || left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function normalizeCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

function tooMany(token: string): boolean {
  const slot = attempts.get(token)
  return Boolean(slot && slot.reset > Date.now() && slot.count >= 30)
}

function markFail(token: string) {
  const now = Date.now()
  const slot = attempts.get(token)
  if (!slot || slot.reset <= now) {
    attempts.set(token, { count: 1, reset: now + 10 * 60 * 1000 })
    return
  }
  slot.count += 1
}

function lanLinks(req: IncomingMessage, path: string): string[] {
  const host = req.headers.host ?? ''
  const hostname = hostnameOf(host)
  if (hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '::1') return []
  const port = portOf(host)
  const suffix = port ? `:${port}` : ''
  const links: string[] = []
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    if (/^(docker|podman|br-|veth|virbr|cni|flannel|vboxnet|vmnet)/i.test(name)) continue
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4') continue
      links.push(`http://${entry.address}${suffix}${path}`)
    }
  }
  return links
}

function hostnameOf(host: string): string {
  if (host.startsWith('[')) {
    const end = host.indexOf(']')
    return end === -1 ? host : host.slice(1, end)
  }
  return host.replace(/:\d+$/, '')
}

function portOf(host: string): string {
  if (host.startsWith('[')) {
    const end = host.indexOf(']')
    const rest = end === -1 ? '' : host.slice(end + 1)
    return rest.startsWith(':') ? rest.slice(1) : ''
  }
  const index = host.lastIndexOf(':')
  return index === -1 ? '' : host.slice(index + 1)
}

function isHttps(req: IncomingMessage): boolean {
  const forwarded = req.headers['x-forwarded-proto']
  const proto = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim()
  if (proto === 'https') return true
  return 'encrypted' in req.socket && Boolean(req.socket.encrypted)
}

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new ShareHttp(404, '这个页面没有开放')
  }
}

function methodNotAllowed(res: ServerResponse, allow: string): boolean {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
  return true
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('referrer-policy', 'no-referrer')
  res.end(JSON.stringify(body))
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 32_000) {
        reject(new ShareHttp(400, '内容过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (raw.trim() === '') {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new ShareHttp(400, '数据格式不正确'))
      }
    })
    req.on('error', reject)
  })
}

function cookieName(token: string): string {
  return `anye_share_${token}`
}

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const trimmed = part.trim()
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    if (trimmed.slice(0, eq) !== name) continue
    return trimmed.slice(eq + 1)
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
