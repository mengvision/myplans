import { randomBytes, randomInt } from 'node:crypto'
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
  refs: string[]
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

export type StoredShare = {
  taskId: string
  token: string
  code: string
  enabled: boolean
  updatedAt: number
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
  secret(): string
  getOwner(): { username: string; passwordHash: string } | null
  createOwner(username: string, passwordHash: string): boolean
  replaceOwnerPassword(passwordHash: string): void
  clearAuth(): void
  insertSession(session: { id: string; tokenHash: string; createdAt: number; expiresAt: number; userAgent: string }): void
  takeSession(tokenHash: string): { id: string; expiresAt: number } | null
  rememberSpent(tokenHash: string): void
  isSpent(tokenHash: string): boolean
  revokeSessions(): void
  purgeSpent(before: number): void
  getShare(taskId: string): StoredShare | null
  getShareByToken(token: string): { share: StoredShare; task: StoredTask } | null
  enableShare(taskId: string): StoredShare
  disableShare(taskId: string): void
  rotateShareCode(taskId: string): StoredShare | null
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
  return sanitizeStoredRefs(tasks)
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
    CREATE TABLE IF NOT EXISTS shares (
      task_id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS owner (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      user_agent TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS spent_refreshes (
      token_hash TEXT PRIMARY KEY,
      seen_at INTEGER NOT NULL
    );
  `)

  const columns = db.prepare('PRAGMA table_info(tasks)').all()
  if (!columns.some((column) => column.name === 'category')) {
    db.exec(`ALTER TABLE tasks ADD COLUMN category TEXT NOT NULL DEFAULT 'work'`)
  }
  if (!columns.some((column) => column.name === 'refs')) {
    db.exec(`ALTER TABLE tasks ADD COLUMN refs TEXT NOT NULL DEFAULT '[]'`)
  }
  db.exec(`UPDATE tasks SET status = 'plan' WHERE status = 'todo'`)
  db.exec(`UPDATE tasks SET status = 'doing' WHERE status = 'review'`)

  const readMeta = db.prepare('SELECT value FROM meta WHERE key = ?')
  const writeMeta = db.prepare(
    `INSERT INTO meta (key, value) VALUES ('initialized', '1')
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
  const readTasks = db.prepare(
    `SELECT id, title, status, due, tags, body, category, refs
     FROM tasks ORDER BY position ASC, id ASC`,
  )
  const insertTask = db.prepare(
    `INSERT INTO tasks (id, title, status, priority, assignee_id, due, tags, body, category, position, refs)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const readGroups = db.prepare(`SELECT id, name, color FROM groups ORDER BY position ASC, id ASC`)
  const insertGroup = db.prepare(`INSERT INTO groups (id, name, color, position) VALUES (?, ?, ?, ?)`)
  const readCategories = db.prepare(`SELECT id, name FROM categories ORDER BY position ASC, id ASC`)
  const insertCategory = db.prepare(`INSERT INTO categories (id, name, position) VALUES (?, ?, ?)`)
  const readShare = db.prepare(`SELECT task_id, token, code, enabled, updated_at FROM shares WHERE task_id = ?`)
  const readShareByToken = db.prepare(
    `SELECT s.task_id, s.token, s.code, s.enabled, s.updated_at,
            t.id, t.title, t.status, t.due, t.tags, t.body, t.category, t.refs
     FROM shares s
     JOIN tasks t ON t.id = s.task_id
     WHERE s.token = ?`,
  )
  const insertShare = db.prepare(
    `INSERT INTO shares (task_id, token, code, enabled, updated_at) VALUES (?, ?, ?, 1, ?)`,
  )
  const enableExistingShare = db.prepare(`UPDATE shares SET enabled = 1 WHERE task_id = ?`)
  const disableExistingShare = db.prepare(`UPDATE shares SET enabled = 0, updated_at = ? WHERE task_id = ?`)
  const rotateShare = db.prepare(`UPDATE shares SET code = ?, updated_at = ? WHERE task_id = ?`)
  const writeSecret = db.prepare(
    `INSERT INTO meta (key, value) VALUES ('share_secret', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
  const readOwner = db.prepare(`SELECT username, password_hash FROM owner WHERE id = 1`)
  const insertOwner = db.prepare(`INSERT INTO owner (id, username, password_hash, created_at) VALUES (1, ?, ?, ?)`)
  const updateOwnerPassword = db.prepare(`UPDATE owner SET password_hash = ? WHERE id = 1`)
  const insertSessionRow = db.prepare(
    `INSERT INTO sessions (id, token_hash, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)`,
  )
  const readSession = db.prepare(`SELECT id, expires_at FROM sessions WHERE token_hash = ?`)
  const deleteSession = db.prepare(`DELETE FROM sessions WHERE token_hash = ?`)
  const insertSpent = db.prepare(
    `INSERT INTO spent_refreshes (token_hash, seen_at) VALUES (?, ?)
     ON CONFLICT(token_hash) DO NOTHING`,
  )
  const readSpent = db.prepare(`SELECT token_hash FROM spent_refreshes WHERE token_hash = ?`)
  const purgeSpentRows = db.prepare(`DELETE FROM spent_refreshes WHERE seen_at < ?`)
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
            JSON.stringify(task.refs),
          )
        })
        writeMeta.run()
        db.exec(`DELETE FROM shares WHERE task_id NOT IN (SELECT id FROM tasks)`)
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
    secret() {
      const existing = readMeta.get('share_secret') as { value?: unknown } | undefined
      if (typeof existing?.value === 'string' && /^[0-9a-f]{64}$/.test(existing.value)) return existing.value
      const value = randomBytes(32).toString('hex')
      writeSecret.run(value)
      return value
    },
    getOwner() {
      const row = readOwner.get() as { username?: unknown; password_hash?: unknown } | undefined
      if (typeof row?.username !== 'string' || typeof row.password_hash !== 'string') return null
      return { username: row.username, passwordHash: row.password_hash }
    },
    createOwner(username, passwordHash) {
      try {
        insertOwner.run(username, passwordHash, Date.now())
        return true
      } catch {
        return false
      }
    },
    replaceOwnerPassword(passwordHash) {
      updateOwnerPassword.run(passwordHash)
    },
    clearAuth() {
      db.exec('DELETE FROM owner')
      db.exec('DELETE FROM sessions')
      db.exec('DELETE FROM spent_refreshes')
    },
    insertSession(session) {
      insertSessionRow.run(session.id, session.tokenHash, session.createdAt, session.expiresAt, session.userAgent)
    },
    takeSession(tokenHash) {
      const row = readSession.get(tokenHash) as { id?: unknown; expires_at?: unknown } | undefined
      if (!row) return null
      deleteSession.run(tokenHash)
      if (typeof row.id !== 'string' || typeof row.expires_at !== 'number' && typeof row.expires_at !== 'bigint') return null
      const expiresAt = Number(row.expires_at)
      if (expiresAt <= Date.now()) return null
      return { id: row.id, expiresAt }
    },
    rememberSpent(tokenHash) {
      insertSpent.run(tokenHash, Date.now())
    },
    isSpent(tokenHash) {
      return Boolean(readSpent.get(tokenHash))
    },
    revokeSessions() {
      db.exec('DELETE FROM sessions')
    },
    purgeSpent(before) {
      purgeSpentRows.run(before)
    },
    getShare(taskId) {
      const row = readShare.get(taskId) as Record<string, unknown> | undefined
      return row ? rowToShare(row) : null
    },
    getShareByToken(token) {
      const row = readShareByToken.get(token) as Record<string, unknown> | undefined
      if (!row) return null
      const share = rowToShare(row)
      if (!share.enabled) return null
      const task = rowToTask(row)
      if (task.category === 'log') return null
      return { share, task }
    },
    enableShare(taskId) {
      const current = readShare.get(taskId) as Record<string, unknown> | undefined
      if (current) {
        enableExistingShare.run(taskId)
        return { ...rowToShare(current), enabled: true }
      }
      const share: StoredShare = {
        taskId,
        token: randomBytes(16).toString('base64url'),
        code: createShareCode(),
        enabled: true,
        updatedAt: Date.now(),
      }
      insertShare.run(share.taskId, share.token, share.code, share.updatedAt)
      return share
    },
    disableShare(taskId) {
      disableExistingShare.run(Date.now(), taskId)
    },
    rotateShareCode(taskId) {
      const current = readShare.get(taskId) as Record<string, unknown> | undefined
      if (!current) return null
      const code = createShareCode()
      const updatedAt = Date.now()
      rotateShare.run(code, updatedAt, taskId)
      return { ...rowToShare(current), code, updatedAt }
    },
  }
}

