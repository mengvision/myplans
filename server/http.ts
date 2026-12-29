import type { IncomingMessage, ServerResponse } from 'node:http'

export class HttpError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

export function methodNotAllowed(res: ServerResponse, allow: string) {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

export function readBody(req: IncomingMessage, limit = 2_000_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new HttpError(400, '内容过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export async function readJson(req: IncomingMessage, limit = 2_000_000): Promise<unknown> {
  const raw = await readBody(req, limit)
  if (raw.trim() === '') return {}
  try {
    return JSON.parse(raw) as unknown
  } catch {
    throw new HttpError(400, '数据格式不正确')
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function clientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? 'local'
}

export function headerText(req: IncomingMessage, name: string): string {
  const value = req.headers[name]
  return (Array.isArray(value) ? value[0] : value ?? '').trim()
}

export function requestSource(req: IncomingMessage): string {
  const source = headerText(req, 'x-myplans-client').toLowerCase()
  if (source === 'cli' || source === 'mcp-stdio' || source === 'mcp-http' || source === 'browser' || source === 'api') {
    return source
  }
  return 'api'
}

const ACTION_LABELS: Record<string, string> = {
  'open-workspace': '打开工作区',
  'save-tasks': '保存任务',
  'save-categories': '保存分类',
  'save-groups': '保存分组',
  'seal-history': '封存版本',
  'create-pat': '创建访问令牌',
  'restore-history': '恢复版本',
}

export function requestAction(req: IncomingMessage, fallback: string): string {
  const raw = headerText(req, 'x-myplans-action')
  if (!raw) return fallback
  let action = raw
  try {
    action = decodeURIComponent(raw)
  } catch {
    action = raw
  }
  return ACTION_LABELS[action] ?? action
}

export function wantsLiveSave(req: IncomingMessage): boolean {
  return headerText(req, 'x-myplans-seal').toLowerCase() === 'live'
}

export function queryOf(req: IncomingMessage): URLSearchParams {
  return new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
}

export function querySummary(req: IncomingMessage): string {
  const params = queryOf(req)
  const parts: string[] = []
  for (const [key, value] of params) {
    if (key === 'code' || key === 'token') continue
    parts.push(`${key}=${value.slice(0, 80)}`)
  }
  return parts.join('&').slice(0, 300)
}
