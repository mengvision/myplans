import { createHash } from 'node:crypto'
import type { Actor } from './actor.ts'
import {
  openTaskStore,
  type StoredCategory,
  type StoredGroup,
  type StoredShare,
  type StoredTask,
} from './store.ts'

export type Workspace = {
  tasks: StoredTask[]
  groups: StoredGroup[]
  categories: StoredCategory[]
  shares: StoredShare[]
}

export type CommitActor = {
  actor: Actor
  source: string
}

type DiffOp = ['=', number] | ['-', number] | ['+', string[]]

const pending = new Map<string, { resources: Set<string>; actor: CommitActor; summary: string }>()

export function currentRev(): number {
  return openTaskStore().latestRevision()?.rev ?? 0
}

export function ensureHistory() {
  const store = openTaskStore()
  if (store.latestRevision()) return
  const live = readLive()
  const rev = store.insertRevision({
    parentRev: null,
    createdAt: Date.now(),
    actorKind: 'session',
    actorId: 'system',
    actorName: 'system',
    source: 'api',
    summary: '初始快照',
    sealed: true,
  })
  recordWorkspace(rev, emptyWorkspace(), live)
  store.putSnapshot(rev, Date.now(), JSON.stringify(live))
  store.setMeta('history_ready', '1')
}

export function readLive(): Workspace {
  const store = openTaskStore()
  const data = store.read()
  return {
    tasks: data.tasks,
    groups: data.groups,
    categories: data.categories,
    shares: store.listShares(),
  }
}

export function workspaceAt(at?: string | null): { rev: number; workspace: Workspace } {
  ensureHistory()
  if (!at) return { rev: currentRev(), workspace: readLive() }
  const rev = resolveRev(at)
  return { rev, workspace: replay(rev) }
}

export function markLive(actor: CommitActor, resourceKey: string, summary: string) {
  const key = `${actor.actor.kind}:${actor.actor.id}`
  const slot = pending.get(key) ?? { resources: new Set<string>(), actor, summary }
  slot.resources.add(resourceKey)
  slot.actor = actor
  slot.summary = summary
  pending.set(key, slot)
}

export function sealPending(actor: CommitActor, summary?: string): number | null {
  const key = `${actor.actor.kind}:${actor.actor.id}`
  const slot = pending.get(key)
  if (!slot || slot.resources.size === 0) return null
  pending.delete(key)
  return sealResources(actor, [...slot.resources], summary ?? slot.summary)
}

export function commitNow(actor: CommitActor, resources: string[], summary: string): number {
  const key = `${actor.actor.kind}:${actor.actor.id}`
  const slot = pending.get(key)
  if (slot) {
    for (const item of slot.resources) resources.push(item)
    pending.delete(key)
  }
  return sealResources(actor, unique(resources), summary)
}

export function restoreRevision(
  actor: CommitActor,
  rev: number,
  target?: { resource: string; id: string },
): number {
  ensureHistory()
  const past = replay(rev)
  const store = openTaskStore()
  const live = readLive()
  if (!target) {
    applyWorkspace(past)
  } else if (target.resource === 'daily' || target.resource === 'task') {
    const found = past.tasks.find((task) => task.id === target.id)
    if (!found) throw new Error('这一版里没有这条记录')
    store.upsertTask(found)
  } else {
    throw new Error('不能恢复这类资源')
  }
  const resources = target ? [`${target.resource}:${target.id}`] : workspaceKeys(live, past)
  return commitNow(actor, resources, `恢复自 rev ${rev}`)
}

export function listHistory(limit = 50, before?: number) {
  ensureHistory()
  return openTaskStore().listRevisions(limit, before)
}

export function getHistory(rev: number) {
  ensureHistory()
  const revision = openTaskStore().getRevision(rev)
  if (!revision) return null
  return { revision, workspace: replay(rev), changes: openTaskStore().listChanges(rev - 1, rev) }
}

function sealResources(actor: CommitActor, resources: string[], summary: string): number {
  ensureHistory()
  const store = openTaskStore()
  const parent = store.latestRevision()
  const before = parent ? replay(parent.rev) : emptyWorkspace()
  const live = readLive()
  const rev = store.insertRevision({
    parentRev: parent?.rev ?? null,
    createdAt: Date.now(),
    actorKind: actor.actor.kind,
    actorId: actor.actor.id,
    actorName: actor.actor.name,
    source: actor.source,
    summary,
    sealed: true,
  })
  recordSelected(rev, before, live, resources)
  maybeSnapshot(rev, live)
  return rev
}