function parseTask(value: unknown): StoredTask {
  if (!isRecord(value)) throw new RejectedTasks('数据格式不正确')
  const { id, title, status, category, due, tags, body, refs } = value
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
    refs: parseRefList(refs),
  }
}

function sanitizeStoredRefs(tasks: StoredTask[]): StoredTask[] {
  const linkable = new Set(tasks.filter((task) => task.category === 'draft' || isStoredPlan(task.category)).map((task) => task.id))
  return tasks.map((task) => {
    if (task.category === 'note' || task.category === 'log') return task.refs.length === 0 ? task : { ...task, refs: [] }
    const seen = new Set<string>()
    const refs: string[] = []
    for (const id of task.refs) {
      if (id === task.id || seen.has(id) || !linkable.has(id)) continue
      seen.add(id)
      refs.push(id)
    }
    if (refs.length === task.refs.length && refs.every((id, index) => id === task.refs[index])) return task
    return { ...task, refs }
  })
}

function isStoredPlan(category: string): boolean {
  return category !== 'note' && category !== 'log' && category !== 'draft'
}

function parseRefList(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new RejectedTasks('数据格式不正确')
  const refs: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '' || item.length > 200) throw new RejectedTasks('数据格式不正确')
    refs.push(item)
  }
  return refs
}

const SHARE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function createShareCode(): string {
  let raw = ''
  for (let index = 0; index < 8; index += 1) raw += SHARE_CODE_ALPHABET[randomInt(SHARE_CODE_ALPHABET.length)]
  return `${raw.slice(0, 4)}-${raw.slice(4)}`
}

function rowToShare(row: Record<string, unknown>): StoredShare {
  return {
    taskId: text(row.task_id),
    token: text(row.token),
    code: text(row.code),
    enabled: Number(row.enabled) === 1,
    updatedAt: Number(row.updated_at),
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
    refs: readRefs(row.refs),
  }
}

function readRefs(value: unknown): string[] {
  if (typeof value !== 'string' || value === '') return []
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
  } catch {
    return []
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
