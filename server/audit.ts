import type { IncomingMessage } from 'node:http'
import type { Actor } from './actor.ts'
import { clientIp, querySummary, requestAction, requestSource } from './http.ts'
import { openTaskStore } from './store.ts'

export function writeAudit(input: {
  req: IncomingMessage
  actor: Actor | null
  status: number
  action?: string
  resource?: string | null
  resourceId?: string | null
  rev?: number | null
}) {
  const store = openTaskStore()
  const actor = input.actor
  store.insertAudit({
    createdAt: Date.now(),
    source: requestSource(input.req),
    actorKind: actor?.kind ?? 'none',
    actorId: actor?.id ?? '',
    actorName: actor?.name ?? '',
    action: input.action ?? requestAction(input.req, `${input.req.method ?? 'GET'} ${pathOf(input.req)}`),
    method: input.req.method ?? 'GET',
    path: pathOf(input.req),
    resource: input.resource ?? null,
    resourceId: input.resourceId ?? null,
    querySummary: querySummary(input.req) || null,
    status: input.status,
    rev: input.rev ?? null,
    ip: clientIp(input.req),
  })
}

export function listAudit(filter: { from?: number; to?: number; source?: string; patId?: string; limit?: number }) {
  return openTaskStore().listAudit({
    from: filter.from,
    to: filter.to,
    source: filter.source,
    patId: filter.patId,
    limit: Math.min(Math.max(filter.limit ?? 100, 1), 500),
  })
}

function pathOf(req: IncomingMessage): string {
  return new URL(req.url ?? '/', 'http://127.0.0.1').pathname
}
