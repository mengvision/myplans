import { markdownHeadings, type MarkdownHeading } from './domain'

const dayPattern = /^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/

export function dayKey(text: string): string | null {
  const match = dayPattern.exec(text.trim())
  if (!match) return null
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return `${match[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function monthEnd(month: string): string {
  const [year, mon] = month.split('-').map(Number)
  const last = new Date(year, mon, 0).getDate()
  return `${month}-${String(last).padStart(2, '0')}`
}

export function monthLabel(month: string): string {
  const [year, mon] = month.split('-')
  return `${year}年${Number(mon)}月`
}

export function dailyMonths(source: string): string[] {
  const months = new Set<string>()
  for (const heading of markdownHeadings(source)) {
    const iso = dayKey(heading.text)
    if (iso) months.add(iso.slice(0, 7))
  }
  return [...months].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
}

export function countDays(source: string, from: string, to: string): number {
  const [lo, hi] = bounds(from, to)
  let count = 0
  for (const heading of markdownHeadings(source)) {
    const iso = dayKey(heading.text)
    if (iso && iso >= lo && iso <= hi) count += 1
  }
  return count
}

export function wholeDaily(source: string): string {
  const text = source.replace(/\r\n?/g, '\n')
  if (text.trim() === '') return ''
  return text.endsWith('\n') ? text : `${text}\n`
}

export function sliceDaily(source: string, from: string, to: string): string {
  const text = source.replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const headings = markdownHeadings(text)
  const [lo, hi] = bounds(from, to)
  const picked = daySpans(headings, lines.length).filter((span) => span.iso >= lo && span.iso <= hi)
  if (picked.length === 0) return ''
  const keep = new Array<boolean>(lines.length).fill(false)
  for (const span of picked) {
    for (let line = span.start; line < span.end; line += 1) keep[line] = true
    for (const ancestor of headingPath(headings, span.start)) {
      if (ancestor.level >= span.level) continue
      const key = dayKey(ancestor.text)
      if (key && (key < lo || key > hi)) continue
      keep[ancestor.line] = true
    }
  }
  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index]
    const next = headings[index + 1]
    if (!heading || !next || !keep[heading.line] || !keep[next.line]) continue
    for (let line = heading.line + 1; line < next.line; line += 1) keep[line] = true
  }
  const out = lines.filter((_, line) => keep[line])
  while (out.length > 0 && out[0]?.trim() === '') out.shift()
  while (out.length > 0 && out[out.length - 1]?.trim() === '') out.pop()
  return out.length === 0 ? '' : `${out.join('\n')}\n`
}

export function dailyDownloadName(from: string, to: string): string {
  if (!from && !to) return 'Daily'
  const [lo, hi] = bounds(from, to)
  const start = lo === '0000-00-00' ? '' : lo
  const end = hi === '9999-99-99' ? '' : hi
  if (start && end && start !== end) return `Daily ${start} 至 ${end}`
  if (start && end) return `Daily ${start}`
  if (start) return `Daily 从 ${start}`
  return `Daily 至 ${end}`
}

export function downloadTextFile(name: string, text: string) {
  const safe = name.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || 'Daily'
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${safe}.md`
  link.click()
  URL.revokeObjectURL(url)
}

type DaySpan = { iso: string; start: number; end: number; level: number }

function bounds(from: string, to: string): [string, string] {
  const start = from || '0000-00-00'
  const end = to || '9999-99-99'
  return start <= end ? [start, end] : [end, start]
}

function daySpans(headings: MarkdownHeading[], lineCount: number): DaySpan[] {
  const spans: DaySpan[] = []
  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index]
    if (!heading) continue
    const iso = dayKey(heading.text)
    if (!iso) continue
    let end = lineCount
    for (let next = index + 1; next < headings.length; next += 1) {
      const following = headings[next]
      if (following && following.level <= heading.level) {
        end = following.line
        break
      }
    }
    spans.push({ iso, start: heading.line, end, level: heading.level })
  }
  return spans
}

function headingPath(headings: MarkdownHeading[], line: number): MarkdownHeading[] {
  const path: MarkdownHeading[] = []
  for (const heading of headings) {
    if (heading.line >= line) break
    while (path.length > 0 && path[path.length - 1].level >= heading.level) path.pop()
    path.push(heading)
  }
  return path
}
