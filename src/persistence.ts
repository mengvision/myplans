import { clearLegacyTasks, cloneTasks, normalizeTask, readLegacyTasks, seedTasks } from './data'
import { apiFetch } from './session.ts'
import { defaultCategories, defaultGroups, type CategoryItem, type Group, type Task } from './domain'
import { materializePageRefs } from './pageRef'

export type Workspace = { tasks: Task[]; groups: Group[]; categories: CategoryItem[] }

let pending: Promise<Workspace> | null = null

export function loadTasks(): Promise<Workspace> {
  pending ??= readOrImport().catch((error: unknown) => {
    pending = null
    throw error
  })
  return pending
}

export async function saveTasks(tasks: Task[]): Promise<void> {
  const response = await apiFetch('/api/tasks', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(tasks),
  })
  if (!response.ok) throw new Error('没能写入本机数据库')
}

export async function saveCategories(categories: CategoryItem[]): Promise<void> {
  const response = await apiFetch('/api/categories', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(categories),
  })
  if (!response.ok) throw new Error('没能写入本机数据库')
}

export async function saveGroups(groups: Group[]): Promise<void> {
  const response = await apiFetch('/api/groups', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(groups),
  })
  if (!response.ok) throw new Error('没能写入本机数据库')
}

async function readOrImport(): Promise<Workspace> {
  const response = await apiFetch('/api/tasks')
  if (!response.ok) throw new Error('读取本机数据库失败')
  const payload: unknown = await response.json()
  if (!isRecord(payload) || typeof payload.initialized !== 'boolean') {
    throw new Error('数据库返回的内容无法识别')
  }
  const groups = groupsFromPayload(payload.groups)
  const categories = categoriesFromPayload(payload.categories)
  if (payload.initialized) return { tasks: materializePageRefs(tasksFromPayload(payload.tasks)), groups, categories }
  const initial = materializePageRefs(readLegacyTasks() ?? cloneTasks(seedTasks))
  await saveTasks(initial)
  clearLegacyTasks()
  return { tasks: initial, groups, categories }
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
