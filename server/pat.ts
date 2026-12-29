import { createHmac, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { parseScopes, type Actor } from './actor.ts'
import { writeAudit } from './audit.ts'
import { HttpError, isRecord, methodNotAllowed, readJson, send } from './http.ts'
import { openTaskStore, type StoredPat } from './store.ts'

const PREFIX = 'mpat_'

export function hashPat(token: string): string {
  return createHmac('sha256', 'anye-pat').update(token).digest('hex')
}

export function actorFromPat(token: string): Actor | null {
  if (!token.startsWith(PREFIX)) return null
  const store = openTaskStore()
  const pat = store.getPatByHash(hashPat(token))
  if (!pat || pat.revokedAt) return null
  if (pat.expiresAt && pat.expiresAt <= Date.now()) return null
  store.touchPat(pat.id, Date.now())
  return { kind: 'pat', id: pat.id, name: pat.name, scopes: new Set(pat.scopes) }
}

export async function handlePat(req: IncomingMessage, res: ServerResponse, actor: Actor | null): Promise<boolean> {
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
  if (pathname !== '/api/pats' && !pathname.startsWith('/api/pats/')) return false
  try {
    if (!actor || actor.kind !== 'session') throw new HttpError(401, '需要登录')
    if (pathname === '/api/pats') {
      if (req.method === 'GET') {
        send(res, 200, { pats: openTaskStore().listPats().map(publicPat) })
        writeAudit({ req, actor, status: 200, action: '列出访问令牌', resource: 'pat' })
        return true
      }
      if (req.method === 'POST') {
        const body = await readJson(req, 32_000)
        if (!isRecord(body) || typeof body.name !== 'string') throw new HttpError(400, '数据格式不正确')
        const name = body.name.trim().slice(0, 40)
        if (!name) throw new HttpError(400, '请填写令牌名称')
        const scopes = parseScopes(body.scopes)
        if (scopes.length === 0) throw new HttpError(400, '请至少选择一项权限')
        const expiresAt = readExpiry(body.expiresAt)
        const token = `${PREFIX}${randomBytes(32).toString('base64url')}`
        const pat: StoredPat = {
          id: randomBytes(12).toString('base64url'),
          name,
          tokenHash: hashPat(token),
          scopes,
          createdAt: Date.now(),
          expiresAt,
          lastUsedAt: null,
          revokedAt: null,
        }
        openTaskStore().insertPat(pat)
        send(res, 200, { pat: publicPat(pat), token })
        writeAudit({ req, actor, status: 200, action: '创建访问令牌', resource: 'pat', resourceId: pat.id })
        return true
      }
      methodNotAllowed(res, 'GET, POST')
      return true
    }
    const id = decodeURIComponent(pathname.slice('/api/pats/'.length))
    if (req.method !== 'DELETE') {
      methodNotAllowed(res, 'DELETE')
      return true
    }
    if (!openTaskStore().revokePat(id)) throw new HttpError(404, '没有这个令牌')
    send(res, 200, { ok: true })
    writeAudit({ req, actor, status: 200, action: '吊销访问令牌', resource: 'pat', resourceId: id })
    return true
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500
    send(res, status, { error: error instanceof HttpError ? error.message : '没能完成令牌操作' })
    writeAudit({ req, actor, status, action: '访问令牌操作' })
    return true
  }
}

function publicPat(pat: StoredPat) {
  return {
    id: pat.id,
    name: pat.name,
    scopes: pat.scopes,
    createdAt: pat.createdAt,
    expiresAt: pat.expiresAt,
    lastUsedAt: pat.lastUsedAt,
    revokedAt: pat.revokedAt,
  }
}

function readExpiry(value: unknown): number | null {
  if (value == null || value === '') return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const time = Date.parse(value)
    if (Number.isFinite(time)) return time
  }
  throw new HttpError(400, '过期时间不正确')
}
