export type Point = { line: number; column: number }
export type Sel = { anchor: Point; head: Point; goal?: number }
export type Match = { start: number; end: number; line: number }

export function samePoint(a: Point, b: Point): boolean {
  return a.line === b.line && a.column === b.column
}

export function comparePoint(a: Point, b: Point): number {
  if (a.line !== b.line) return a.line - b.line
  return a.column - b.column
}

export function orderPoints(a: Point, b: Point): [Point, Point] {
  return comparePoint(a, b) <= 0 ? [a, b] : [b, a]
}

export function clampPoint(point: Point, lines: string[]): Point {
  const line = Math.max(0, Math.min(Math.max(0, lines.length - 1), point.line))
  return { line, column: Math.max(0, Math.min(lines[line]?.length ?? 0, point.column)) }
}

export function dedupeSels(sels: Sel[]): Sel[] {
  const seen = new Set<string>()
  const keep = sels.map(() => false)
  for (let index = sels.length - 1; index >= 0; index -= 1) {
    const [start, end] = orderPoints(sels[index].anchor, sels[index].head)
    const key = `${start.line}:${start.column}:${end.line}:${end.column}`
    if (seen.has(key)) continue
    seen.add(key)
    keep[index] = true
  }
  return sels.filter((_, index) => keep[index])
}

export function offsetOf(lines: string[], point: Point): number {
  let offset = 0
  const line = Math.max(0, Math.min(point.line, Math.max(0, lines.length - 1)))
  for (let index = 0; index < line; index += 1) offset += (lines[index]?.length ?? 0) + 1
  return offset + Math.max(0, Math.min(point.column, lines[line]?.length ?? 0))
}

export function pointAt(text: string, offset: number): Point {
  const clamped = Math.max(0, Math.min(offset, text.length))
  let line = 0
  let column = 0
  for (let index = 0; index < clamped; index += 1) {
    if (text.charCodeAt(index) === 10) {
      line += 1
      column = 0
    } else column += 1
  }
  return { line, column }
}

function collapsed(point: Point): Sel {
  return { anchor: point, head: point }
}

type OffsetRange = { start: number; end: number }

function mergeOffsets(ranges: OffsetRange[]): OffsetRange[] {
  const ordered = ranges.slice().sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: OffsetRange[] = []
  for (const range of ordered) {
    const prev = merged[merged.length - 1]
    if (prev && range.start === prev.start && range.end === prev.end) continue
    if (prev && range.start < prev.end) {
      prev.end = Math.max(prev.end, range.end)
      continue
    }
    merged.push({ start: range.start, end: range.end })
  }
  return merged
}

function replaceRanges(lines: string[], ranges: OffsetRange[], insert: string): { lines: string[]; sels: Sel[] } {
  const ordered = mergeOffsets(ranges)
  let next = lines.join('\n')
  const carets: number[] = []
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const { start, end } = ordered[index]
    const growth = insert.length - (end - start)
    next = next.slice(0, start) + insert + next.slice(end)
    for (let caret = 0; caret < carets.length; caret += 1) {
      if (carets[caret] >= end) carets[caret] += growth
      else if (carets[caret] > start) carets[caret] = start + insert.length
    }
    carets.unshift(start + insert.length)
  }
  return {
    lines: next.split('\n'),
    sels: dedupeSels(carets.map((offset) => collapsed(pointAt(next, offset)))),
  }
}

function selectionOffsets(lines: string[], sels: Sel[]): OffsetRange[] {
  return sels.map((sel) => {
    const [start, end] = orderPoints(sel.anchor, sel.head)
    return { start: offsetOf(lines, start), end: offsetOf(lines, end) }
  })
}

export function insertAtSels(lines: string[], sels: Sel[], text: string): { lines: string[]; sels: Sel[] } {
  return replaceRanges(lines, selectionOffsets(lines, sels), text)
}

function expandDelete(lines: string[], start: Point, end: Point, backward: boolean): [Point, Point] {
  if (!samePoint(start, end)) return [start, end]
  if (backward) {
    if (start.column === 0 && start.line === 0) return [start, end]
    if (start.column === 0) return [{ line: start.line - 1, column: lines[start.line - 1]?.length ?? 0 }, end]
    return [{ line: start.line, column: start.column - 1 }, end]
  }
  const line = lines[start.line] ?? ''
  if (start.column >= line.length && start.line >= lines.length - 1) return [start, end]
  if (start.column >= line.length) return [start, { line: start.line + 1, column: 0 }]
  return [start, { line: start.line, column: start.column + 1 }]
}

