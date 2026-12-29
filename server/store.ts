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

export type StoredPat = {
  id: string
  name: string
  tokenHash: string
  scopes: string[]
  createdAt: number
  expiresAt: number | null
  lastUsedAt: number | null
  revokedAt: number | null
}

export type StoredRevision = {
  rev: number
  parentRev: number | null
  createdAt: number
  actorKind: string
  actorId: string
  actorName: string
  source: string
  summary: string
  sealed: boolean
}

export type StoredChange = {
  rev: number
  resource: string
  resourceId: string
  op: string
  payload: string | null
  blobHash: string | null
  diffText: string | null
  isFull: boolean
}

export type StoredAudit = {
  id: number
  createdAt: number
  source: string
  actorKind: string
  actorId: string
  actorName: string
  action: string
  method: string
  path: string
  resource: string | null
  resourceId: string | null
  querySummary: string | null
  status: number
  rev: number | null
  ip: string | null
}

type TaskStore = {
  db: DatabaseSync
  read(): { initialized: boolean; tasks: StoredTask[]; groups: StoredGroup[]; categories: StoredCategory[] }
  replaceAll(tasks: StoredTask[]): void
  replaceGroups(groups: StoredGroup[]): void
  replaceCategories(categories: StoredCategory[]): void
  getTask(id: string): StoredTask | null
  upsertTask(task: StoredTask, position?: number): void
  deleteTask(id: string): void
  taskOrder(): string[]
  setTaskOrder(ids: string[]): void
  listShares(): StoredShare[]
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
  insertPat(pat: StoredPat): void
  listPats(): StoredPat[]
  getPatByHash(tokenHash: string): StoredPat | null
  touchPat(id: string, at: number): void
  revokePat(id: string): boolean
  meta(key: string): string | null
  setMeta(key: string, value: string): void
  insertRevision(row: Omit<StoredRevision, 'rev'>): number
  latestRevision(): StoredRevision | null
  getRevision(rev: number): StoredRevision | null
  listRevisions(limit: number, before?: number): StoredRevision[]
  revisionAt(time: number): StoredRevision | null
  insertChange(change: StoredChange): void
  listChanges(fromRev: number, toRev: number): StoredChange[]
  dailyChangeCount(): number
  putBlob(hash: string, body: string): void
  getBlob(hash: string): string | null
  putSnapshot(rev: number, createdAt: number, payload: string): void
  latestSnapshot(atRev?: number): { rev: number; createdAt: number; payload: string } | null
  insertAudit(row: Omit<StoredAudit, 'id'>): void
  listAudit(filter: { from?: number; to?: number; source?: string; patId?: string; limit: number }): StoredAudit[]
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
    CREATE TABLE IF NOT EXISTS pats (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      last_used_at INTEGER,
      revoked_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS revisions (
      rev INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_rev INTEGER,
      created_at INTEGER NOT NULL,
      actor_kind TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      source TEXT NOT NULL,
      summary TEXT NOT NULL,
      sealed INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS blobs (
      hash TEXT PRIMARY KEY,
      body TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rev INTEGER NOT NULL,
      resource TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      op TEXT NOT NULL,
      payload TEXT,
      blob_hash TEXT,
      diff_text TEXT,
      is_full INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS snapshots (
      rev INTEGER PRIMARY KEY,
      created_at INTEGER NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at INTEGER NOT NULL,
      source TEXT NOT NULL,
      actor_kind TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      resource TEXT,
      resource_id TEXT,
      query_summary TEXT,
      status INTEGER NOT NULL,
      rev INTEGER,
      ip TEXT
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
  const readTask = db.prepare(
    `SELECT id, title, status, due, tags, body, category, refs FROM tasks WHERE id = ?`,
  )
  const updateTask = db.prepare(
    `UPDATE tasks SET title = ?, status = ?, due = ?, tags = ?, body = ?, category = ?, refs = ? WHERE id = ?`,
  )
  const deleteTaskRow = db.prepare(`DELETE FROM tasks WHERE id = ?`)
  const deleteShareRow = db.prepare(`DELETE FROM shares WHERE task_id = ?`)
  const maxPosition = db.prepare(`SELECT COALESCE(MAX(position), -1) AS position FROM tasks`)
  const readOrder = db.prepare(`SELECT id FROM tasks ORDER BY position ASC, id ASC`)
  const updatePosition = db.prepare(`UPDATE tasks SET position = ? WHERE id = ?`)
  const readShares = db.prepare(`SELECT task_id, token, code, enabled, updated_at FROM shares`)
  const insertPatRow = db.prepare(
    `INSERT INTO pats (id, name, token_hash, scopes, created_at, expires_at, last_used_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const listPatRows = db.prepare(
    `SELECT id, name, token_hash, scopes, created_at, expires_at, last_used_at, revoked_at FROM pats ORDER BY created_at DESC`,
  )
  const readPatByHash = db.prepare(
    `SELECT id, name, token_hash, scopes, created_at, expires_at, last_used_at, revoked_at FROM pats WHERE token_hash = ?`,
  )
  const touchPatRow = db.prepare(`UPDATE pats SET last_used_at = ? WHERE id = ?`)
  const revokePatRow = db.prepare(`UPDATE pats SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`)
  const writeMetaKey = db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
  const insertRevisionRow = db.prepare(
    `INSERT INTO revisions (parent_rev, created_at, actor_kind, actor_id, actor_name, source, summary, sealed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const latestRevisionRow = db.prepare(
    `SELECT rev, parent_rev, created_at, actor_kind, actor_id, actor_name, source, summary, sealed
     FROM revisions ORDER BY rev DESC LIMIT 1`,
  )
  const readRevisionRow = db.prepare(
    `SELECT rev, parent_rev, created_at, actor_kind, actor_id, actor_name, source, summary, sealed
     FROM revisions WHERE rev = ?`,
  )
  const listRevisionRows = db.prepare(
    `SELECT rev, parent_rev, created_at, actor_kind, actor_id, actor_name, source, summary, sealed
     FROM revisions WHERE (? IS NULL OR rev < ?) ORDER BY rev DESC LIMIT ?`,
  )
  const revisionAtRow = db.prepare(
    `SELECT rev, parent_rev, created_at, actor_kind, actor_id, actor_name, source, summary, sealed
     FROM revisions WHERE created_at <= ? ORDER BY rev DESC LIMIT 1`,
  )
  const insertChangeRow = db.prepare(
    `INSERT INTO changes (rev, resource, resource_id, op, payload, blob_hash, diff_text, is_full)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const listChangeRows = db.prepare(
    `SELECT rev, resource, resource_id, op, payload, blob_hash, diff_text, is_full
     FROM changes WHERE rev > ? AND rev <= ? ORDER BY rev ASC, id ASC`,
  )
  const dailyChangeCountRow = db.prepare(
    `SELECT COUNT(*) AS count FROM changes WHERE resource = 'daily'`,
  )
  const putBlobRow = db.prepare(`INSERT OR IGNORE INTO blobs (hash, body) VALUES (?, ?)`)
  const readBlobRow = db.prepare(`SELECT body FROM blobs WHERE hash = ?`)
  const putSnapshotRow = db.prepare(
    `INSERT OR REPLACE INTO snapshots (rev, created_at, payload) VALUES (?, ?, ?)`,
  )
  const latestSnapshotRow = db.prepare(
    `SELECT rev, created_at, payload FROM snapshots WHERE (? IS NULL OR rev <= ?) ORDER BY rev DESC LIMIT 1`,
  )
  const insertAuditRow = db.prepare(
    `INSERT INTO audit_log (created_at, source, actor_kind, actor_id, actor_name, action, method, path, resource, resource_id, query_summary, status, rev, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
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
    db,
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
    getTask(id) {
      const row = readTask.get(id) as Record<string, unknown> | undefined
      return row ? rowToTask(row) : null
    },
    upsertTask(task, position) {
      const existing = readTask.get(task.id)
      if (existing) {
        updateTask.run(
          task.title,
          task.status,
          task.due,
          JSON.stringify(task.tags),
          task.body,
          task.category,
          JSON.stringify(task.refs),
          task.id,
        )
        return
      }
      const next =
        position ?? Number((maxPosition.get() as { position: number | bigint }).position) + 1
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
        next,
        JSON.stringify(task.refs),
      )
      writeMeta.run()
    },
    deleteTask(id) {
      deleteTaskRow.run(id)
      deleteShareRow.run(id)
    },
    taskOrder() {
      return readOrder.all().map((row) => text((row as { id?: unknown }).id))
    },
    setTaskOrder(ids) {
      db.exec('BEGIN')
      try {
        ids.forEach((id, position) => updatePosition.run(position, id))
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    listShares() {
      return readShares.all().map((row) => rowToShare(row as Record<string, unknown>))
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
      db.prepare('UPDATE pats SET revoked_at = COALESCE(revoked_at, ?)').run(Date.now())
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
    insertPat(pat) {
      insertPatRow.run(
        pat.id,
        pat.name,
        pat.tokenHash,
        JSON.stringify(pat.scopes),
        pat.createdAt,
        pat.expiresAt,
        pat.lastUsedAt,
        pat.revokedAt,
      )
    },
    listPats() {
      return listPatRows.all().map((row) => rowToPat(row as Record<string, unknown>))
    },
    getPatByHash(tokenHash) {
      const row = readPatByHash.get(tokenHash) as Record<string, unknown> | undefined
      return row ? rowToPat(row) : null
    },
    touchPat(id, at) {
      touchPatRow.run(at, id)
    },
    revokePat(id) {
      const result = revokePatRow.run(Date.now(), id) as { changes?: number | bigint }
      return Number(result.changes ?? 0) > 0
    },
    meta(key) {
      const row = readMeta.get(key) as { value?: unknown } | undefined
      return typeof row?.value === 'string' ? row.value : null
    },
    setMeta(key, value) {
      writeMetaKey.run(key, value)
    },
    insertRevision(row) {
      const result = insertRevisionRow.run(
        row.parentRev,
        row.createdAt,
        row.actorKind,
        row.actorId,
        row.actorName,
        row.source,
        row.summary,
        row.sealed ? 1 : 0,
      ) as { lastInsertRowid?: number | bigint }
      return Number(result.lastInsertRowid ?? 0)
    },
    latestRevision() {
      const row = latestRevisionRow.get() as Record<string, unknown> | undefined
      return row ? rowToRevision(row) : null
    },
    getRevision(rev) {
      const row = readRevisionRow.get(rev) as Record<string, unknown> | undefined
      return row ? rowToRevision(row) : null
    },
    listRevisions(limit, before) {
      return listRevisionRows.all(before ?? null, before ?? null, limit).map((row) => rowToRevision(row as Record<string, unknown>))
    },
    revisionAt(time) {
      const row = revisionAtRow.get(time) as Record<string, unknown> | undefined
      return row ? rowToRevision(row) : null
    },
    insertChange(change) {
      insertChangeRow.run(
        change.rev,
        change.resource,
        change.resourceId,
        change.op,
        change.payload,
        change.blobHash,
        change.diffText,
        change.isFull ? 1 : 0,
      )
    },
    listChanges(fromRev, toRev) {
      return listChangeRows.all(fromRev, toRev).map((row) => rowToChange(row as Record<string, unknown>))
    },
    dailyChangeCount() {
      return Number((dailyChangeCountRow.get() as { count: number | bigint }).count)
    },
    putBlob(hash, body) {
      putBlobRow.run(hash, body)
    },
    getBlob(hash) {
      const row = readBlobRow.get(hash) as { body?: unknown } | undefined
      return typeof row?.body === 'string' ? row.body : null
    },
    putSnapshot(rev, createdAt, payload) {
      putSnapshotRow.run(rev, createdAt, payload)
    },
    latestSnapshot(atRev) {
      const row = latestSnapshotRow.get(atRev ?? null, atRev ?? null) as Record<string, unknown> | undefined
      if (!row) return null
      return { rev: Number(row.rev), createdAt: Number(row.created_at), payload: text(row.payload) }
    },
    insertAudit(row) {
      insertAuditRow.run(
        row.createdAt,
        row.source,
        row.actorKind,
        row.actorId,
        row.actorName,
        row.action,
        row.method,
        row.path,
        row.resource,
        row.resourceId,
        row.querySummary,
        row.status,
        row.rev,
        row.ip,
      )
    },
    listAudit(filter) {
      const clauses = ['1 = 1']
      const args: Array<string | number> = []
      if (filter.from) {
        clauses.push('created_at >= ?')
        args.push(filter.from)
      }
      if (filter.to) {
        clauses.push('created_at <= ?')
        args.push(filter.to)
      }
      if (filter.source) {
        clauses.push('source = ?')
        args.push(filter.source)
      }
      if (filter.patId) {
        clauses.push('actor_kind = ? AND actor_id = ?')
        args.push('pat', filter.patId)
      }
      args.push(filter.limit)
      const rows = db
        .prepare(
          `SELECT id, created_at, source, actor_kind, actor_id, actor_name, action, method, path, resource, resource_id, query_summary, status, rev, ip
           FROM audit_log WHERE ${clauses.join(' AND ')} ORDER BY id DESC LIMIT ?`,
        )
        .all(...args)
      return rows.map((row) => rowToAudit(row as Record<string, unknown>))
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

function rowToPat(row: Record<string, unknown>): StoredPat {
  let scopes: string[] = []
  if (typeof row.scopes === 'string') {
    try {
      const parsed: unknown = JSON.parse(row.scopes)
      if (Array.isArray(parsed)) scopes = parsed.filter((item): item is string => typeof item === 'string')
    } catch {
      scopes = []
    }
  }
  return {
    id: text(row.id),
    name: text(row.name),
    tokenHash: text(row.token_hash),
    scopes,
    createdAt: Number(row.created_at),
    expiresAt: row.expires_at == null ? null : Number(row.expires_at),
    lastUsedAt: row.last_used_at == null ? null : Number(row.last_used_at),
    revokedAt: row.revoked_at == null ? null : Number(row.revoked_at),
  }
}

function rowToRevision(row: Record<string, unknown>): StoredRevision {
  return {
    rev: Number(row.rev),
    parentRev: row.parent_rev == null ? null : Number(row.parent_rev),
    createdAt: Number(row.created_at),
    actorKind: text(row.actor_kind),
    actorId: text(row.actor_id),
    actorName: text(row.actor_name),
    source: text(row.source),
    summary: text(row.summary),
    sealed: Number(row.sealed) === 1,
  }
}

function rowToChange(row: Record<string, unknown>): StoredChange {
  return {
    rev: Number(row.rev),
    resource: text(row.resource),
    resourceId: text(row.resource_id),
    op: text(row.op),
    payload: typeof row.payload === 'string' ? row.payload : null,
    blobHash: typeof row.blob_hash === 'string' ? row.blob_hash : null,
    diffText: typeof row.diff_text === 'string' ? row.diff_text : null,
    isFull: Number(row.is_full) === 1,
  }
}

function rowToAudit(row: Record<string, unknown>): StoredAudit {
  return {
    id: Number(row.id),
    createdAt: Number(row.created_at),
    source: text(row.source),
    actorKind: text(row.actor_kind),
    actorId: text(row.actor_id),
    actorName: text(row.actor_name),
    action: text(row.action),
    method: text(row.method),
    path: text(row.path),
    resource: typeof row.resource === 'string' ? row.resource : null,
    resourceId: typeof row.resource_id === 'string' ? row.resource_id : null,
    querySummary: typeof row.query_summary === 'string' ? row.query_summary : null,
    status: Number(row.status),
    rev: row.rev == null ? null : Number(row.rev),
    ip: typeof row.ip === 'string' ? row.ip : null,
  }
}
