import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const STATUS_MAP: Record<string, string> = {
  todo: 'plan',
  plan: 'plan',
  doing: 'doing',
  review: 'doing',
  done: 'done',
  dropped: 'dropped',
}
const DEFAULT_CATEGORIES: StoredCategory[] = [
  { id: 'work', name: '工作' },
  { id: 'life', name: '生活' },
  { id: 'fun', name: '娱乐' },
]

export type StoredTask = {
  id: string
  title: string
  status: string
  category: string
  due: string
  tags: string[]
  body: string
}

export type StoredGroup = {
  id: string
  name: string
  color: string
}

export type StoredCategory = {
  id: string
  name: string
}

const DEFAULT_GROUPS: StoredGroup[] = [
  { id: 'plan', name: '计划', color: '#7a756c' },
  { id: 'doing', name: '进行中', color: '#52667a' },
  { id: 'done', name: '完成', color: '#4f7361' },
  { id: 'dropped', name: '放弃', color: '#806660' },
]

const QUIETER_COLORS: Record<string, string> = {
  '#8a8478': '#7a756c',
  '#3d6f9e': '#52667a',
  '#3d8a5c': '#4f7361',
  '#9a6e66': '#806660',
  '#8a5a12': '#74644e',
  '#5c4a8a': '#655f74',
  '#2f6f6a': '#556966',
  '#8d4b3a': '#74574f',
}

export class RejectedTasks extends Error {}

type TaskStore = {
  read(): { initialized: boolean; tasks: StoredTask[]; groups: StoredGroup[]; categories: StoredCategory[] }
  replaceAll(tasks: StoredTask[]): void
  replaceGroups(groups: StoredGroup[]): void
  replaceCategories(categories: StoredCategory[]): void
}

let store: TaskStore | null = null

export function openTaskStore(): TaskStore {
  store ??= createStore(join(process.cwd(), 'data', 'anye.db'))
  return store
}

export function parseTasks(value: unknown): StoredTask[] {
  if (!Array.isArray(value)) throw new RejectedTasks('数据格式不正确')
  const seen = new Set<string>()
  const tasks: StoredTask[] = []
  for (const item of value) {
    const task = parseTask(item)
    if (seen.has(task.id)) throw new RejectedTasks('数据格式不正确')
    seen.add(task.id)
    tasks.push(task)
  }
  return tasks
}

export function parseGroups(value: unknown): StoredGroup[] {
  if (!Array.isArray(value) || value.length === 0) throw new RejectedTasks('数据格式不正确')
  const seen = new Set<string>()
  const groups: StoredGroup[] = []
  for (const item of value) {
    const group = parseGroup(item)
    if (seen.has(group.id)) throw new RejectedTasks('数据格式不正确')
    seen.add(group.id)
    groups.push(group)
  }
  return groups
}

export function parseCategories(value: unknown): StoredCategory[] {
  if (!Array.isArray(value) || value.length === 0) throw new RejectedTasks('数据格式不正确')
  const seen = new Set<string>()
  const categories: StoredCategory[] = []
  for (const item of value) {
    const category = parseCategory(item)
    if (seen.has(category.id)) throw new RejectedTasks('数据格式不正确')
    seen.add(category.id)
    categories.push(category)
  }
  return categories
}