export function deleteAtSels(lines: string[], sels: Sel[], backward: boolean): { lines: string[]; sels: Sel[] } | null {
  const ranges = sels.map((sel) => {
    const [start, end] = orderPoints(sel.anchor, sel.head)
    const [from, to] = expandDelete(lines, start, end, backward)
    return { start: offsetOf(lines, from), end: offsetOf(lines, to) }
  })
  const active = mergeOffsets(ranges).filter((range) => range.end > range.start)
  if (active.length === 0) return null
  return replaceRanges(lines, active, '')
}

type LineBlock = { start: number; end: number; endBoundary: boolean }

function covered(sel: Sel): LineBlock {
  const [start, end] = orderPoints(sel.anchor, sel.head)
  if (samePoint(start, end)) return { start: start.line, end: start.line, endBoundary: false }
  if (end.column === 0 && end.line > start.line) return { start: start.line, end: end.line - 1, endBoundary: true }
  return { start: start.line, end: end.line, endBoundary: false }
}

function blocksOf(sels: Sel[]): LineBlock[] {
  const raw = sels.map(covered).sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: LineBlock[] = []
  for (const block of raw) {
    const prev = merged[merged.length - 1]
    if (prev && block.start <= prev.end + 1) {
      if (block.end > prev.end) {
        prev.end = block.end
        prev.endBoundary = block.endBoundary
      } else if (block.end === prev.end) prev.endBoundary = prev.endBoundary && block.endBoundary
      continue
    }
    merged.push({ ...block })
  }
  return merged
}

function mapPoint(point: Point, blocks: LineBlock[], dir: -1 | 1): Point {
  for (const block of blocks) {
    if (point.line >= block.start && point.line <= block.end) return { line: point.line + dir, column: point.column }
    if (block.endBoundary && point.line === block.end + 1 && point.column === 0) return { line: point.line + dir, column: 0 }
  }
  return point
}

function placeMoved(point: Point, lines: string[]): Point {
  if (point.line >= lines.length) {
    const last = Math.max(0, lines.length - 1)
    return { line: last, column: lines[last]?.length ?? 0 }
  }
  return clampPoint(point, lines)
}

function mapSels(sels: Sel[], blocks: LineBlock[], dir: -1 | 1, lines: string[]): Sel[] {
  return dedupeSels(
    sels.map((sel) => ({
      anchor: placeMoved(mapPoint(sel.anchor, blocks, dir), lines),
      head: placeMoved(mapPoint(sel.head, blocks, dir), lines),
    })),
  )
}

export function moveLines(lines: string[], sels: Sel[], dir: -1 | 1): { lines: string[]; sels: Sel[] } | null {
  const blocks = blocksOf(sels)
  if (blocks.length === 0) return null
  if (dir < 0 && blocks[0].start === 0) return null
  if (dir > 0 && blocks[blocks.length - 1].end >= lines.length - 1) return null
  const next = lines.slice()
  const ordered = dir < 0 ? blocks : blocks.slice().reverse()
  for (const block of ordered) {
    const chunk = next.slice(block.start, block.end + 1)
    if (dir < 0) {
      const above = next[block.start - 1] ?? ''
      next.splice(block.start - 1, chunk.length + 1, ...chunk, above)
    } else {
      const below = next[block.end + 1] ?? ''
      next.splice(block.start, chunk.length + 1, below, ...chunk)
    }
  }
  return { lines: next, sels: mapSels(sels, blocks, dir, next) }
}

function copyPoint(point: Point, blocks: LineBlock[], dir: -1 | 1): Point {
  let shift = 0
  for (const block of blocks) {
    const len = block.end - block.start + 1
    if (point.line < block.start) return { line: point.line + shift, column: point.column }
    if (block.endBoundary && point.line === block.end + 1 && point.column === 0) {
      return { line: block.start + shift + len * 2, column: 0 }
    }
    if (point.line <= block.end) {
      const base = block.start + shift + (dir < 0 ? 0 : len)
      return { line: base + (point.line - block.start), column: point.column }
    }
    shift += len
  }
  return { line: point.line + shift, column: point.column }
}

