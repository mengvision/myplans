import type { IncomingMessage, ServerResponse } from 'node:http'
import { hasScope, type Actor } from './actor.ts'
import { writeAudit, listAudit } from './audit.ts'
import {
  appendDaily,
  readDay,
  replaceDay,
  resolveDay,
  resolveMonth,
  resolveRange,
  resolveWeek,
  resolveYear,
  searchDaily,
  sliceDaily,
  todayISO,
  type DailyPeriod,
} from './daily.ts'
import {
  commitNow,
  currentRev,
  ensureHistory,
  getHistory,
  listHistory,
  markLive,
  readLive,
  restoreRevision,
  sealPending,
  workspaceAt,
  type CommitActor,
} from './history.ts'
import { HttpError, isRecord, methodNotAllowed, queryOf, readJson, send, wantsLiveSave } from './http.ts'
import { openTaskStore, parseCategories, parseGroups, parseTasks, type StoredTask } from './store.ts'

type Kind = 'plans' | 'notes' | 'drafts'

export async function handleResources(req: IncomingMessage, res: ServerResponse, actor: Actor): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const pathname = url.pathname
  if (!pathname.startsWith('/api/')) return false
  if (
    pathname === '/api/tasks' ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/media') ||
    pathname.startsWith('/api/s/') ||
    pathname.startsWith('/api/pats')
  ) {
    return false
  }

  ensureHistory()
  const commitActor: CommitActor = { actor, source: sourceOf(req) }

  try {
    if (pathname === '/api/sync') return handleSync(req, res, actor)
    if (pathname === '/api/history/seal') return handleSeal(req, res, actor, commitActor)
    if (pathname === '/api/history' || pathname.startsWith('/api/history/')) return await handleHistory(req, res, actor, commitActor, pathname)
    if (pathname === '/api/audit') return handleAudit(req, res, actor)
    if (pathname === '/api/daily' || pathname.startsWith('/api/daily/')) return await handleDaily(req, res, actor, commitActor, pathname)
    if (pathname === '/api/groups') return await handleMeta(req, res, actor, commitActor, 'groups')
    if (pathname === '/api/categories') return await handleMeta(req, res, actor, commitActor, 'categories')
    if (pathname === '/api/order') return await handleOrder(req, res, actor, commitActor)
    const collection = pathname.match(/^\/api\/(plans|notes|drafts)$/)
    if (collection) return await handleCollection(req, res, actor, commitActor, collection[1] as Kind)
    const item = pathname.match(/^\/api\/(plans|notes|drafts)\/([^/]+)$/)
    if (item) return await handleItem(req, res, actor, commitActor, item[1] as Kind, decodeURIComponent(item[2] ?? ''))
    return false
  } catch (error) {
    const status = error instanceof HttpError ? error.status : error instanceof Error && /格式|没有这个版本|没有这条/.test(error.message) ? 400 : 500
    const message = error instanceof Error ? error.message : '没能完成操作'
    send(res, status, { error: status === 500 ? message : message })
    audit(req, actor, status)
    return true
  }
}

function handleSync(req: IncomingMessage, res: ServerResponse, _actor: Actor) {
  if (req.method !== 'GET') return methodDone(res, 'GET')
  const since = Number(queryOf(req).get('since') ?? '0')
  const rev = currentRev()
  send(res, 200, { rev, changed: !Number.isFinite(since) || rev !== since, liveRev: rev })
  return true
}

function handleSeal(req: IncomingMessage, res: ServerResponse, actor: Actor, commitActor: CommitActor) {
  if (req.method !== 'POST') return methodDone(res, 'POST')
  const rev = sealPending(commitActor)
  send(res, 200, { rev: rev ?? currentRev() })
  audit(req, actor, 200, { action: '封存版本', rev: rev ?? currentRev() })
  return true
}