function createStore(file: string): TaskStore {
  mkdirSync(join(file, '..'), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      priority TEXT NOT NULL,
      assignee_id TEXT NOT NULL,
      due TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      body TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'work',
      position INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      position INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      position INTEGER NOT NULL
    );
  `)

  const columns = db.prepare('PRAGMA table_info(tasks)').all()
  if (!columns.some((column) => column.name === 'category')) {
    db.exec(`ALTER TABLE tasks ADD COLUMN category TEXT NOT NULL DEFAULT 'work'`)
  }
  db.exec(`UPDATE tasks SET status = 'plan' WHERE status = 'todo'`)
  db.exec(`UPDATE tasks SET status = 'doing' WHERE status = 'review'`)

  const readMeta = db.prepare('SELECT value FROM meta WHERE key = ?')
  const writeMeta = db.prepare(
    `INSERT INTO meta (key, value) VALUES ('initialized', '1')
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
  const readTasks = db.prepare(
    `SELECT id, title, status, due, tags, body, category
     FROM tasks ORDER BY position ASC, id ASC`,
  )
  const insertTask = db.prepare(
    `INSERT INTO tasks (id, title, status, priority, assignee_id, due, tags, body, category, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const readGroups = db.prepare(`SELECT id, name, color FROM groups ORDER BY position ASC, id ASC`)
  const insertGroup = db.prepare(`INSERT INTO groups (id, name, color, position) VALUES (?, ?, ?, ?)`)
  const readCategories = db.prepare(`SELECT id, name FROM categories ORDER BY position ASC, id ASC`)
  const insertCategory = db.prepare(`INSERT INTO categories (id, name, position) VALUES (?, ?, ?)`)
  const categoryCount = db.prepare(`SELECT COUNT(*) AS count FROM categories`).get() as { count: number | bigint }
  if (Number(categoryCount.count) === 0) {
    DEFAULT_CATEGORIES.forEach((category, position) => {
      insertCategory.run(category.id, category.name, position)
    })
  }
  const groupCount = db.prepare(`SELECT COUNT(*) AS count FROM groups`).get() as { count: number | bigint }
  if (Number(groupCount.count) === 0) {
    DEFAULT_GROUPS.forEach((group, position) => {
      insertGroup.run(group.id, group.name, group.color, position)
    })
  } else {
    const quietColor = db.prepare(`UPDATE groups SET color = ? WHERE lower(color) = ?`)
    for (const [from, to] of Object.entries(QUIETER_COLORS)) quietColor.run(to, from)
  }

  return {
    read() {
      const marker = readMeta.get('initialized')
      const initialized = marker?.value === '1'
      const groups = readGroups.all().map(rowToGroup)
      const categories = readCategories.all().map(rowToCategory)
      if (!initialized) return { initialized: false, tasks: [], groups, categories }
      return { initialized: true, tasks: readTasks.all().map(rowToTask), groups, categories }
    },
    replaceAll(tasks) {
      db.exec('BEGIN')
      try {
        db.exec('DELETE FROM tasks')
        tasks.forEach((task, position) => {
          insertTask.run(
            task.id,
            task.title,
            task.status,
            'medium',
            'none',
            task.due,
            JSON.stringify(task.tags),
            task.body,
            task.category,
            position,
          )
        })
        writeMeta.run()
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    replaceGroups(groups) {
      db.exec('BEGIN')
      try {
        db.exec('DELETE FROM groups')
        groups.forEach((group, position) => {
          insertGroup.run(group.id, group.name, group.color, position)
        })
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    replaceCategories(categories) {
      db.exec('BEGIN')
      try {
        db.exec('DELETE FROM categories')
        categories.forEach((category, position) => {
          insertCategory.run(category.id, category.name, position)
        })
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}

function parseTask(value: unknown): StoredTask {
  if (!isRecord(value)) throw new RejectedTasks('数据格式不正确')
  const { id, title, status, category, due, tags, body } = value
  const mapped = mapStatus(status)
  if (typeof id !== 'string' || id.trim() === '') throw new RejectedTasks('数据格式不正确')
  if (typeof title !== 'string') throw new RejectedTasks('数据格式不正确')
  if (!mapped) throw new RejectedTasks('数据格式不正确')
  if (typeof due !== 'string') throw new RejectedTasks('数据格式不正确')
  if (typeof body !== 'string') throw new RejectedTasks('数据格式不正确')
  return {
    id,
    title,
    status: mapped,
    category: categoryText(category),
    due,
    tags: stringList(tags),
    body,
  }
}

function rowToTask(row: Record<string, unknown>): StoredTask {
  let tags: string[] = []
  if (typeof row.tags === 'string') {
    try {
      tags = stringList(JSON.parse(row.tags))
    } catch {
      tags = []
    }
  }
  return {
    id: text(row.id),
    title: text(row.title),
    status: mapStatus(text(row.status)) ?? 'plan',
    category: categoryText(row.category),
    due: text(row.due),
    tags,
    body: text(row.body),
  }
}

function parseGroup(value: unknown): StoredGroup {
  if (!isRecord(value)) throw new RejectedTasks('数据格式不正确')
  const { id, name, color } = value
  if (typeof id !== 'string' || id.trim() === '') throw new RejectedTasks('数据格式不正确')
  if (typeof name !== 'string') throw new RejectedTasks('数据格式不正确')
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) throw new RejectedTasks('数据格式不正确')
  return { id: id.trim(), name: name.trim().slice(0, 20) || '未命名', color: color.toLowerCase() }
}

function parseCategory(value: unknown): StoredCategory {
  if (!isRecord(value)) throw new RejectedTasks('数据格式不正确')
  const { id, name } = value
  if (typeof id !== 'string' || id.trim() === '') throw new RejectedTasks('数据格式不正确')
  if (typeof name !== 'string') throw new RejectedTasks('数据格式不正确')
  return { id: id.trim(), name: name.trim().slice(0, 20) || '未命名' }
}

function rowToCategory(row: Record<string, unknown>): StoredCategory {
  return { id: text(row.id), name: text(row.name) || '未命名' }
}

function categoryText(value: unknown): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : 'work'
}

function rowToGroup(row: Record<string, unknown>): StoredGroup {
  return {
    id: text(row.id),
    name: text(row.name) || '未命名',
    color: /^#[0-9a-fA-F]{6}$/.test(text(row.color)) ? text(row.color).toLowerCase() : '#8a8478',
  }
}

function mapStatus(status: unknown): string | null {
  if (typeof status !== 'string' || status.trim() === '') return null
  return STATUS_MAP[status] ?? status.trim()
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) throw new RejectedTasks('数据格式不正确')
  const tags: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') throw new RejectedTasks('数据格式不正确')
    tags.push(item)
  }
  return tags
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
