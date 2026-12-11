export type Status = string

export type Group = {
  id: string
  name: string
  color: string
}
export type Category = string

export type CategoryItem = {
  id: string
  name: string
}
export type SortKey = 'title' | 'status' | 'category' | 'due'
export type SortDir = 'asc' | 'desc'
export type SortState = { key: SortKey | null; dir: SortDir }
export type DueTone = 'overdue' | 'today' | 'soon' | 'later' | 'none' | 'done'

export type Task = {
  id: string
  title: string
  status: Status
  category: Category
  due: string
  tags: string[]
  body: string
  refs: string[]
}

export type DatabasePage = {
  id: string
  kind: 'database'
  title: string
  section: string
  description: string
}

export type DocPage = {
  id: string
  kind: 'doc'
  title: string
  section: string
  markdown: string
}

export type PageInfo = DatabasePage | DocPage

export const defaultGroups: Group[] = [
  { id: 'plan', name: '计划', color: '#7a756c' },
  { id: 'doing', name: '进行中', color: '#52667a' },
  { id: 'done', name: '完成', color: '#4f7361' },
  { id: 'dropped', name: '放弃', color: '#806660' },
]

export const groupColors = ['#7a756c', '#52667a', '#4f7361', '#806660', '#74644e', '#655f74', '#556966', '#74574f']

const legacyStatus: Record<string, Status> = {
  todo: 'plan',
  plan: 'plan',
  doing: 'doing',
  review: 'doing',
  done: 'done',
  dropped: 'dropped',
}

export const defaultCategories: CategoryItem[] = [
  { id: 'work', name: '工作' },
  { id: 'life', name: '生活' },
  { id: 'fun', name: '娱乐' },
]

export const suggestedTags = ['设计', '研发', '文案', '数据', '合规', '研究', '购买', '发布']

export const noteCategory = 'note'
export const logCategory = 'log'
export const draftCategory = 'draft'

export function isNote(task: { category: string }): boolean {
  return task.category === noteCategory
}

export function isLog(task: { category: string }): boolean {
  return task.category === logCategory
}

export function isDraft(task: { category: string }): boolean {
  return task.category === draftCategory
}

export function isPlan(task: { category: string }): boolean {
  return !isNote(task) && !isLog(task) && !isDraft(task)
}

export function isLinkable(task: { category: string }): boolean {
  return isDraft(task) || isPlan(task)
}

export function cleanRefs(task: Pick<Task, 'id' | 'category' | 'refs'>, tasks: Pick<Task, 'id' | 'category'>[]): string[] {
  if (!isPlan(task)) return []
  const seen = new Set<string>()
  const refs: string[] = []
  for (const id of task.refs) {
    if (id === task.id || seen.has(id)) continue
    const target = tasks.find((item) => item.id === id)
    if (!target || !isLinkable(target)) continue
    seen.add(id)
    refs.push(id)
  }
  return refs
}

export function sanitizeTaskRefs(tasks: Task[]): Task[] {
  let changed = false
  const next = tasks.map((task) => {
    const refs = cleanRefs(task, tasks)
    if (refs.length === task.refs.length && refs.every((id, index) => id === task.refs[index])) return task
    changed = true
    return { ...task, refs }
  })
  return changed ? next : tasks
}

export function addTaskRef(tasks: Task[], ownerId: string, targetId: string): Task[] {
  if (ownerId === targetId) return tasks
  const owner = tasks.find((task) => task.id === ownerId)
  const target = tasks.find((task) => task.id === targetId)
  if (!owner || !target || !isPlan(owner) || !isLinkable(target) || owner.refs.includes(targetId)) return tasks
  return tasks.map((task) => (task.id === ownerId ? { ...task, refs: [...task.refs, targetId] } : task))
}

export function removeTaskRef(tasks: Task[], ownerId: string, targetId: string): Task[] {
  const owner = tasks.find((task) => task.id === ownerId)
  if (!owner || !owner.refs.includes(targetId)) return tasks
  return tasks.map((task) => (task.id === ownerId ? { ...task, refs: task.refs.filter((id) => id !== targetId) } : task))
}

export type MarkdownHeading = { level: number; text: string; line: number }

export function markdownHeadings(markdown: string): MarkdownHeading[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const fenceAt: number[] = []
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fenceAt.push(index)
  })
  const inside = new Set<number>()
  for (let pair = 0; pair + 1 < fenceAt.length; pair += 2) {
    for (let index = fenceAt[pair] + 1; index < fenceAt[pair + 1]; index += 1) inside.add(index)
  }
  const headings: MarkdownHeading[] = []
  lines.forEach((line, index) => {
    if (inside.has(index)) return
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!match) return
    headings.push({ level: match[1].length, text: match[2].trim(), line: index })
  })
  return headings
}

export function isStatus(value: unknown): value is Status {
  return typeof value === 'string' && value.trim() !== ''
}

export function coerceStatus(value: unknown): Status | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  return legacyStatus[value] ?? value.trim()
}

export function groupName(groups: Group[], id: string): string {
  const name = groups.find((group) => group.id === id)?.name.trim()
  return name || '未命名'
}

