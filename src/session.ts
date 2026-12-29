type SessionPayload = { accessToken: string; expiresIn: number; username: string }

let accessToken = ''
let username = ''
let refreshFlight: Promise<boolean> | null = null
const loggedOut = new Set<() => void>()

export function currentUsername(): string {
  return username
}

export function onLoggedOut(listener: () => void): () => void {
  loggedOut.add(listener)
  return () => loggedOut.delete(listener)
}

export async function bootAuth(): Promise<'setup' | 'login' | 'ready'> {
  const response = await fetch('/api/auth/status')
  if (!response.ok) throw new Error('没能读取登录状态')
  const payload: unknown = await response.json()
  if (!isRecord(payload) || typeof payload.ready !== 'boolean') throw new Error('登录状态无法识别')
  if (!payload.ready) return 'setup'
  return (await refreshSession()) ? 'ready' : 'login'
}

export async function setupAccount(nextUsername: string, password: string): Promise<void> {
  const response = await fetch('/api/auth/setup', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: nextUsername, password }),
  })
  await applyResponse(response, '没能设置账号')
}

export async function login(nextUsername: string, password: string): Promise<void> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: nextUsername, password }),
  })
  await applyResponse(response, '没能登录')
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const response = await apiFetch('/api/auth/password', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  })
  await applyResponse(response, '没能修改密码')
}

export async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined)
  forget()
}

export function refreshSession(): Promise<boolean> {
  refreshFlight ??= refreshOnce().finally(() => {
    refreshFlight = null
  })
  return refreshFlight
}

export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, withAccess(init))
  if (response.status !== 401 || (url.startsWith('/api/auth/') && url !== '/api/auth/password')) return response
  const detail: unknown = await response.clone().json().catch(() => null)
  if (isRecord(detail) && typeof detail.error === 'string' && detail.error !== '需要登录') return response
  const refreshed = await refreshSession()
  if (!refreshed) {
    forget()
    return response
  }
  return fetch(url, withAccess(init))
}

async function refreshOnce(): Promise<boolean> {
  const response = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
  if (!response.ok) return false
  return remember(await response.json())
}

async function applyResponse(response: Response, fallback: string): Promise<void> {
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok || !remember(payload)) {
    throw new Error(messageFrom(payload) ?? fallback)
  }
}

function remember(payload: unknown): boolean {
  if (!isSession(payload)) return false
  accessToken = payload.accessToken
  username = payload.username
  return true
}

function forget() {
  accessToken = ''
  username = ''
  for (const listener of loggedOut) listener()
}

function withAccess(init?: RequestInit): RequestInit {
  const headers = new Headers()
  copyHeaders(headers, init?.headers)
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`)
  if (!headers.has('x-myplans-client')) headers.set('x-myplans-client', 'browser')
  return { ...init, headers, credentials: init?.credentials ?? 'same-origin' }
}

function copyHeaders(target: Headers, source: HeadersInit | undefined) {
  if (!source) return
  if (source instanceof Headers) {
    source.forEach((value, key) => target.set(key, headerValue(value)))
    return
  }
  if (Array.isArray(source)) {
    for (const [key, value] of source) target.set(key, headerValue(value))
    return
  }
  for (const [key, value] of Object.entries(source)) target.set(key, headerValue(String(value)))
}

function headerValue(value: string): string {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 255) return encodeURIComponent(value)
  }
  return value
}

function isSession(value: unknown): value is SessionPayload {
  return isRecord(value) && typeof value.accessToken === 'string' && typeof value.expiresIn === 'number' && typeof value.username === 'string'
}

function messageFrom(payload: unknown): string | null {
  return isRecord(payload) && typeof payload.error === 'string' ? payload.error : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