async function handleHistory(
  req: IncomingMessage,
  res: ServerResponse,
  actor: Actor,
  commitActor: CommitActor,
  pathname: string,
) {
  if (pathname === '/api/history') {
    need(actor, 'history:read')
    if (req.method !== 'GET') return methodDone(res, 'GET')
    const limit = Number(queryOf(req).get('limit') ?? '50')
    const before = queryOf(req).get('before')
    send(res, 200, { revisions: listHistory(Number.isFinite(limit) ? limit : 50, before ? Number(before) : undefined) })
    audit(req, actor, 200, { action: '查看历史', resource: 'history' })
    return true
  }
  const restore = pathname.match(/^\/api\/history\/(\d+)\/restore$/)
  if (restore) {
    need(actor, 'history:restore')
    if (req.method !== 'POST') return methodDone(res, 'POST')
    const body = await readJson(req)
    const target =
      isRecord(body) && typeof body.resource === 'string' && typeof body.id === 'string'
        ? { resource: body.resource, id: body.id }
        : undefined
    if (target) need(actor, target.resource === 'daily' ? 'daily:write' : 'plans:write')
    const rev = restoreRevision(commitActor, Number(restore[1]), target)
    send(res, 200, { rev, workspace: publicWorkspace(readLive()) })
    audit(req, actor, 200, { action: '恢复版本', resource: 'history', resourceId: restore[1], rev })
    return true
  }
  const one = pathname.match(/^\/api\/history\/(\d+)$/)
  if (!one) return false
  need(actor, 'history:read')
  if (req.method !== 'GET') return methodDone(res, 'GET')
  const found = getHistory(Number(one[1]))
  if (!found) throw new HttpError(404, '没有这个版本')
  send(res, 200, { revision: found.revision, workspace: publicWorkspace(found.workspace), changes: found.changes })
  audit(req, actor, 200, { action: '查看版本', resource: 'history', resourceId: one[1] })
  return true
}

function handleAudit(req: IncomingMessage, res: ServerResponse, actor: Actor) {
  need(actor, 'audit:read')
  if (req.method !== 'GET') return methodDone(res, 'GET')
  const query = queryOf(req)
  const rows = listAudit({
    from: numberOrUndef(query.get('from')),
    to: numberOrUndef(query.get('to')),
    source: query.get('client') ?? query.get('source') ?? undefined,
    patId: query.get('patId') ?? undefined,
    limit: numberOrUndef(query.get('limit')) ?? 100,
  })
  send(res, 200, { entries: rows })
  audit(req, actor, 200, { action: '查看审计', resource: 'audit' })
  return true
}

