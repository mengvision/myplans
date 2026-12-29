import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { hasScope, type Actor } from './actor.ts'
import { actorFromPat } from './pat.ts'
import { openTaskStore } from './store.ts'

const ACCESS_MS = 15 * 60 * 1000
const REFRESH_MS = 30 * 24 * 60 * 60 * 1000
const COOKIE = 'anye_refresh'
const attempts = new Map<string, { count: number; reset: number }>()

class AuthHttp extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function handleAuth(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
  if (!pathname.startsWith('/api/auth')) return false
  try {
    const store = openTaskStore()
    if (pathname === '/api/auth/status') {
      if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
      send(res, 200, { ready: Boolean(store.getOwner()) })
      return true
    }
    if (pathname === '/api/auth/setup') {
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const body = await readJson(req)
      const username = readUsername(body)
      const password = readPassword(body)
      if (store.getOwner()) throw new AuthHttp(409, '已经设置过账号')
      if (!store.createOwner(username, hashPassword(password))) {
        if (store.getOwner()) throw new AuthHttp(409, '已经设置过账号')
        throw new AuthHttp(500, '没能完成登录操作')
      }
      sendSession(req, res, store, username)
      return true
    }
    if (pathname === '/api/auth/login') {
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      if (tooMany(clientIp(req))) throw new AuthHttp(429, '试得太多了，请过一会儿再试')
      const body = await readJson(req)
      const username = readUsername(body)
      const password = readPassword(body)
      const owner = store.getOwner()
      const hash = owner?.passwordHash ?? hashPassword(password)
      const matches = owner ? verifyPassword(password, hash) && owner.username === username : false
      if (!matches) {
        markFail(clientIp(req))
        throw new AuthHttp(401, '用户名或密码不正确')
      }
      if (!owner) throw new AuthHttp(401, '用户名或密码不正确')
      attempts.delete(clientIp(req))
      store.purgeSpent(Date.now() - REFRESH_MS)
      sendSession(req, res, store, owner.username)
      return true
    }
    if (pathname === '/api/auth/refresh') {
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const current = readCookie(req.headers.cookie, COOKIE)
      const rotated = current ? rotateRefresh(store, current, userAgent(req)) : null
      if (!rotated) {
        clearCookie(res, isHttps(req))
        throw new AuthHttp(401, '需要登录')
      }
      send(res, 200, accessPayload(store.secret(), rotated.username), refreshCookie(rotated.token, isHttps(req)))
      return true
    }
    if (pathname === '/api/auth/logout') {
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const current = readCookie(req.headers.cookie, COOKIE)
      if (current) store.takeSession(digest(current))
      clearCookie(res, isHttps(req))
      send(res, 200, { ok: true })
      return true
    }
    if (pathname === '/api/auth/password') {
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const username = accessUsername(req, store)
      if (!username) throw new AuthHttp(401, '需要登录')
      if (tooMany(clientIp(req))) throw new AuthHttp(429, '试得太多了，请过一会儿再试')
      const body = await readJson(req)
      const owner = store.getOwner()
      if (!owner || owner.username !== username || !isRecord(body) || typeof body.currentPassword !== 'string') {
        throw new AuthHttp(400, '数据格式不正确')
      }
      if (!verifyPassword(body.currentPassword, owner.passwordHash)) {
        markFail(clientIp(req))
        throw new AuthHttp(401, '当前密码不正确')
      }
      const next = readPassword({ password: body.newPassword })
      store.replaceOwnerPassword(hashPassword(next))
      store.revokeSessions()
      attempts.delete(clientIp(req))
      sendSession(req, res, store, owner.username)
      return true
    }
    send(res, 404, { error: '没有这个接口' })
  } catch (error) {
    if (res.headersSent) throw error
    const status = error instanceof AuthHttp ? error.status : 500
    send(res, status, { error: error instanceof AuthHttp ? error.message : '没能完成登录操作' })
  }
  return true
}

export function authenticate(req: IncomingMessage): Actor | null {
  const store = openTaskStore()
  const header = req.headers.authorization
  if (header?.startsWith('Bearer ')) {
    const token = header.slice(7).trim()
    const pat = actorFromPat(token)
    if (pat) return pat
  }
  const username = accessUsername(req, store)
  if (!username) return null
  return { kind: 'session', id: username, name: username, scopes: 'all' }
}

export function requireAccess(req: IncomingMessage, res: ServerResponse, scope?: string): Actor | null {
  const actor = authenticate(req)
  if (!actor) {
    send(res, 401, { error: '需要登录' })
    return null
  }
  if (scope && !hasScope(actor, scope)) {
    send(res, 403, { error: '没有这项权限' })
    return null
  }
  return actor
}

function sendSession(req: IncomingMessage, res: ServerResponse, store: ReturnType<typeof openTaskStore>, username: string) {
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  store.insertSession({
    id: randomBytes(16).toString('base64url'),
    tokenHash: digest(token),
    createdAt: now,
    expiresAt: now + REFRESH_MS,
    userAgent: userAgent(req),
  })
  send(res, 200, accessPayload(store.secret(), username), refreshCookie(token, isHttps(req)))
}

