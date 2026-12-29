export type DailyPeriod = {
  kind: 'week' | 'month' | 'year' | 'range' | 'day'
  from: string
  to: string
  label: string
}

export type DailyDay = {
  date: string
  heading: string
  body: string
}

export type DailySlice = {
  period: DailyPeriod
  dayCount: number
  days: DailyDay[]
  markdown: string
}

type Heading = { level: number; text: string; line: number }
type DaySpan = { iso: string; heading: string; start: number; end: number; level: number }

const dayPattern = /^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/

export function dayKey(text: string): string | null {
  const match = dayPattern.exec(text.trim())
  if (!match) return null
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return `${match[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function todayISO(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function resolveWeek(token: string | undefined, now = new Date()): DailyPeriod {
  const current = isoWeek(now)
  if (!token || token === 'current' || token === 'this') return weekPeriod(current.year, current.week)
  if (token === 'last') {
    const previous = new Date(now)
    previous.setDate(previous.getDate() - 7)
    const week = isoWeek(previous)
    return weekPeriod(week.year, week.week)
  }
  const match = /^(\d{4})-W(\d{2})$/.exec(token)
  if (!match) throw new Error('周格式应为 YYYY-Www、current 或 last')
  return weekPeriod(Number(match[1]), Number(match[2]))
}

export function resolveMonth(token: string | undefined, now = new Date()): DailyPeriod {
  if (!token || token === 'current' || token === 'this') {
    return monthPeriod(now.getFullYear(), now.getMonth() + 1)
  }
  if (token === 'last') {
    const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    return monthPeriod(previous.getFullYear(), previous.getMonth() + 1)
  }
  const match = /^(\d{4})-(\d{2})$/.exec(token)
  if (!match) throw new Error('月份格式应为 YYYY-MM、current 或 last')
  return monthPeriod(Number(match[1]), Number(match[2]))
}

export function resolveYear(token: string | undefined, now = new Date()): DailyPeriod {
  if (!token || token === 'current' || token === 'this') return yearPeriod(now.getFullYear())
  if (token === 'last') return yearPeriod(now.getFullYear() - 1)
  if (!/^\d{4}$/.test(token)) throw new Error('年份格式应为 YYYY、current 或 last')
  return yearPeriod(Number(token))
}

export function resolveRange(from: string, to: string): DailyPeriod {
  if (!isISODate(from) || !isISODate(to)) throw new Error('日期格式应为 YYYY-MM-DD')
  const start = from <= to ? from : to
  const end = from <= to ? to : from
  return { kind: 'range', from: start, to: end, label: `${start} 至 ${end}` }
}

export function resolveDay(date: string): DailyPeriod {
  if (!isISODate(date)) throw new Error('日期格式应为 YYYY-MM-DD')
  return { kind: 'day', from: date, to: date, label: date }
}

export function sliceDaily(source: string, period: DailyPeriod): DailySlice {
  const text = source.replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const headings = markdownHeadings(text)
  const spans = daySpans(headings, lines.length).filter((span) => span.iso >= period.from && span.iso <= period.to)
  const days = spans.map((span) => ({
    date: span.iso,
    heading: span.heading,
    body: lines.slice(span.start, span.end).join('\n').replace(/\n+$/, ''),
  }))
  return {
    period,
    dayCount: days.length,
    days,
    markdown: sliceMarkdown(text, period.from, period.to),
  }
}

export function readDay(source: string, date: string): DailyDay | null {
  return sliceDaily(source, resolveDay(date)).days[0] ?? null
}

export function replaceDay(source: string, date: string, body: string): string {
  const text = source.replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const headings = markdownHeadings(text)
  const span = daySpans(headings, lines.length).find((item) => item.iso === date)
  const nextBody = body.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  if (!span) {
    const block = nextBody.startsWith('#') ? nextBody : `# ${date}\n\n${nextBody}`
    const prefix = text.trim() === '' ? '' : `${text.replace(/\n+$/, '')}\n\n`
    return `${prefix}${block}\n`
  }
  const replacement = nextBody.startsWith('#') ? nextBody.split('\n') : [lines[span.start] ?? `# ${date}`, '', ...nextBody.split('\n')]
  const next = [...lines.slice(0, span.start), ...replacement, ...lines.slice(span.end)]
  return `${next.join('\n').replace(/\n+$/, '')}\n`
}