export function copyLines(lines: string[], sels: Sel[], dir: -1 | 1): { lines: string[]; sels: Sel[] } {
  const blocks = blocksOf(sels)
  const next: string[] = []
  let cursor = 0
  for (const block of blocks) {
    next.push(...lines.slice(cursor, block.start))
    const chunk = lines.slice(block.start, block.end + 1)
    next.push(...chunk, ...chunk)
    cursor = block.end + 1
  }
  next.push(...lines.slice(cursor))
  const mapped = dedupeSels(
    sels.map((sel) => ({
      anchor: clampPoint(copyPoint(sel.anchor, blocks, dir), next),
      head: clampPoint(copyPoint(sel.head, blocks, dir), next),
    })),
  )
  return { lines: next, sels: mapped }
}

export function deleteLines(lines: string[], sels: Sel[]): { lines: string[]; sels: Sel[] } {
  const blocks = blocksOf(sels)
  const next = lines.slice()
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    next.splice(block.start, block.end - block.start + 1)
  }
  if (next.length === 0) next.push('')
  let removed = 0
  const carets = blocks.map((block) => {
    const line = block.start - removed
    removed += block.end - block.start + 1
    if (line >= next.length) {
      const last = next.length - 1
      return collapsed({ line: last, column: next[last]?.length ?? 0 })
    }
    return collapsed({ line, column: 0 })
  })
  return { lines: next, sels: dedupeSels(carets) }
}

export function insertBlank(lines: string[], sels: Sel[], where: 'above' | 'below'): { lines: string[]; sels: Sel[] } {
  const spots = sels.map((sel, index) => {
    const [start, end] = orderPoints(sel.anchor, sel.head)
    let line = where === 'above' ? start.line : end.line
    if (where === 'below' && !samePoint(start, end) && end.column === 0 && end.line > start.line) line = end.line - 1
    return { line, index }
  })
  spots.sort((a, b) => b.line - a.line || b.index - a.index)
  const next = lines.slice()
  const carets: Point[] = new Array(sels.length)
  for (const spot of spots) {
    const at = where === 'above' ? spot.line : spot.line + 1
    next.splice(at, 0, '')
    for (const caret of carets) {
      if (caret && caret.line >= at) caret.line += 1
    }
    carets[spot.index] = { line: at, column: 0 }
  }
  return { lines: next, sels: carets.map((point) => collapsed(point)) }
}

const INDENT = '  '

function indentDelta(line: string, dir: -1 | 1): { next: string; delta: number } | null {
  if (dir > 0) return { next: INDENT + line, delta: INDENT.length }
  if (line.startsWith('\t')) return { next: line.slice(1), delta: -1 }
  const spaces = line.match(/^ */)?.[0].length ?? 0
  const removed = Math.min(INDENT.length, spaces)
  if (removed === 0) return null
  return { next: line.slice(removed), delta: -removed }
}

export function indentLines(lines: string[], sels: Sel[], dir: -1 | 1): { lines: string[]; sels: Sel[] } | null {
  const picked = new Set<number>()
  for (const line of lineNumbers(sels)) picked.add(line)
  const deltas = new Map<number, number>()
  const next = lines.slice()
  for (const line of picked) {
    const change = indentDelta(next[line] ?? '', dir)
    if (!change) continue
    next[line] = change.next
    deltas.set(line, change.delta)
  }
  if (deltas.size === 0) return null
  const mapped = sels.map((sel) => ({
    anchor: clampPoint(shiftColumn(sel.anchor, deltas), next),
    head: clampPoint(shiftColumn(sel.head, deltas), next),
  }))
  return { lines: next, sels: mapped }
}

function shiftColumn(point: Point, deltas: Map<number, number>): Point {
  const delta = deltas.get(point.line) ?? 0
  return { line: point.line, column: Math.max(0, point.column + delta) }
}

function lineNumbers(sels: Sel[]): number[] {
  const lines = new Set<number>()
  for (const sel of sels) {
    const block = covered(sel)
    for (let line = block.start; line <= block.end; line += 1) lines.add(line)
  }
  return [...lines].sort((a, b) => a - b)
}

const hashLang = new Set(['py', 'python', 'sh', 'bash', 'zsh', 'shell', 'yml', 'yaml', 'rb', 'ruby', 'toml', 'r'])
const sqlLang = new Set(['sql'])
const htmlLang = new Set(['html', 'xml', 'svg', 'md', 'markdown', 'vue'])