function rotateRefresh(store: ReturnType<typeof openTaskStore>, token: string, agent: string) {
  const hash = digest(token)
  if (store.isSpent(hash)) {
    store.revokeSessions()
    return null
  }
  const existing = store.takeSession(hash)
  if (!existing) return null
  store.rememberSpent(hash)
  const owner = store.getOwner()
  if (!owner) return null
  const next = randomBytes(32).toString('base64url')
  const now = Date.now()
  store.insertSession({
    id: randomBytes(16).toString('base64url'),
    tokenHash: digest(next),
    createdAt: now,
    expiresAt: now + REFRESH_MS,
    userAgent: agent,
  })
  return { token: next, username: owner.username }
}

function accessPayload(secret: string, username: string) {
  return { accessToken: signAccess(secret, username), expiresIn: ACCESS_MS / 1000, username }
}

function accessUsername(req: IncomingMessage, store: ReturnType<typeof openTaskStore>): string | null {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) return null
  const username = verifyAccess(store.secret(), header.slice(7).trim())
  const owner = store.getOwner()
  if (!username || !owner || owner.username !== username) return null
  return username
}

function signAccess(secret: string, username: string): string {
  const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: username, exp: Date.now() + ACCESS_MS })}`
  return `${body}.${sign(secret, body)}`
}

function verifyAccess(secret: string, token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [header, payload, sig] = parts
  if (!header || !payload || !sig) return null
  const expected = sign(secret, `${header}.${payload}`)
  const actual = Buffer.from(sig)
  const wanted = Buffer.from(expected)
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!isRecord(parsed) || typeof parsed.sub !== 'string' || typeof parsed.exp !== 'number') return null
  if (parsed.exp <= Date.now()) return null
  return parsed.sub
}

function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 })
  return `scrypt:16384:8:1:${salt.toString('hex')}:${hash.toString('hex')}`
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const n = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  if (!parts[4] || !parts[5] || n !== 16384 || r !== 8 || p !== 1) return false
  let salt: Buffer
  let expected: Buffer
  try {
    salt = Buffer.from(parts[4], 'hex')
    expected = Buffer.from(parts[5], 'hex')
  } catch {
    return false
  }
  if (salt.length === 0 || expected.length === 0) return false
  const actual = scryptSync(password, salt, expected.length, { N: n, r, p })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function hasControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) < 32) return true
  }
  return false
}

function readUsername(body: unknown): string {
  if (!isRecord(body) || typeof body.username !== 'string') throw new AuthHttp(400, '数据格式不正确')
  const username = body.username.trim()
  if (username.length < 1 || username.length > 32 || hasControl(username)) {
    throw new AuthHttp(400, '用户名需要 1 到 32 个字符')
  }
  return username
}

function readPassword(body: unknown): string {
  if (!isRecord(body) || typeof body.password !== 'string') throw new AuthHttp(400, '数据格式不正确')
  if (body.password.length < 8 || body.password.length > 200) throw new AuthHttp(400, '密码至少 8 位')
  return body.password
}

function digest(token: string): string {
  return createHmac('sha256', 'anye-refresh').update(token).digest('hex')
}

function sign(secret: string, value: string): string {
  return createHmac('sha256', Buffer.from(secret, 'hex')).update(value).digest('base64url')
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function refreshCookie(token: string, secure: boolean): string {
  const parts = [`${COOKIE}=${token}`, 'HttpOnly', 'SameSite=Lax', 'Path=/api/auth', `Max-Age=${REFRESH_MS / 1000}`]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

function clearCookie(res: ServerResponse, secure: boolean) {
  res.setHeader('set-cookie', refreshCookie('', secure).replace(`Max-Age=${REFRESH_MS / 1000}`, 'Max-Age=0'))
}

function userAgent(req: IncomingMessage): string {
  const value = req.headers['user-agent']
  return (Array.isArray(value) ? value[0] : value ?? '').slice(0, 200)
}

function clientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? 'local'
}

function tooMany(ip: string): boolean {
  const slot = attempts.get(ip)
  return Boolean(slot && slot.reset > Date.now() && slot.count >= 10)
}

function markFail(ip: string) {
  const now = Date.now()
  const slot = attempts.get(ip)
  if (!slot || slot.reset <= now) {
    attempts.set(ip, { count: 1, reset: now + 15 * 60 * 1000 })
    return
  }
  slot.count += 1
}

function isHttps(req: IncomingMessage): boolean {
  const forwarded = req.headers['x-forwarded-proto']
  const proto = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim()
  if (proto === 'https') return true
  return 'encrypted' in req.socket && Boolean(req.socket.encrypted)
}

function methodNotAllowed(res: ServerResponse, allow: string): boolean {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
  return true
}

function send(res: ServerResponse, status: number, body: unknown, cookie?: string) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  if (cookie) res.setHeader('set-cookie', cookie)
  res.end(JSON.stringify(body))
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 32_000) {
        reject(new AuthHttp(400, '内容过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new AuthHttp(400, '数据格式不正确'))
      }
    })
    req.on('error', reject)
  })
}

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const trimmed = part.trim()
    const eq = trimmed.indexOf('=')
    if (eq === -1 || trimmed.slice(0, eq) !== name) continue
    return trimmed.slice(eq + 1)
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