function recordWorkspace(rev: number, before: Workspace, after: Workspace) {
  recordSelected(rev, before, after, workspaceKeys(before, after))
}

function recordSelected(rev: number, before: Workspace, after: Workspace, resources: string[]) {
  const keys = unique(resources)
  for (const key of keys) {
    const [resource, id] = splitKey(key)
    if (resource === 'groups') writeMetaChange(rev, 'groups', before.groups, after.groups)
    else if (resource === 'categories') writeMetaChange(rev, 'categories', before.categories, after.categories)
    else if (resource === 'share') writeShareChange(rev, id, before, after)
    else writeTaskChange(rev, id, before, after)
  }
}

function writeTaskChange(rev: number, id: string, before: Workspace, after: Workspace) {
  const store = openTaskStore()
  const prev = before.tasks.find((task) => task.id === id) ?? null
  const next = after.tasks.find((task) => task.id === id) ?? null
  if (!next) {
    store.insertChange({
      rev,
      resource: prev?.category === 'log' ? 'daily' : 'task',
      resourceId: id,
      op: 'delete',
      payload: prev ? JSON.stringify(taskPayload(prev)) : null,
      blobHash: null,
      diffText: null,
      isFull: true,
    })
    return
  }
  const resource = next.category === 'log' ? 'daily' : 'task'
  if (resource === 'daily') {
    writeDailyChange(rev, prev?.body ?? '', next)
    return
  }
  const hash = putBody(next.body)
  store.insertChange({
    rev,
    resource,
    resourceId: id,
    op: 'upsert',
    payload: JSON.stringify(taskPayload(next)),
    blobHash: hash,
    diffText: null,
    isFull: true,
  })
}

function writeDailyChange(rev: number, previous: string, next: StoredTask) {
  const store = openTaskStore()
  const count = store.dailyChangeCount()
  const diff = lineDiff(previous, next.body)
  const encoded = JSON.stringify({ from: hashOf(previous), ops: diff })
  const useFull = count % 20 === 0 || encoded.length >= next.body.length * 0.9
  const hash = useFull ? putBody(next.body) : null
  store.insertChange({
    rev,
    resource: 'daily',
    resourceId: next.id,
    op: 'upsert',
    payload: JSON.stringify(taskPayload(next)),
    blobHash: hash,
    diffText: useFull ? null : encoded,
    isFull: useFull,
  })
}

function writeMetaChange(rev: number, resource: 'groups' | 'categories', _before: unknown, after: unknown) {
  openTaskStore().insertChange({
    rev,
    resource,
    resourceId: resource,
    op: 'upsert',
    payload: JSON.stringify(after),
    blobHash: null,
    diffText: JSON.stringify(_before),
    isFull: true,
  })
}

function writeShareChange(rev: number, id: string, _before: Workspace, after: Workspace) {
  const next = after.shares.find((share) => share.taskId === id) ?? null
  openTaskStore().insertChange({
    rev,
    resource: 'share',
    resourceId: id,
    op: next ? 'upsert' : 'delete',
    payload: next ? JSON.stringify(next) : null,
    blobHash: null,
    diffText: null,
    isFull: true,
  })
}

function replay(rev: number): Workspace {
  const store = openTaskStore()
  const snapshot = store.latestSnapshot(rev)
  let workspace = snapshot ? (JSON.parse(snapshot.payload) as Workspace) : emptyWorkspace()
  const from = snapshot?.rev ?? 0
  if (from === rev) return cloneWorkspace(workspace)
  const changes = store.listChanges(from, rev)
  for (const change of changes) {
    workspace = applyChange(workspace, change)
  }
  return workspace
}

function applyChange(workspace: Workspace, change: { resource: string; resourceId: string; op: string; payload: string | null; blobHash: string | null; diffText: string | null; isFull: boolean }): Workspace {
  const next = cloneWorkspace(workspace)
  if (change.resource === 'groups' && change.payload) {
    next.groups = JSON.parse(change.payload) as StoredGroup[]
    return next
  }
  if (change.resource === 'categories' && change.payload) {
    next.categories = JSON.parse(change.payload) as StoredCategory[]
    return next
  }
  if (change.resource === 'share') {
    next.shares = next.shares.filter((share) => share.taskId !== change.resourceId)
    if (change.op !== 'delete' && change.payload) next.shares.push(JSON.parse(change.payload) as StoredShare)
    return next
  }
  next.tasks = next.tasks.filter((task) => task.id !== change.resourceId)
  if (change.op === 'delete') return next
  const payload = change.payload ? (JSON.parse(change.payload) as Omit<StoredTask, 'body'>) : null
  if (!payload) return next
  const body = change.resource === 'daily' ? readDailyBody(change, workspace) : readBody(change.blobHash)
  next.tasks.push({ ...payload, body })
  return next
}