async function handleDaily(req: IncomingMessage, res: ServerResponse, actor: Actor, commitActor: CommitActor, pathname: string) {
  const at = queryOf(req).get('at')
  const daily = dailyTask(at)
  if (pathname === '/api/daily') {
    if (req.method === 'GET') {
      need(actor, 'daily:read')
      send(res, 200, { task: daily, rev: at ? workspaceAt(at).rev : currentRev() })
      audit(req, actor, 200, { action: '读取 Daily', resource: 'daily', resourceId: daily.id })
      return true
    }
    if (req.method === 'PATCH') {
      need(actor, 'daily:write')
      const body = await readJson(req)
      if (!isRecord(body) || typeof body.body !== 'string') throw new HttpError(400, '数据格式不正确')
      const next = { ...daily, body: body.body, title: typeof body.title === 'string' ? body.title : daily.title }
      const rev = saveTask(req, commitActor, next, '更新 Daily')
      send(res, 200, { task: next, rev })
      audit(req, actor, 200, { action: '更新 Daily', resource: 'daily', resourceId: next.id, rev })
      return true
    }
    return methodDone(res, 'GET, PATCH')
  }

  if (req.method !== 'GET' && !(req.method === 'PATCH' && pathname.startsWith('/api/daily/days/'))) {
    if (pathname === '/api/daily/append' && req.method === 'POST') {
      need(actor, 'daily:write')
      const body = await readJson(req)
      if (!isRecord(body) || typeof body.text !== 'string') throw new HttpError(400, '数据格式不正确')
      const date = typeof body.date === 'string' ? body.date : todayISO()
      const next = { ...dailyTask(null), body: appendDaily(dailyTask(null).body, body.text, date) }
      const rev = saveTask(req, commitActor, next, `追加 Daily ${date}`)
      send(res, 200, { task: next, day: readDay(next.body, date), rev })
      audit(req, actor, 200, { action: '追加 Daily', resource: 'daily', resourceId: date, rev })
      return true
    }
  }

  need(actor, req.method === 'GET' ? 'daily:read' : 'daily:write')
  const period = dailyPeriod(pathname, queryOf(req))
  if (pathname === '/api/daily/search') {
    if (req.method !== 'GET') return methodDone(res, 'GET')
    const q = queryOf(req).get('q') ?? ''
    send(res, 200, { query: q, days: searchDaily(daily.body, q, period ?? undefined), rev: at ? workspaceAt(at).rev : currentRev() })
    audit(req, actor, 200, { action: '搜索 Daily', resource: 'daily' })
    return true
  }
  const dayMatch = pathname.match(/^\/api\/daily\/days\/([^/]+)$/)
  if (dayMatch) {
    const date = decodeURIComponent(dayMatch[1] ?? '')
    if (req.method === 'GET') {
      const day = readDay(daily.body, date)
      if (!day) throw new HttpError(404, '这一天还没有日记')
      send(res, 200, { day, rev: at ? workspaceAt(at).rev : currentRev() })
      audit(req, actor, 200, { action: '读取 Daily 某天', resource: 'daily', resourceId: date })
      return true
    }
    if (req.method === 'PATCH') {
      const body = await readJson(req)
      if (!isRecord(body) || typeof body.body !== 'string') throw new HttpError(400, '数据格式不正确')
      const live = dailyTask(null)
      const next = { ...live, body: replaceDay(live.body, date, body.body) }
      const rev = saveTask(req, commitActor, next, `更新 Daily ${date}`)
      send(res, 200, { day: readDay(next.body, date), rev })
      audit(req, actor, 200, { action: '更新 Daily 某天', resource: 'daily', resourceId: date, rev })
      return true
    }
    return methodDone(res, 'GET, PATCH')
  }
  if (!period) throw new HttpError(404, '没有这个接口')
  if (req.method !== 'GET') return methodDone(res, 'GET')
  send(res, 200, { ...sliceDaily(daily.body, period), rev: at ? workspaceAt(at).rev : currentRev() })
  audit(req, actor, 200, { action: `读取 Daily ${period.label}`, resource: 'daily' })
  return true
}

async function handleCollection(req: IncomingMessage, res: ServerResponse, actor: Actor, commitActor: CommitActor, kind: Kind) {
  const scope = `${kind}:${req.method === 'GET' ? 'read' : 'write'}` as const
  need(actor, scope)
  const at = queryOf(req).get('at')
  if (req.method === 'GET') {
    const tasks = workspaceAt(at).workspace.tasks.filter((task) => matchKind(task, kind))
    send(res, 200, { tasks, rev: at ? workspaceAt(at).rev : currentRev() })
    audit(req, actor, 200, { action: `列出${labelOf(kind)}`, resource: kind })
    return true
  }
  if (req.method === 'POST') {
    const body = await readJson(req)
    const task = normalizeNew(body, kind)
    const rev = saveTask(req, commitActor, task, `新建${labelOf(kind)}`)
    send(res, 200, { task, rev })
    audit(req, actor, 200, { action: `新建${labelOf(kind)}`, resource: kind, resourceId: task.id, rev })
    return true
  }
  return methodDone(res, 'GET, POST')
}

async function handleItem(
  req: IncomingMessage,
  res: ServerResponse,
  actor: Actor,
  commitActor: CommitActor,
  kind: Kind,
  id: string,
) {
  const at = queryOf(req).get('at')
  if (req.method === 'GET') {
    need(actor, `${kind}:read`)
    const task = workspaceAt(at).workspace.tasks.find((item) => item.id === id && matchKind(item, kind))
    if (!task) throw new HttpError(404, '没有这条记录')
    send(res, 200, { task, rev: at ? workspaceAt(at).rev : currentRev() })
    audit(req, actor, 200, { action: `读取${labelOf(kind)}`, resource: kind, resourceId: id })
    return true
  }
  need(actor, `${kind}:write`)
  const store = openTaskStore()
  const current = store.getTask(id)
  if (!current || current.category === 'log') throw new HttpError(404, '没有这条记录')
  if (req.method === 'PATCH') {
    const body = await readJson(req)
    if (!isRecord(body)) throw new HttpError(400, '数据格式不正确')
    const next = patchTask(current, body)
    const rev = saveTask(req, commitActor, next, `更新${labelOf(kind)}`)
    send(res, 200, { task: next, rev })
    audit(req, actor, 200, { action: `更新${labelOf(kind)}`, resource: kind, resourceId: id, rev })
    return true
  }
  if (req.method === 'DELETE') {
    store.deleteTask(id)
    const rev = finishWrite(req, commitActor, [`task:${id}`], `删除${labelOf(kind)}`)
    send(res, 200, { ok: true, rev })
    audit(req, actor, 200, { action: `删除${labelOf(kind)}`, resource: kind, resourceId: id, rev })
    return true
  }
  return methodDone(res, 'GET, PATCH, DELETE')
}