function commentMark(lines: string[], lineNo: number): { open: string; close: string } {
  let open = false
  let lang = ''
  for (let index = 0; index < lineNo; index += 1) {
    const match = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[index] ?? '')
    if (!match) continue
    if (!open) {
      open = true
      lang = (match[2] ?? '').toLowerCase()
    } else open = false
  }
  if (!open) return { open: '<!-- ', close: ' -->' }
  if (hashLang.has(lang)) return { open: '# ', close: '' }
  if (sqlLang.has(lang)) return { open: '-- ', close: '' }
  if (htmlLang.has(lang)) return { open: '<!-- ', close: ' -->' }
  return { open: '// ', close: '' }
}

type LineChange = { next: string; delta: number; lead: number }

function uncomment(line: string, open: string, close: string): LineChange | null {
  const lead = /^[ \t]*/.exec(line)?.[0] ?? ''
  const rest = line.slice(lead.length)
  const token = rest.startsWith(open) ? open : rest.startsWith(open.trimEnd()) ? open.trimEnd() : ''
  if (!token) return null
  let body = rest.slice(token.length)
  if (close) {
    const trimmed = close.trim()
    if (body.endsWith(close)) body = body.slice(0, -close.length)
    else if (trimmed && body.endsWith(trimmed)) {
      body = body.slice(0, -trimmed.length)
      if (body.endsWith(' ')) body = body.slice(0, -1)
    } else return null
  }
  return { next: lead + body, delta: -token.length, lead: lead.length }
}

function comment(line: string, open: string, close: string): LineChange {
  const lead = /^[ \t]*/.exec(line)?.[0] ?? ''
  const rest = line.slice(lead.length)
  return { next: `${lead}${open}${rest}${close}`, delta: open.length, lead: lead.length }
}

function shiftChange(point: Point, changes: Map<number, LineChange>): Point {
  const change = changes.get(point.line)
  if (!change) return point
  if (point.column <= change.lead) return point
  return { line: point.line, column: Math.max(change.lead, point.column + change.delta) }
}

export function toggleComments(lines: string[], sels: Sel[]): { lines: string[]; sels: Sel[] } | null {
  const picked = lineNumbers(sels)
  if (picked.length === 0) return null
  const marks = new Map(picked.map((line) => [line, commentMark(lines, line)]))
  const removable = new Map<number, LineChange>()
  let allCommented = true
  for (const line of picked) {
    const text = lines[line] ?? ''
    if (text.trim() === '') continue
    const mark = marks.get(line) ?? { open: '// ', close: '' }
    const removed = uncomment(text, mark.open, mark.close)
    if (!removed) {
      allCommented = false
      break
    }
    removable.set(line, removed)
  }
  const changes = new Map<number, LineChange>()
  const next = lines.slice()
  for (const line of picked) {
    const mark = marks.get(line) ?? { open: '// ', close: '' }
    const change = allCommented ? removable.get(line) : comment(next[line] ?? '', mark.open, mark.close)
    if (!change || change.next === (lines[line] ?? '')) continue
    next[line] = change.next
    changes.set(line, change)
  }
  if (changes.size === 0) return null
  return {
    lines: next,
    sels: sels.map((sel) => ({
      anchor: clampPoint(shiftChange(sel.anchor, changes), next),
      head: clampPoint(shiftChange(sel.head, changes), next),
    })),
  }
}

export function formatDocument(text: string): string {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[ \t]+$/g, '')).join('\n')
}

function isWordChar(char: string): boolean {
  return /[\p{L}\p{N}_]/u.test(char)
}

type Span = { start: number; end: number; word: boolean }

let segmenter: Intl.Segmenter | null | undefined

function wordSegmenter(): Intl.Segmenter | null {
  if (segmenter !== undefined) return segmenter
  try {
    segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
  } catch {
    segmenter = null
  }
  return segmenter
}

function allSpans(line: string): Span[] {
  if (!line) return []
  const tool = wordSegmenter()
  if (!tool) return fallbackSpans(line)
  const spans: Span[] = []
  for (const part of tool.segment(line)) {
    const start = part.index
    const end = start + part.segment.length
    if (end <= start) continue
    spans.push({ start, end, word: part.isWordLike === true })
  }
  return spans
}

function wordSpans(line: string): Span[] {
  return allSpans(line).filter((span) => span.word)
}