function readDailyBody(change: { blobHash: string | null; diffText: string | null; isFull: boolean; resourceId: string }, workspace: Workspace): string {
  if (change.isFull) return readBody(change.blobHash)
  const previous = workspace.tasks.find((task) => task.id === change.resourceId)?.body ?? ''
  if (!change.diffText) return previous
  const parsed = JSON.parse(change.diffText) as { ops: DiffOp[] }
  return applyDiff(previous, parsed.ops)
}

function applyWorkspace(workspace: Workspace) {
  const store = openTaskStore()
  store.replaceAll(workspace.tasks)
  store.replaceGroups(workspace.groups)
  store.replaceCategories(workspace.categories)
  const liveShares = store.listShares()
  for (const share of liveShares) {
    if (!workspace.shares.some((item) => item.taskId === share.taskId)) store.disableShare(share.taskId)
  }
  for (const share of workspace.shares) {
    const current = store.getShare(share.taskId)
    if (!current) {
      store.enableShare(share.taskId)
    }
    if (share.enabled) store.enableShare(share.taskId)
    else store.disableShare(share.taskId)
  }
}

function maybeSnapshot(rev: number, live: Workspace) {
  const store = openTaskStore()
  const last = store.latestSnapshot()
  const dueCount = !last || rev - last.rev >= 50
  const dueTime = !last || Date.now() - last.createdAt >= 24 * 60 * 60 * 1000
  if (dueCount || dueTime) store.putSnapshot(rev, Date.now(), JSON.stringify(live))
}

function resolveRev(at: string): number {
  if (/^\d+$/.test(at)) {
    const rev = Number(at)
    if (!openTaskStore().getRevision(rev)) throw new Error('没有这个版本')
    return rev
  }
  const time = Date.parse(at)
  if (!Number.isFinite(time)) throw new Error('时间格式不正确')
  const found = openTaskStore().revisionAt(time)
  if (!found) throw new Error('这个时间还没有版本')
  return found.rev
}

function putBody(body: string): string {
  const hash = hashOf(body)
  openTaskStore().putBlob(hash, body)
  return hash
}

function readBody(hash: string | null): string {
  if (!hash) return ''
  return openTaskStore().getBlob(hash) ?? ''
}

function hashOf(body: string): string {
  return createHash('sha256').update(body).digest('hex')
}

function taskPayload(task: StoredTask): Omit<StoredTask, 'body'> {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    category: task.category,
    due: task.due,
    tags: task.tags,
    refs: task.refs,
  }
}

function workspaceKeys(before: Workspace, after: Workspace): string[] {
  const keys = new Set<string>()
  for (const task of [...before.tasks, ...after.tasks]) keys.add(`${task.category === 'log' ? 'daily' : 'task'}:${task.id}`)
  keys.add('groups:groups')
  keys.add('categories:categories')
  for (const share of [...before.shares, ...after.shares]) keys.add(`share:${share.taskId}`)
  return [...keys]
}

function splitKey(key: string): [string, string] {
  const index = key.indexOf(':')
  return [key.slice(0, index), key.slice(index + 1)]
}

function unique(items: string[]): string[] {
  return [...new Set(items)]
}

function emptyWorkspace(): Workspace {
  return { tasks: [], groups: [], categories: [], shares: [] }
}

function cloneWorkspace(workspace: Workspace): Workspace {
  return JSON.parse(JSON.stringify(workspace)) as Workspace
}

function lineDiff(oldText: string, newText: string): DiffOp[] {
  const a = oldText.replace(/\r\n?/g, '\n').split('\n')
  const b = newText.replace(/\r\n?/g, '\n').split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length - 1
  let endB = b.length - 1
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA -= 1
    endB -= 1
  }
  const ops: DiffOp[] = []
  if (start > 0) ops.push(['=', start])
  const removed = endA - start + 1
  if (removed > 0) ops.push(['-', removed])
  if (endB >= start) ops.push(['+', b.slice(start, endB + 1)])
  const suffix = a.length - 1 - endA
  if (suffix > 0) ops.push(['=', suffix])
  return ops
}

function applyDiff(oldText: string, ops: DiffOp[]): string {
  const a = oldText.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let index = 0
  for (const op of ops) {
    if (op[0] === '=') {
      out.push(...a.slice(index, index + op[1]))
      index += op[1]
    } else if (op[0] === '-') {
      index += op[1]
    } else {
      out.push(...op[1])
    }
  }
  return out.join('\n')
}