async function handleMeta(
  req: IncomingMessage,
  res: ServerResponse,
  actor: Actor,
  commitActor: CommitActor,
  kind: 'groups' | 'categories',
) {
  const at = queryOf(req).get('at')
  if (req.method === 'GET') {
    need(actor, 'meta:read')
    const workspace = workspaceAt(at).workspace
    send(res, 200, { [kind]: kind === 'groups' ? workspace.groups : workspace.categories, rev: at ? workspaceAt(at).rev : currentRev() })
    audit(req, actor, 200, { action: `读取${kind === 'groups' ? '分组' : '分类'}`, resource: kind })
    return true
  }
  if (req.method === 'PUT') {
    need(actor, 'meta:write')
    const body = await readJson(req)
    const store = openTaskStore()
    if (kind === 'groups') store.replaceGroups(parseGroups(body))
    else store.replaceCategories(parseCategories(body))
    const rev = finishWrite(req, commitActor, [`${kind}:${kind}`], `更新${kind === 'groups' ? '分组' : '分类'}`)
    send(res, 200, { ok: true, rev })
    audit(req, actor, 200, { action: `更新${kind === 'groups' ? '分组' : '分类'}`, resource: kind, rev })
    return true
  }
  return methodDone(res, 'GET, PUT')
}

async function handleOrder(req: IncomingMessage, res: ServerResponse, actor: Actor, commitActor: CommitActor) {
  need(actor, 'plans:write')
  if (req.method !== 'PUT') return methodDone(res, 'PUT')
  const body = await readJson(req)
  if (!isRecord(body) || !Array.isArray(body.ids) || body.ids.some((id) => typeof id !== 'string')) {
    throw new HttpError(400, '数据格式不正确')
  }
  openTaskStore().setTaskOrder(body.ids as string[])
  const rev = finishWrite(req, commitActor, ['order:tasks'], '调整顺序')
  send(res, 200, { ok: true, rev })
  audit(req, actor, 200, { action: '调整顺序', resource: 'plans', rev })
  return true
}

function saveTask(req: IncomingMessage, actor: CommitActor, task: StoredTask, summary: string): number | null {
  openTaskStore().upsertTask(task)
  const key = `${task.category === 'log' ? 'daily' : 'task'}:${task.id}`
  return finishWrite(req, actor, [key], summary)
}

function finishWrite(req: IncomingMessage, actor: CommitActor, resources: string[], summary: string): number | null {
  if (actor.actor.kind === 'session' && wantsLiveSave(req)) {
    for (const resource of resources) markLive(actor, resource, summary)
    return currentRev()
  }
  return commitNow(actor, resources, summary)
}

function dailyTask(at: string | null): StoredTask {
  const tasks = workspaceAt(at).workspace.tasks
  const found = tasks.find((task) => task.category === 'log')
  if (found) return found
  if (at) throw new HttpError(404, '这一版还没有 Daily')
  const created: StoredTask = {
    id: 'log',
    title: 'Daily',
    status: 'plan',
    category: 'log',
    due: '',
    tags: [],
    body: `# ${todayISO()}\n\n`,
    refs: [],
  }
  openTaskStore().upsertTask(created)
  return created
}