export function tint(hex: string, alpha: number): string {
  const raw = hex.replace('#', '')
  const value = raw.length === 6 ? raw : '7a756c'
  const red = Number.parseInt(value.slice(0, 2), 16)
  const green = Number.parseInt(value.slice(2, 4), 16)
  const blue = Number.parseInt(value.slice(4, 6), 16)
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

export function isCategory(value: unknown): value is Category {
  return typeof value === 'string' && value.trim() !== ''
}

export function categoryName(categories: CategoryItem[], id: string): string {
  const name = categories.find((item) => item.id === id)?.name.trim()
  return name || '未命名'
}

export function displayTitle(task: { title: string }): string {
  return task.title.trim()
}

export function todayISO(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number)
  const date = new Date(year, (month ?? 1) - 1, day ?? 1)
  date.setDate(date.getDate() + days)
  return todayISO(date)
}

export function formatDue(iso: string, today = todayISO()): string {
  const [year, month, day] = iso.split('-')
  if (!year || !month || !day) return iso
  const text = `${Number(month)}月${Number(day)}日`
  return year === today.slice(0, 4) ? text : `${year}年${text}`
}

export function dueInfo(
  iso: string,
  status: Status,
  today = todayISO(),
): { text: string; tone: DueTone } {
  if (!iso) return { text: '未排期', tone: 'none' }
  const pretty = formatDue(iso, today)
  if (status === 'done' || status === 'dropped') return { text: pretty, tone: 'done' }
  if (iso < today) return { text: `逾期 ${pretty}`, tone: 'overdue' }
  if (iso === today) return { text: '今天', tone: 'today' }
  if (iso === addDays(today, 1)) return { text: '明天', tone: 'soon' }
  return { text: pretty, tone: 'later' }
}

export function isOverdue(task: Task, today = todayISO()): boolean {
  return Boolean(task.due) && task.status !== 'done' && task.status !== 'dropped' && task.due < today
}

export function isSameTask(a: Task, b: Task): boolean {
  if (
    a.title !== b.title ||
    a.body !== b.body ||
    a.due !== b.due ||
    a.status !== b.status ||
    a.category !== b.category ||
    a.tags.length !== b.tags.length ||
    a.refs.length !== b.refs.length
  ) {
    return false
  }
  return a.tags.every((tag, index) => tag === b.tags[index]) && a.refs.every((id, index) => id === b.refs[index])
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function createTask(partial: Partial<Omit<Task, 'id'>> = {}): Task {
  return {
    id: uid('task'),
    title: '',
    status: 'plan',
    category: 'work',
    due: '',
    tags: [],
    body: '',
    refs: [],
    ...partial,
  }
}

export function insertTask(tasks: Task[], task: Task): Task[] {
  const next = tasks.slice()
  let last = -1
  next.forEach((item, index) => {
    if (item.status === task.status) last = index
  })
  next.splice(last + 1, 0, task)
  return next
}

export function placeTask(tasks: Task[], id: string, status: Status, beforeId: string | null): Task[] | null {
  const current = tasks.find((task) => task.id === id)
  if (!current) return null
  if (beforeId === id) return null
  const rest = tasks.filter((task) => task.id !== id)
  const moving = { ...current, status }
  let index = rest.length
  if (beforeId) {
    const at = rest.findIndex((task) => task.id === beforeId)
    if (at >= 0) index = at
  } else {
    let last = -1
    rest.forEach((task, at) => {
      if (task.status === status) last = at
    })
    index = last + 1
  }
  const placed = rest.slice()
  placed.splice(index, 0, moving)
  if (placed.every((task, at) => task.id === tasks[at]?.id && task.status === tasks[at]?.status)) return null
  return placed
}

export function filterTasks(
  tasks: Task[],
  query: string,
  category: Category | 'all',
  groups: Group[],
  categories: CategoryItem[],
): Task[] {
  const needle = query.trim().toLowerCase()
  return tasks.filter((task) => {
    if (category !== 'all' && task.category !== category) return false
    if (!needle) return true
    const blob = [
      task.title,
      task.body,
      categoryName(categories, task.category),
      groupName(groups, task.status),
      ...task.tags,
    ]
      .join('\n')
      .toLowerCase()
    return blob.includes(needle)
  })
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, 'zh-CN')
}

function noteStamp(id: string): number {
  const part = id.split('-')[1] ?? ''
  const value = Number.parseInt(part, 36)
  return Number.isFinite(value) ? value : 0
}

export function sortNotes(tasks: Task[]): Task[] {
  return tasks.slice().sort((a, b) => {
    if (a.due !== b.due) {
      if (!a.due) return 1
      if (!b.due) return -1
      return a.due < b.due ? 1 : -1
    }
    return noteStamp(b.id) - noteStamp(a.id)
  })
}

export function sortTasks(tasks: Task[], sort: SortState, groups: Group[], categories: CategoryItem[]): Task[] {
  if (!sort.key) return tasks
  const sign = sort.dir === 'asc' ? 1 : -1
  const key = sort.key
  return tasks.slice().sort((a, b) => {
    if (key === 'due') {
      if (!a.due && !b.due) return 0
      if (!a.due) return 1
      if (!b.due) return -1
      if (a.due === b.due) return 0
      return a.due < b.due ? -sign : sign
    }
    if (key === 'status') {
      const order = groups.map((group) => group.id)
      return (order.indexOf(a.status) - order.indexOf(b.status)) * sign
    }
    if (key === 'category') {
      return compareText(categoryName(categories, a.category), categoryName(categories, b.category)) * sign
    }
    return compareText(displayTitle(a), displayTitle(b)) * sign
  })
}
