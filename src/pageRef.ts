import { displayTitle, isDraft, isLinkable, type Task } from './domain'

const PAGE_PATH = /^\/page\/([A-Za-z0-9_-]+)$/

export function pageHref(id: string): string {
  return `/page/${id}`
}

export function pageIdFromHref(href: string): string | null {
  const trimmed = href.trim()
  const direct = PAGE_PATH.exec(trimmed)
  if (direct) return direct[1]
  try {
    const match = PAGE_PATH.exec(new URL(trimmed, 'http://local.invalid').pathname)
    return match?.[1] ?? null
  } catch {
    return null
  }
}

export function matchPageChoices<T extends { label: string; hint?: string }>(query: string, choices: T[]): T[] {
  const needle = query.trim().toLowerCase()
  return choices
    .filter((choice) => needle === '' || choice.label.toLowerCase().includes(needle))
    .slice()
    .sort((a, b) => {
      if (a.hint !== b.hint) return a.hint === '草稿' ? -1 : 1
      return a.label.localeCompare(b.label, 'zh-CN')
    })
}

export function pageSlash(before: string): { from: number; query: string } | null {
  const at = before.lastIndexOf('/page')
  if (at < 0) return null
  if (at > 0 && !/\s/.test(before[at - 1] ?? '')) return null
  const rest = before.slice(at + '/page'.length)
  if (rest !== '' && !/^\s/.test(rest)) return null
  return { from: at, query: rest.trim() }
}

export function pageLink(id: string, title: string): string {
  const label = title.replace(/[[\]\r\n]/g, ' ').replace(/\s+/g, ' ').trim() || '未命名'
  return `[${label}](${pageHref(id)})`
}

export function pageIdsIn(markdown: string): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  mapVisible(markdown, (text) => {
    for (const match of text.matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/g)) {
      const at = match.index ?? 0
      if (at > 0 && text[at - 1] === '!') continue
      const id = pageIdFromHref(match[1])
      if (!id || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }
    return text
  })
  return ids
}

export function stripPageLink(markdown: string, id: string): string {
  const pattern = new RegExp(`\\[[^\\]\\n]*\\]\\(${escapeReg(pageHref(id))}\\)`, 'g')
  return mapVisible(markdown, (text) =>
    text.replace(pattern, (whole, offset: number) => (offset > 0 && text[offset - 1] === '!' ? whole : '')),
  )
}

export function materializePageRefs(tasks: Task[]): Task[] {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  let changed = false
  const next = tasks.map((task) => {
    if (!isLinkable(task)) {
      if (task.refs.length === 0) return task
      changed = true
      return { ...task, refs: [] }
    }
    const present = new Set(pageIdsIn(task.body))
    const missing = task.refs.filter((id) => {
      if (id === task.id || present.has(id)) return false
      const target = byId.get(id)
      return Boolean(target && isLinkable(target))
    })
    let body = task.body
    if (missing.length > 0) {
      const links = missing.map((id) => {
        const target = byId.get(id)
        const title = target ? displayTitle(target) || (isDraft(target) ? '未命名草稿' : '未命名任务') : '未命名'
        return pageLink(id, title)
      })
      const base = task.body.replace(/\s+$/, '')
      const block = links.join('\n')
      body = base === '' ? `${block}\n` : `${base}\n\n${block}\n`
    }
    const refs = pageIdsIn(body).filter((id) => {
      if (id === task.id) return false
      const target = byId.get(id)
      return Boolean(target && isLinkable(target))
    })
    const sameRefs = refs.length === task.refs.length && refs.every((id, index) => id === task.refs[index])
    if (body === task.body && sameRefs) return task
    changed = true
    return { ...task, body, refs }
  })
  return changed ? next : tasks
}

function mapVisible(markdown: string, map: (text: string) => string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let fence = ''
  return lines
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        const token = line.trim().startsWith('~~~') ? '~~~' : '```'
        if (!fence) fence = token
        else if (line.trim().startsWith(fence)) fence = ''
        return line
      }
      if (fence) return line
      return line
        .split(/(`[^`]*`)/)
        .map((part, index) => (index % 2 === 1 ? part : map(part)))
        .join('')
    })
    .join('\n')
}

function escapeReg(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
