import { clearLegacyTasks, cloneTasks, normalizeTask, readLegacyTasks, seedTasks } from './data'
import { apiFetch } from './session.ts'
import { defaultCategories, defaultGroups, type CategoryItem, type Group, type Task } from './domain'
import { materializePageRefs } from './pageRef'

export type Workspace = { tasks: Task[]; groups: Group[]; categories: CategoryItem[]; rev: number }

let pending: Promise<Workspace> | null = null
let lastSaved: Task[] = []
let lastOrder: string[] = []

export function loadTasks(): Promise<Workspace> {
  pending ??= readOrImport().catch((error: unknown) => {
    pending = null
    throw error
  })
  return pending
}

export async function saveTasks(tasks: Task[], live = true): Promise<number> {
  const headers = liveHeaders(live, 'save-tasks')
  const previous = new Map(lastSaved.map((task) => [task.id, task]))
  const nextIds = new Set(tasks.map((task) => task.id))
  for (const task of lastSaved) {
    if (nextIds.has(task.id)) continue
    await send(itemPath(task), { method: 'DELETE', headers })
  }
  for (const task of tasks) {
    const before = previous.get(task.id)
    if (!before) {
      if (task.category === 'log') {
        await send('/api/daily', { method: 'PATCH', headers, body: JSON.stringify({ body: task.body, title: task.title }) })
      } else {
        await send(collectionPath(task), { method: 'POST', headers, body: JSON.stringify(task) })
      }
      continue
    }
    if (sameTask(before, task)) continue
    await send(itemPath(task), { method: 'PATCH', headers, body: JSON.stringify(task) })
  }
  const order = tasks.map((task) => task.id)
  if (order.join('\n') !== lastOrder.join('\n')) {
    await send('/api/order', { method: 'PUT', headers, body: JSON.stringify({ ids: order }) })
  }
  lastSaved = tasks.map((task) => ({ ...task, tags: [...task.tags], refs: [...task.refs] }))
  lastOrder = order
  return currentRev()
}

export async function saveCategories(categories: CategoryItem[], live = true): Promise<void> {
  await send('/api/categories', {
    method: 'PUT',
    headers: liveHeaders(live, 'save-categories'),
    body: JSON.stringify(categories),
  })
}

export async function saveGroups(groups: Group[], live = true): Promise<void> {
  await send('/api/groups', {
    method: 'PUT',
    headers: liveHeaders(live, 'save-groups'),
    body: JSON.stringify(groups),
  })
}

export async function sealHistory(): Promise<number> {
  const response = await apiFetch('/api/history/seal', {
    method: 'POST',
    headers: { 'x-myplans-action': 'seal-history' },
  })
  if (!response.ok) throw new Error('没能封存版本')
  const payload: unknown = await response.json()
  return isRecord(payload) && typeof payload.rev === 'number' ? payload.rev : 0
}

export async function pollSync(since: number): Promise<{ rev: number; changed: boolean }> {
  const response = await apiFetch(`/api/sync?since=${since}`)
  if (!response.ok) throw new Error('没能同步')
  const payload: unknown = await response.json()
  if (!isRecord(payload) || typeof payload.rev !== 'number' || typeof payload.changed !== 'boolean') {
    throw new Error('同步结果无法识别')
  }
  return { rev: payload.rev, changed: payload.changed }
}

export async function reloadTasks(): Promise<Workspace> {
  pending = null
  return loadTasks()
}

async function readOrImport(): Promise<Workspace> {
  const response = await apiFetch('/api/tasks', { headers: { 'x-myplans-action': 'open-workspace' } })
  if (!response.ok) throw new Error('读取本机数据库失败')
  const payload: unknown = await response.json()
  if (!isRecord(payload) || typeof payload.initialized !== 'boolean') {
    throw new Error('数据库返回的内容无法识别')
  }
  const groups = groupsFromPayload(payload.groups)
  const categories = categoriesFromPayload(payload.categories)
  const rev = typeof payload.rev === 'number' ? payload.rev : 0
  if (payload.initialized) {
    const tasks = materializePageRefs(tasksFromPayload(payload.tasks))
    remember(tasks)
    return { tasks, groups, categories, rev }
  }
  const initial = materializePageRefs(readLegacyTasks() ?? cloneTasks(seedTasks))
  await saveTasks(initial, false)
  clearLegacyTasks()
  return { tasks: initial, groups, categories, rev: await currentRev() }
}

function remember(tasks: Task[]) {
  lastSaved = tasks.map((task) => ({ ...task, tags: [...task.tags], refs: [...task.refs] }))
  lastOrder = tasks.map((task) => task.id)
}

async function currentRev(): Promise<number> {
  const sync = await pollSync(-1)
  return sync.rev
}

async function send(url: string, init: RequestInit) {
  const response = await apiFetch(url, init)
  if (!response.ok) throw new Error('没能写入本机数据库')
}

function liveHeaders(live: boolean, action: string): HeadersInit {
  return {
    'content-type': 'application/json',
    'x-myplans-action': action,
    ...(live ? { 'x-myplans-seal': 'live' } : {}),
  }
}

function collectionPath(task: Task): string {
  if (task.category === 'note') return '/api/notes'
  if (task.category === 'draft') return '/api/drafts'
  if (task.category === 'log') return '/api/daily'
  return '/api/plans'
}

function itemPath(task: Task): string {
  if (task.category === 'log') return '/api/daily'
  return `${collectionPath(task)}/${encodeURIComponent(task.id)}`
}

function sameTask(a: Task, b: Task): boolean {
  return (
    a.title === b.title &&
    a.body === b.body &&
    a.due === b.due &&
    a.status === b.status &&
    a.category === b.category &&
    a.tags.join('\0') === b.tags.join('\0') &&
    a.refs.join('\0') === b.refs.join('\0')
  )
}

function tasksFromPayload(value: unknown): Task[] {
  if (!Array.isArray(value)) throw new Error('数据库返回的内容无法识别')
  const tasks: Task[] = []
  for (const item of value) {
    const task = normalizeTask(item)
    if (!task) throw new Error('数据库返回的内容无法识别')
    tasks.push(task)
  }
  return tasks
}

function groupsFromPayload(value: unknown): Group[] {
  if (!Array.isArray(value)) return defaultGroups.map((group) => ({ ...group }))
  const groups: Group[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!isRecord(item)) return defaultGroups.map((group) => ({ ...group }))
    if (typeof item.id !== 'string' || item.id.trim() === '' || seen.has(item.id)) {
      return defaultGroups.map((group) => ({ ...group }))
    }
    if (typeof item.name !== 'string' || typeof item.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(item.color)) {
      return defaultGroups.map((group) => ({ ...group }))
    }
    seen.add(item.id)
    groups.push({ id: item.id, name: item.name, color: item.color.toLowerCase() })
  }
  return groups.length > 0 ? groups : defaultGroups.map((group) => ({ ...group }))
}

function categoriesFromPayload(value: unknown): CategoryItem[] {
  if (!Array.isArray(value)) return defaultCategories.map((item) => ({ ...item }))
  const categories: CategoryItem[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!isRecord(item)) return defaultCategories.map((entry) => ({ ...entry }))
    if (typeof item.id !== 'string' || item.id.trim() === '' || seen.has(item.id)) {
      return defaultCategories.map((entry) => ({ ...entry }))
    }
    if (typeof item.name !== 'string') return defaultCategories.map((entry) => ({ ...entry }))
    seen.add(item.id)
    categories.push({ id: item.id, name: item.name })
  }
  return categories.length > 0 ? categories : defaultCategories.map((item) => ({ ...item }))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
