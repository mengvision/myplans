export const ALL_SCOPES = [
  'daily:read',
  'daily:write',
  'plans:read',
  'plans:write',
  'notes:read',
  'notes:write',
  'drafts:read',
  'drafts:write',
  'meta:read',
  'meta:write',
  'shares:read',
  'shares:write',
  'audit:read',
  'history:read',
  'history:restore',
] as const

export type Scope = (typeof ALL_SCOPES)[number]

export type Actor = {
  kind: 'session' | 'pat'
  id: string
  name: string
  scopes: 'all' | Set<string>
}

export type RequestMeta = {
  actor: Actor
  source: string
  action: string
  ip: string
}

export function isScope(value: string): value is Scope {
  return (ALL_SCOPES as readonly string[]).includes(value)
}

export function hasScope(actor: Actor, scope: string): boolean {
  if (actor.scopes === 'all') return true
  if (actor.scopes.has(scope)) return true
  if (scope.endsWith(':read')) {
    const write = `${scope.slice(0, -5)}:write`
    if (actor.scopes.has(write)) return true
  }
  return false
}

export function parseScopes(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) return []
  const scopes: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string' || !isScope(item) || seen.has(item)) continue
    seen.add(item)
    scopes.push(item)
  }
  return scopes
}

export function resourceScope(category: string, write: boolean): Scope {
  const kind = category === 'log' ? 'daily' : category === 'note' ? 'notes' : category === 'draft' ? 'drafts' : 'plans'
  return `${kind}:${write ? 'write' : 'read'}`
}