function fallbackSpans(line: string): Span[] {
  const spans: Span[] = []
  let index = 0
  while (index < line.length) {
    const start = index
    const word = isWordChar(line[index] ?? '')
    const space = /\s/u.test(line[index] ?? '')
    const step = line.codePointAt(index)! > 0xffff ? 2 : 1
    index += step
    if (word) {
      while (index < line.length && isWordChar(line[index] ?? '')) index += line.codePointAt(index)! > 0xffff ? 2 : 1
      spans.push({ start, end: index, word: true })
    } else if (space) {
      while (index < line.length && /\s/u.test(line[index] ?? '')) index += line.codePointAt(index)! > 0xffff ? 2 : 1
      spans.push({ start, end: index, word: false })
    } else {
      while (index < line.length && !isWordChar(line[index] ?? '') && !/\s/u.test(line[index] ?? '')) index += line.codePointAt(index)! > 0xffff ? 2 : 1
      spans.push({ start, end: index, word: false })
    }
  }
  return spans
}

export function wordBounds(line: string, column: number): [number, number] {
  if (line.length === 0) return [column, column]
  const index = Math.max(0, Math.min(column, line.length))
  const spans = wordSpans(line)
  const inside = spans.find((span) => index >= span.start && index < span.end)
  if (inside) return [inside.start, inside.end]
  const prev = [...spans].reverse().find((span) => span.end === index)
  if (prev) return [prev.start, prev.end]
  return [index, index]
}

export function tokenBounds(line: string, column: number): [number, number] {
  if (line.length === 0) return [0, 0]
  const index = Math.max(0, Math.min(column, line.length - 1))
  for (const span of allSpans(line)) {
    if (index < span.start || index >= span.end) continue
    if (span.word || !/^\s+$/u.test(line.slice(span.start, span.end))) return [span.start, span.end]
    break
  }
  return wordBounds(line, column)
}

export function moveByWord(lines: string[], point: Point, dir: -1 | 1): Point {
  if (lines.length === 0) return { line: 0, column: 0 }
  const lineNo = Math.max(0, Math.min(point.line, lines.length - 1))
  const line = lines[lineNo] ?? ''
  const column = Math.max(0, Math.min(point.column, line.length))
  const spans = wordSpans(line)
  if (dir > 0) {
    const next = spans.find((span) => span.start > column)
    if (next) return { line: lineNo, column: next.start }
    if (lineNo < lines.length - 1) {
      const following = lines[lineNo + 1] ?? ''
      return { line: lineNo + 1, column: wordSpans(following)[0]?.start ?? 0 }
    }
    return { line: lineNo, column: line.length }
  }
  const prev = [...spans].reverse().find((span) => span.start < column)
  if (prev) return { line: lineNo, column: prev.start }
  if (lineNo > 0) {
    const previous = lines[lineNo - 1] ?? ''
    const last = wordSpans(previous).at(-1)
    return { line: lineNo - 1, column: last ? last.start : 0 }
  }
  return { line: lineNo, column: 0 }
}

function selKey(sel: Sel): string {
  const [start, end] = orderPoints(sel.anchor, sel.head)
  return `${start.line}:${start.column}:${end.line}:${end.column}`
}

function sliceBetween(text: string, start: Point, end: Point): string {
  const from = pointOffset(text, start)
  const to = pointOffset(text, end)
  return text.slice(Math.min(from, to), Math.max(from, to))
}

function pointOffset(text: string, point: Point): number {
  let line = 0
  let column = 0
  let offset = 0
  while (offset < text.length && (line < point.line || (line === point.line && column < point.column))) {
    if (text.charCodeAt(offset) === 10) {
      line += 1
      column = 0
    } else column += 1
    offset += 1
  }
  return offset
}

export function selectNext(text: string, sels: Sel[]): Sel[] | null {
  if (sels.length === 0) return null
  const primary = sels[sels.length - 1]
  const [start, end] = orderPoints(primary.anchor, primary.head)
  if (samePoint(start, end)) {
    const lines = text.split('\n')
    const [from, to] = wordBounds(lines[start.line] ?? '', start.column)
    if (from === to) return null
    return [...sels.slice(0, -1), { anchor: { line: start.line, column: from }, head: { line: start.line, column: to } }]
  }
  const needle = sliceBetween(text, start, end)
  if (!needle) return null
  const occupied = new Set(sels.map(selKey))
  let from = pointOffset(text, end)
  while (from <= text.length) {
    const at = text.indexOf(needle, from)
    if (at < 0) return null
    const anchor = pointAt(text, at)
    const head = pointAt(text, at + needle.length)
    const sel = { anchor, head }
    if (!occupied.has(selKey(sel))) return [...sels, sel]
    from = at + needle.length
  }
  return null
}