export function appendDaily(source: string, text: string, date = todayISO()): string {
  const current = readDay(source, date)
  const addition = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  if (!current) return replaceDay(source, date, addition)
  const merged = `${current.body.replace(/\n+$/, '')}\n\n${addition}`
  return replaceDay(source, date, merged)
}

export function searchDaily(source: string, query: string, period?: DailyPeriod): DailyDay[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const slice = period ? sliceDaily(source, period) : sliceDaily(source, { kind: 'range', from: '0000-00-00', to: '9999-99-99', label: '全部' })
  return slice.days.filter((day) => `${day.heading}\n${day.body}`.toLowerCase().includes(needle))
}

function weekPeriod(year: number, week: number): DailyPeriod {
  const monday = isoWeekMonday(year, week)
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  return {
    kind: 'week',
    from: todayISO(monday),
    to: todayISO(sunday),
    label: `${year}年第${week}周`,
  }
}

function monthPeriod(year: number, month: number): DailyPeriod {
  if (month < 1 || month > 12) throw new Error('月份格式应为 YYYY-MM、current 或 last')
  const from = `${year}-${String(month).padStart(2, '0')}-01`
  const last = new Date(year, month, 0).getDate()
  const to = `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`
  return { kind: 'month', from, to, label: `${year}年${month}月` }
}

function yearPeriod(year: number): DailyPeriod {
  return { kind: 'year', from: `${year}-01-01`, to: `${year}-12-31`, label: `${year}年` }
}

function isoWeek(now: Date): { year: number; week: number } {
  const date = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return { year: date.getUTCFullYear(), week }
}

function isoWeekMonday(year: number, week: number): Date {
  const jan4 = new Date(year, 0, 4)
  const day = jan4.getDay() || 7
  const monday = new Date(jan4)
  monday.setDate(jan4.getDate() - day + 1 + (week - 1) * 7)
  return monday
}

function isISODate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function markdownHeadings(markdown: string): Heading[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const fenceAt: number[] = []
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fenceAt.push(index)
  })
  const inside = new Set<number>()
  for (let pair = 0; pair + 1 < fenceAt.length; pair += 2) {
    for (let index = fenceAt[pair] + 1; index < fenceAt[pair + 1]; index += 1) inside.add(index)
  }
  const headings: Heading[] = []
  lines.forEach((line, index) => {
    if (inside.has(index)) return
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!match) return
    headings.push({ level: match[1].length, text: match[2].trim(), line: index })
  })
  return headings
}

function daySpans(headings: Heading[], lineCount: number): DaySpan[] {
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
    spans.push({ iso, heading: heading.text, start: heading.line, end, level: heading.level })
  }
  return spans
}

function sliceMarkdown(source: string, from: string, to: string): string {
  const text = source.replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const headings = markdownHeadings(text)
  const picked = daySpans(headings, lines.length).filter((span) => span.iso >= from && span.iso <= to)
  if (picked.length === 0) return ''
  const keep = new Array<boolean>(lines.length).fill(false)
  for (const span of picked) {
    for (let line = span.start; line < span.end; line += 1) keep[line] = true
  }
  const out = lines.filter((_, line) => keep[line])
  while (out.length > 0 && out[0]?.trim() === '') out.shift()
  while (out.length > 0 && out[out.length - 1]?.trim() === '') out.pop()
  return out.length === 0 ? '' : `${out.join('\n')}\n`
}