function dailyPeriod(pathname: string, query: URLSearchParams): DailyPeriod | null {
  try {
    if (pathname === '/api/daily/weeks/current') return resolveWeek('current')
    if (pathname === '/api/daily/months/current') return resolveMonth('current')
    if (pathname === '/api/daily/years/current') return resolveYear('current')
    const week = pathname.match(/^\/api\/daily\/weeks\/([^/]+)$/)
    if (week) return resolveWeek(decodeURIComponent(week[1] ?? ''))
    const month = pathname.match(/^\/api\/daily\/months\/([^/]+)$/)
    if (month) return resolveMonth(decodeURIComponent(month[1] ?? ''))
    const year = pathname.match(/^\/api\/daily\/years\/([^/]+)$/)
    if (year) return resolveYear(decodeURIComponent(year[1] ?? ''))
    if (pathname === '/api/daily/range' || pathname === '/api/daily/search') {
      const weekToken = query.get('week')
      const monthToken = query.get('month')
      const yearToken = query.get('year')
      const from = query.get('from')
      const to = query.get('to')
      if (weekToken) return resolveWeek(weekToken)
      if (monthToken) return resolveMonth(monthToken)
      if (yearToken) return resolveYear(yearToken)
      if (from || to) return resolveRange(from || '0000-00-00', to || '9999-99-99')
      if (pathname === '/api/daily/range') throw new HttpError(400, '请提供 from 和 to')
      return null
    }
    const day = pathname.match(/^\/api\/daily\/days\/([^/]+)$/)
    if (day) return resolveDay(decodeURIComponent(day[1] ?? ''))
    return null
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : '日期格式不正确')
  }
}

function normalizeNew(body: unknown, kind: Kind): StoredTask {
  if (!isRecord(body)) throw new HttpError(400, '数据格式不正确')
  const category = kind === 'notes' ? 'note' : kind === 'drafts' ? 'draft' : typeof body.category === 'string' ? body.category : 'work'
  const parsed = parseTasks([
    {
      id: typeof body.id === 'string' && body.id.trim() ? body.id : `task-${Date.now().toString(36)}`,
      title: typeof body.title === 'string' ? body.title : '',
      status: typeof body.status === 'string' ? body.status : 'plan',
      category,
      due: typeof body.due === 'string' ? body.due : '',
      tags: Array.isArray(body.tags) ? body.tags : [],
      body: typeof body.body === 'string' ? body.body : '',
      refs: Array.isArray(body.refs) ? body.refs : [],
    },
  ])
  const task = parsed[0]
  if (!task) throw new HttpError(400, '数据格式不正确')
  return task
}

function patchTask(current: StoredTask, body: Record<string, unknown>): StoredTask {
  return parseTasks([
    {
      ...current,
      title: typeof body.title === 'string' ? body.title : current.title,
      status: typeof body.status === 'string' ? body.status : current.status,
      category: typeof body.category === 'string' ? body.category : current.category,
      due: typeof body.due === 'string' ? body.due : current.due,
      tags: Array.isArray(body.tags) ? body.tags : current.tags,
      body: typeof body.body === 'string' ? body.body : current.body,
      refs: Array.isArray(body.refs) ? body.refs : current.refs,
    },
  ])[0] as StoredTask
}

function matchKind(task: StoredTask, kind: Kind): boolean {
  if (kind === 'notes') return task.category === 'note'
  if (kind === 'drafts') return task.category === 'draft'
  return task.category !== 'note' && task.category !== 'draft' && task.category !== 'log'
}

function labelOf(kind: Kind): string {
  return kind === 'notes' ? '感想' : kind === 'drafts' ? '草稿' : '计划'
}

function publicWorkspace(workspace: ReturnType<typeof readLive>) {
  return {
    tasks: workspace.tasks,
    groups: workspace.groups,
    categories: workspace.categories,
  }
}

function need(actor: Actor, scope: string) {
  if (!hasScope(actor, scope)) throw new HttpError(403, '没有这项权限')
}

function audit(
  req: IncomingMessage,
  actor: Actor,
  status: number,
  extra?: { action?: string; resource?: string; resourceId?: string; rev?: number | null },
) {
  writeAudit({ req, actor, status, ...extra })
}

function sourceOf(req: IncomingMessage): string {
  const value = req.headers['x-myplans-client']
  const source = (Array.isArray(value) ? value[0] : value ?? '').trim().toLowerCase()
  return source || 'api'
}

function methodDone(res: ServerResponse, allow: string) {
  methodNotAllowed(res, allow)
  return true
}

function numberOrUndef(value: string | null): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