export function selectAllOccurrences(text: string, sels: Sel[]): Sel[] | null {
  if (sels.length === 0) return null
  const primary = sels[sels.length - 1]
  const [start, end] = orderPoints(primary.anchor, primary.head)
  let needle = ''
  if (samePoint(start, end)) {
    const lines = text.split('\n')
    const [from, to] = wordBounds(lines[start.line] ?? '', start.column)
    if (from === to) return null
    needle = (lines[start.line] ?? '').slice(from, to)
  } else needle = sliceBetween(text, start, end)
  if (!needle) return null
  const found: Sel[] = []
  let from = 0
  while (from <= text.length && found.length < 2000) {
    const at = text.indexOf(needle, from)
    if (at < 0) break
    found.push({ anchor: pointAt(text, at), head: pointAt(text, at + needle.length) })
    from = at + needle.length
  }
  return found.length ? found : null
}

export function cursorsAtLineEnds(lines: string[], sels: Sel[]): Sel[] {
  return lineNumbers(sels).map((line) => collapsed({ line, column: lines[line]?.length ?? 0 }))
}

export function selectionsFromMatches(text: string, matches: { start: number; end: number }[]): Sel[] {
  return matches
    .filter((match) => match.end > match.start)
    .slice(0, 2000)
    .map((match) => ({ anchor: pointAt(text, match.start), head: pointAt(text, match.end) }))
}

export function collectMatches(text: string, query: string, regex: boolean, sensitive: boolean): { matches: Match[]; invalid: boolean } {
  if (!query) return { matches: [], invalid: false }
  if (!regex) {
    const hay = sensitive ? text : text.toLowerCase()
    const needle = sensitive ? query : query.toLowerCase()
    const matches: Match[] = []
    let from = 0
    while (needle && from <= hay.length) {
      const at = hay.indexOf(needle, from)
      if (at < 0) break
      matches.push(locate(text, at, at + needle.length))
      from = at + Math.max(1, needle.length)
      if (matches.length >= 2000) break
    }
    return { matches, invalid: false }
  }
  let pattern: RegExp
  try {
    pattern = new RegExp(query, sensitive ? 'g' : 'gi')
  } catch {
    return { matches: [], invalid: true }
  }
  const matches: Match[] = []
  for (const found of text.matchAll(pattern)) {
    if (!found[0]) continue
    const start = found.index ?? 0
    matches.push(locate(text, start, start + found[0].length))
    if (matches.length >= 2000) break
  }
  return { matches, invalid: false }
}

function locate(text: string, start: number, end: number): Match {
  return { start, end, line: text.slice(0, start).split('\n').length - 1 }
}

function expandReplacement(slice: string, replacement: string, regex: boolean, query: string, sensitive: boolean): string {
  if (!regex) return replacement
  let pattern: RegExp
  try {
    pattern = new RegExp(query, sensitive ? '' : 'i')
  } catch {
    return replacement
  }
  const found = pattern.exec(slice)
  const groups = found && found[0] === slice ? found : null
  return replacement.replace(/\$(\$|&|\d+)/g, (_, token: string) => {
    if (token === '$') return '$'
    if (token === '&') return slice
    return groups?.[Number(token)] ?? ''
  })
}

export function replaceOnce(
  text: string,
  start: number,
  end: number,
  replacement: string,
  regex: boolean,
  query: string,
  sensitive: boolean,
): { text: string; caret: number } {
  const insert = expandReplacement(text.slice(start, end), replacement, regex, query, sensitive)
  return { text: text.slice(0, start) + insert + text.slice(end), caret: start + insert.length }
}

export function replaceAllMatches(text: string, query: string, replacement: string, regex: boolean, sensitive: boolean): string {
  const found = collectMatches(text, query, regex, sensitive)
  if (found.invalid || found.matches.length === 0) return text
  let next = text
  for (let index = found.matches.length - 1; index >= 0; index -= 1) {
    const match = found.matches[index]
    const insert = expandReplacement(text.slice(match.start, match.end), replacement, regex, query, sensitive)
    next = next.slice(0, match.start) + insert + next.slice(match.end)
  }
  return next
}
