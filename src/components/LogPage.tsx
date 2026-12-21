import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { shikiTheme, useCodeStyle } from '../codeStyle'
import { DailyDownload } from './DailyDownload'
import { markdownHeadings, type MarkdownHeading } from '../domain'
import { pageIdFromHref } from '../pageRef'
import { highlightLog, type LineToken } from '../logHighlight'
import { captureClipboard, pastedText } from '../pasteSource'
import {
  clampPoint,
  collectMatches,
  copyLines,
  cursorsAtLineEnds,
  dedupeSels,
  deleteAtSels,
  deleteLines,
  formatDocument,
  indentLines,
  insertAtSels,
  insertBlank,
  moveByWord,
  moveLines,
  offsetOf,
  orderPoints,
  pointAt,
  replaceAllMatches,
  replaceOnce,
  samePoint,
  selectAllOccurrences,
  selectNext,
  selectionsFromMatches,
  tokenBounds,
  toggleComments,
  type Match,
  type Point,
  type Sel,
} from '../sourceEdit'

type SourceDoc = { id: string; title: string; body: string }

type LogPageProps = {
  body: string
  onChange: (body: string) => void
  library?: SourceDoc[]
  onOpenDoc?: (id: string) => void
  onReplaceDoc?: (id: string, body: string) => void
}

type Snap = { body: string; cursor: Point; anchor: Point | null; carets: Sel[] }

const emptyLibrary: SourceDoc[] = []

const LINE = 24
const OVERSCAN = 12

export function LogPage({ body, onChange, library = emptyLibrary, onOpenDoc, onReplaceDoc }: LogPageProps) {
  const frameRef = useRef<HTMLDivElement>(null)
  const imeRef = useRef<HTMLTextAreaElement>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const replaceRef = useRef<HTMLInputElement>(null)
  const crumbsRef = useRef<HTMLElement>(null)
  const goal = useRef(0)
  const previewJumpSeq = useRef(0)
  const previewEndSeq = useRef(0)
  const pinEnd = useRef(false)
  const composing = useRef(false)
  const [imeOpen, setImeOpen] = useState(false)
  const undoStack = useRef<Snap[]>([])
  const redoStack = useRef<Snap[]>([])
  const cursorPast = useRef<Sel[][]>([])
  const [saved] = useState(readPlace)
  const openedAtEnd = useRef(saved == null)
  const sourceReady = useRef(false)
  const sourceText = useMemo(() => body.replace(/\r\n?/g, '\n'), [body])
  const lines = useMemo(() => sourceText.split('\n'), [sourceText])
  const endLine = Math.max(0, lines.length - 1)
  const place = useRef<Place>(
    saved ?? { mode: 'source', line: endLine, source: endLine * LINE, sourceLeft: 0, preview: 0 },
  )
  const saveTimer = useRef(0)
  const [cursor, setCursor] = useState<Point>({ line: saved ? Math.min(saved.line, endLine) : endLine, column: 0 })
  const [anchor, setAnchor] = useState<Point | null>(null)
  const [carets, setCarets] = useState<Sel[]>([])
  const editRef = useRef({ body, cursor, anchor, carets })
  useEffect(() => {
    editRef.current = { body, cursor, anchor, carets }
  })
  const [wrap, setWrap] = useState(readWrap)
  const [unitPx, setUnitPx] = useState(7.5)
  const [replaceOn, setReplaceOn] = useState(false)
  const [replacement, setReplacement] = useState('')
  const [findAll, setFindAll] = useState(false)
  const [focused, setFocused] = useState(false)
  const [preview, setPreview] = useState(saved?.mode === 'preview')
  const [previewStart, setPreviewStart] = useState(() => saved?.preview ?? 0)
  const [previewJump, setPreviewJump] = useState<{ id: number; line: number } | null>(null)
  const [previewEnd, setPreviewEnd] = useState<{ id: number } | null>(null)
  const [sourceAtEnd, setSourceAtEnd] = useState(() => saved == null)
  const [previewAtEnd, setPreviewAtEnd] = useState(false)
  const [openLine, setOpenLine] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [regex, setRegex] = useState(false)
  const [sensitive, setSensitive] = useState(false)
  const [active, setActive] = useState(0)
  const [scrollTop, setScrollTop] = useState(() => {
    if (!saved) return endLine * LINE
    if (saved.source > endLine * LINE + 200) return endLine * LINE
    return saved.source
  })
  const [scrollLeft, setScrollLeft] = useState(() => saved?.sourceLeft ?? 0)
  const [viewHeight, setViewHeight] = useState(640)
  const [columns, setColumns] = useState(160)
  const shownColumns = wrap ? columns : 1_000_000
  const headings = markdownHeadings(sourceText)
  const path = headingPath(headings, cursor.line)
  const found = useMemo(() => collectMatches(sourceText, query, regex, sensitive), [sourceText, query, regex, sensitive])
  const offsets = useMemo(() => lineOffsets(sourceText), [sourceText])
  const codeStyle = useCodeStyle()
  const [colors, setColors] = useState<LineToken[][]>([])
  const gutter = Math.max(3, String(lines.length).length) * 10 + 20
  const layout = useMemo(() => layoutLines(lines, shownColumns), [lines, shownColumns])
  const findSpots = useMemo(
    () => sourceFindSpots(found.matches, active, query, found.invalid, lines, offsets, layout, shownColumns),
    [active, found.invalid, found.matches, layout, lines, offsets, query, shownColumns],
  )
  const caretPoints = useMemo(() => [...carets.map((sel) => sel.head), cursor], [carets, cursor])
  const docHits = useMemo(() => {
    if (!findAll || !query) return []
    const hits: { id: string; title: string; count: number }[] = []
    for (const doc of library) {
      const foundDoc = collectMatches(doc.body, query, regex, sensitive)
      if (!foundDoc.invalid && foundDoc.matches.length > 0) hits.push({ id: doc.id, title: doc.title || '未命名', count: foundDoc.matches.length })
    }
    return hits
  }, [findAll, library, query, regex, sensitive])
  const sheetWidth = useMemo(() => {
    if (wrap) return undefined
    let max = 0
    for (const line of lines) {
      let used = 0
      for (let index = 0; index < line.length; ) {
        const piece = unitWidth(line, index, used)
        used += piece.width
        index += piece.size
      }
      if (used > max) max = used
    }
    return gutter + CELL_PAD + max * unitPx + 48
  }, [gutter, lines, unitPx, wrap])
  const start = lines.length === 0 ? 0 : Math.max(0, lineAt(layout.tops, scrollTop) - OVERSCAN)
  const end = Math.min(lines.length, visibleEnd(layout.tops, start, scrollTop + viewHeight) + OVERSCAN)
  const selection = useMemo(() => selectionSpan(anchor, cursor), [anchor, cursor])
  const spans = useMemo(() => {
    const all: { start: Point; end: Point }[] = []
    for (const sel of carets) {
      const [start, end] = orderPoints(sel.anchor, sel.head)
      if (!samePoint(start, end)) all.push({ start, end })
    }
    if (selection) all.push(selection)
    return all
  }, [carets, selection])

  useEffect(() => {
    let alive = true
    const timer = window.setTimeout(() => {
      highlightLog(sourceText, shikiTheme(codeStyle))
        .then((next) => {
          if (alive) setColors(next)
        })
        .catch(() => undefined)
    }, 60)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [codeStyle, sourceText])

  useEffect(() => {
    place.current.line = cursor.line
    place.current.mode = preview ? 'preview' : 'source'
    rememberSoon()
  }, [cursor.line, preview])

  useEffect(() => {
    const frame = frameRef.current
    if (!frame || preview) return
    const measure = () => {
      setViewHeight(frame.clientHeight || 640)
      const next = wrapColumns(frame, gutter)
      setUnitPx((current) => (current === next.unit ? current : next.unit))
      setColumns((current) => (current === next.columns ? current : next.columns))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    measure()
    return () => observer.disconnect()
  }, [preview, gutter])

  useLayoutEffect(() => {
    if (preview) {
      sourceReady.current = false
      return
    }
    const frame = frameRef.current
    if (!frame) return
    const measured = wrapColumns(frame, gutter)
    if (measured.unit !== unitPx) setUnitPx(measured.unit)
    if (measured.columns !== columns) {
      setColumns(measured.columns)
      return
    }
    if (sourceReady.current) return
    const top = openedAtEnd.current ? Math.max(0, layout.total - frame.clientHeight) : place.current.source
    frame.scrollTop = top
    frame.scrollLeft = place.current.sourceLeft
    setScrollTop(frame.scrollTop)
    setScrollLeft(frame.scrollLeft)
    if (openedAtEnd.current) {
      place.current.source = frame.scrollTop
      openedAtEnd.current = false
    }
    sourceReady.current = true
    markSourceEdge(frame)
    imeRef.current?.focus({ preventScroll: true })
  }, [preview, columns, gutter, unitPx])

  useLayoutEffect(() => {
    if (preview) return
    const frame = frameRef.current
    if (!frame) return
    if (pinEnd.current) {
      pinEnd.current = false
      frame.scrollTop = sourceContentEnd(frame)
      setScrollTop(frame.scrollTop)
      place.current.source = frame.scrollTop
      place.current.mode = 'source'
      markSourceEdge(frame)
      rememberSoon()
      return
    }
    const y = (layout.tops[cursor.line] ?? 0) + rowIndex(lines[cursor.line] ?? '', cursor.column, shownColumns) * LINE
    const view = frame.clientHeight
    let next = frame.scrollTop
    if (y < next) next = Math.max(0, y - view / 3)
    else if (y + LINE > next + view) next = Math.max(0, y - view / 3)
    if (next !== frame.scrollTop) {
      frame.scrollTop = next
      setScrollTop(frame.scrollTop)
    }
  }, [cursor, preview, body, shownColumns])

  useLayoutEffect(() => {
    if (preview) return
    const frame = frameRef.current
    if (!frame) return
    const sheet = frame.querySelector('.log-sheet')
    const nodes = frame.querySelectorAll<HTMLElement>('[data-caret]')
    caretPoints.forEach((point, index) => {
      const node = nodes[index]
      if (!node) return
      const text = lines[point.line] ?? ''
      const fallbackY = (layout.tops[point.line] ?? 0) + rowIndex(text, point.column, shownColumns) * LINE
      const cell = frame.querySelector(`[data-line="${point.line}"] .log-cell`)
      const box = cell instanceof HTMLElement && sheet instanceof HTMLElement ? caretBox(cell, point.column, sheet) : null
      const x = box?.x ?? gutter + CELL_PAD + visualColumn(text, point.column, shownColumns) * unitPx
      const y = box?.y ?? fallbackY
      node.style.transform = `translate(${x}px, ${y}px)`
      if (index === caretPoints.length - 1 && imeRef.current && !composing.current) imeRef.current.style.transform = `translate(${x}px, ${y}px)`
    })
  }, [caretPoints, preview, body, gutter, focused, start, shownColumns, unitPx, layout])

  useEffect(() => {
    if (openLine == null) return
    function onPointer(event: MouseEvent) {
      const target = event.target
      if (target instanceof Node && crumbsRef.current?.contains(target)) return
      setOpenLine(null)
    }
    document.addEventListener('mousedown', onPointer)
    return () => document.removeEventListener('mousedown', onPointer)
  }, [openLine])

  useEffect(() => {
    function findFlags() {
      const root = document.querySelector('.log-find, .log-global')
      const pressed = (title: string) => root?.querySelector(`button[title="${title}"]`)?.getAttribute('aria-pressed') === 'true'
      return {
        preview: Boolean(document.querySelector('.log-preview')),
        regex: pressed('使用正则表达式'),
        sensitive: pressed('区分大小写'),
        text: editRef.current.body.replace(/\r\n?/g, '\n'),
      }
    }
    function selectedFindText(): string {
      if (document.querySelector('.log-preview')) {
        const sel = window.getSelection()
        if (!sel || sel.isCollapsed) return ''
        const node = sel.anchorNode
        const page = document.querySelector('.log-page')
        if (!(node instanceof Node) || !page?.contains(node)) return ''
        return sel.toString()
      }
      const current = editRef.current
      const host = current.body.replace(/\r\n?/g, '\n').split('\n')
      const primary = selectedText(host, current.anchor, current.cursor)
      if (primary) return primary
      for (let index = current.carets.length - 1; index >= 0; index -= 1) {
        const text = selectedText(host, current.carets[index].anchor, current.carets[index].head)
        if (text) return text
      }
      return ''
    }
    function seedFindFromSelection() {
      const seed = selectedFindText()
      if (!seed) return
      const { text, regex: useRegex, sensitive: useSensitive, preview: inPreview } = findFlags()
      const next = collectMatches(text, seed, useRegex, useSensitive)
      setQuery(seed)
      let index = 0
      if (!inPreview && next.matches.length > 0) {
        const current = editRef.current
        const host = text.split('\n')
        const [start, end] = orderPoints(current.anchor ?? current.cursor, current.cursor)
        const startOff = offsetOf(host, start)
        const endOff = offsetOf(host, end)
        const exact = next.matches.findIndex((match) => match.start === startOff && match.end === endOff)
        if (exact >= 0) index = exact
      }
      setActive(index)
    }
    function onKey(event: KeyboardEvent) {
      const command = event.ctrlKey || event.metaKey
      if (!command || event.altKey) return
      const key = event.key.toLowerCase()
      if (key !== 'f' && key !== 'h') return
      const target = event.target
      const inFind = target instanceof HTMLElement && Boolean(target.closest('.log-find, .log-global'))
      const focusFind = () => {
        window.requestAnimationFrame(() => {
          findRef.current?.focus()
          findRef.current?.select()
        })
      }
      if (key === 'f' && !event.shiftKey) {
        event.preventDefault()
        seedFindFromSelection()
        setFindAll(false)
        setReplaceOn(false)
        focusFind()
        return
      }
      if (target instanceof HTMLElement && target.closest('input, textarea') && !inFind && !target.classList.contains('log-ime')) return
      event.preventDefault()
      seedFindFromSelection()
      if (key === 'h') {
        setReplaceOn(true)
        setFindAll(event.shiftKey)
        window.requestAnimationFrame(() => {
          const node = replaceRef.current ?? findRef.current
          node?.focus()
          node?.select()
        })
        return
      }
      setFindAll(true)
      setReplaceOn(false)
      focusFind()
    }
    function onLeave() {
      window.clearTimeout(saveTimer.current)
      writePlace(place.current)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pagehide', onLeave)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pagehide', onLeave)
      onLeave()
    }
  }, [])

  function rememberSoon() {
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => writePlace(place.current), 200)
  }

  function reveal(line: number, column = 0) {
    const frame = frameRef.current
    if (!frame) return
    const top = (layout.tops[line] ?? line * LINE) + rowIndex(lines[line] ?? '', column, shownColumns) * LINE
    const view = frame.clientHeight || viewHeight
    let next = frame.scrollTop
    if (top < next || top + LINE > next + view) next = Math.max(0, top - view / 3)
    frame.scrollTop = next
    setScrollTop(frame.scrollTop)
  }

  function currentSels(): Sel[] {
    return [...carets, { anchor: anchor ?? cursor, head: cursor, goal: goal.current }]
  }

  function commitSels(next: string, sels: Sel[]) {
    const current = editRef.current
    const host = next.split('\n')
    const clamped = (sels.length ? sels : [{ anchor: { line: 0, column: 0 }, head: { line: 0, column: 0 } }]).map((sel) => ({
      anchor: clampPoint(sel.anchor, host),
      head: clampPoint(sel.head, host),
    }))
    const primary = clamped[clamped.length - 1]
    const nextAnchor = samePoint(primary.anchor, primary.head) ? null : primary.anchor
    const nextCarets = clamped.slice(0, -1)
    if (next !== current.body) {
      undoStack.current.push({ body: current.body, cursor: current.cursor, anchor: current.anchor, carets: current.carets })
      if (undoStack.current.length > 200) undoStack.current.shift()
      redoStack.current = []
      cursorPast.current = []
      onChange(next)
    }
    editRef.current = { body: next, cursor: primary.head, anchor: nextAnchor, carets: nextCarets }
    setCarets(nextCarets)
    setAnchor(nextAnchor)
    setCursor(primary.head)
    goal.current = visualColumn(host[primary.head.line] ?? '', primary.head.column, shownColumns)
  }

  function liveSels(): Sel[] {
    const current = editRef.current
    return [...current.carets, { anchor: current.anchor ?? current.cursor, head: current.cursor, goal: goal.current }]
  }

  function insertWith(text: string, sels: Sel[]) {
    const host = editRef.current.body.replace(/\r\n?/g, '\n').split('\n')
    const edited = insertAtSels(host, sels, text)
    commitSels(edited.lines.join('\n'), edited.sels)
  }

  function takeClipboard(data: DataTransfer, sels: Sel[]) {
    const captured = captureClipboard(data)
    const bodyAt = editRef.current.body
    void pastedText(captured).then((text) => {
      if (!text) return
      insertWith(text, editRef.current.body === bodyAt ? sels : liveSels())
      imeRef.current?.focus({ preventScroll: true })
    })
  }

  function commit(next: string, caret: Point) {
    commitSels(next, [{ anchor: caret, head: caret }])
  }

  function undo() {
    const snap = undoStack.current.pop()
    if (!snap) return
    const current = editRef.current
    redoStack.current.push({ body: current.body, cursor: current.cursor, anchor: current.anchor, carets: current.carets })
    editRef.current = { body: snap.body, cursor: snap.cursor, anchor: snap.anchor ?? null, carets: snap.carets ?? [] }
    setCarets(snap.carets ?? [])
    setAnchor(snap.anchor ?? null)
    setCursor(snap.cursor)
    const restored = snap.body.split('\n')
    goal.current = visualColumn(restored[snap.cursor.line] ?? '', snap.cursor.column, shownColumns)
    onChange(snap.body)
  }

  function redo() {
    const snap = redoStack.current.pop()
    if (!snap) return
    const current = editRef.current
    undoStack.current.push({ body: current.body, cursor: current.cursor, anchor: current.anchor, carets: current.carets })
    editRef.current = { body: snap.body, cursor: snap.cursor, anchor: snap.anchor ?? null, carets: snap.carets ?? [] }
    setCarets(snap.carets ?? [])
    setAnchor(snap.anchor ?? null)
    setCursor(snap.cursor)
    const restored = snap.body.split('\n')
    goal.current = visualColumn(restored[snap.cursor.line] ?? '', snap.cursor.column, shownColumns)
    onChange(snap.body)
  }

  function selectedRange(): [Point, Point] | null {
    if (!anchor || samePoint(anchor, cursor)) return null
    return orderPoints(anchor, cursor)
  }

  function insertText(text: string) {
    const edited = insertAtSels(lines, currentSels(), text)
    commitSels(edited.lines.join('\n'), edited.sels)
  }

  function erase(backward: boolean) {
    const edited = deleteAtSels(lines, currentSels(), backward)
    if (!edited) return
    commitSels(edited.lines.join('\n'), edited.sels)
  }

  function moveTo(point: Point, shift: boolean, keepGoal = false) {
    const next = clampPoint(point, lines)
    setCarets([])
    if (shift) setAnchor((current) => current ?? cursor)
    else setAnchor(null)
    setCursor(next)
    if (!keepGoal) goal.current = visualColumn(lines[next.line] ?? '', next.column, shownColumns)
    reveal(next.line, next.column)
  }

  function moveVertical(delta: number, shift: boolean) {
    if (lines.length === 0 || delta === 0) return
    const step = delta < 0 ? -1 : 1
    let left = Math.abs(delta)
    let line = cursor.line
    let row = rowIndex(lines[line] ?? '', cursor.column, shownColumns)
    while (left > 0) {
      const count = rowStarts(lines[line] ?? '', shownColumns).length
      if (step > 0 && row + 1 < count) {
        row += 1
        left -= 1
        continue
      }
      if (step < 0 && row > 0) {
        row -= 1
        left -= 1
        continue
      }
      const nextLine = line + step
      if (nextLine < 0 || nextLine >= lines.length) break
      line = nextLine
      row = step > 0 ? 0 : rowStarts(lines[line] ?? '', shownColumns).length - 1
      left -= 1
    }
    moveTo({ line, column: columnOnRow(lines[line] ?? '', row, goal.current, shownColumns) }, shift, true)
  }

  function pointFromEvent(event: { clientX: number; clientY: number }): Point {
    const frame = frameRef.current
    if (!frame || lines.length === 0) return cursor
    const rect = frame.getBoundingClientRect()
    const y = event.clientY - rect.top + frame.scrollTop
    const line = lineAt(layout.tops, y)
    const cell = frame.querySelector(`[data-line="${line}"] .log-cell`)
    if (!(cell instanceof HTMLElement)) {
      const row = Math.max(0, Math.floor((y - (layout.tops[line] ?? 0)) / LINE))
      return { line, column: columnOnRow(lines[line] ?? '', row, 10_000, shownColumns) }
    }
    return { line, column: columnAt(cell, event.clientX, event.clientY) }
  }

  function onFrameScroll() {
    const frame = frameRef.current
    if (!frame) return
    const nextTop = frame.scrollTop
    const nextLeft = frame.scrollLeft
    setScrollTop((prev) => (lineAt(layout.tops, prev) === lineAt(layout.tops, nextTop) && Math.abs(prev - nextTop) < LINE ? prev : nextTop))
    setScrollLeft((prev) => (prev === nextLeft ? prev : nextLeft))
    place.current.source = nextTop
    place.current.sourceLeft = nextLeft
    place.current.mode = 'source'
    markSourceEdge(frame)
    rememberSoon()
  }

  function sourceContentEnd(frame: HTMLElement) {
    return Math.max(0, layout.total - frame.clientHeight)
  }

  function markSourceEdge(frame: HTMLElement) {
    const atEnd = frame.scrollTop >= sourceContentEnd(frame) - 2
    setSourceAtEnd((current) => (current === atEnd ? current : atEnd))
  }

  function markPreviewEdge(node: HTMLElement) {
    const atEnd = node.scrollTop >= previewContentEnd(node) - 2
    setPreviewAtEnd((current) => (current === atEnd ? current : atEnd))
  }

  function jump(line: number) {
    setOpenLine(null)
    const next = Math.max(0, Math.min(lines.length - 1, line))
    setCarets([])
    setAnchor(null)
    setCursor({ line: next, column: 0 })
    goal.current = 0
    if (preview) queuePreviewJump(next)
    else {
      reveal(next)
      imeRef.current?.focus({ preventScroll: true })
    }
  }

  function addToday() {
    const heading = todayStamp()
    const base = sourceText.replace(/\s+$/, '')
    const next = base ? `${base}\n${heading}\n` : `${heading}\n`
    const line = next.split('\n').length - 2
    const current = editRef.current
    undoStack.current.push({ body: current.body, cursor: current.cursor, anchor: current.anchor, carets: current.carets })
    redoStack.current = []
    const caret = { line, column: heading.length }
    editRef.current = { body: next, cursor: caret, anchor: null, carets: [] }
    setCarets([])
    setAnchor(null)
    setCursor(caret)
    goal.current = visualColumn(heading, heading.length, shownColumns)
    onChange(next)
    requestAnimationFrame(() => reveal(line))
  }

  function queuePreviewJump(line: number) {
    previewJumpSeq.current += 1
    setPreviewEnd(null)
    setPreviewJump({ id: previewJumpSeq.current, line })
  }

  function jumpToEnd() {
    setOpenLine(null)
    const last = Math.max(0, lines.length - 1)
    const column = lines[last]?.length ?? 0
    setCarets([])
    setAnchor(null)
    setCursor({ line: last, column })
    goal.current = visualColumn(lines[last] ?? '', column, shownColumns)
    if (preview) {
      setPreviewJump(null)
      previewEndSeq.current += 1
      setPreviewEnd({ id: previewEndSeq.current })
      return
    }
    pinEnd.current = true
    imeRef.current?.focus({ preventScroll: true })
  }

  function showFound(match: Match) {
    if (preview) {
      queuePreviewJump(match.line)
      return
    }
    const origin = offsets[match.line] ?? 0
    const line = Math.min(match.line, lines.length - 1)
    const column = Math.max(0, match.end - origin)
    setCarets([])
    setAnchor({ line, column: Math.max(0, match.start - origin) })
    setCursor({ line, column })
    goal.current = visualColumn(lines[line] ?? '', column, shownColumns)
    reveal(line, column)
  }

  function armSearch(nextQuery: string, nextRegex: boolean, nextSensitive: boolean) {
    const next = collectMatches(sourceText, nextQuery, nextRegex, nextSensitive)
    setQuery(nextQuery)
    setRegex(nextRegex)
    setSensitive(nextSensitive)
    setActive(0)
    if (next.matches[0]) showFound(next.matches[0])
  }

  function stepMatch(delta: number) {
    if (found.matches.length === 0) return
    const next = (active + delta + found.matches.length) % found.matches.length
    setActive(next)
    showFound(found.matches[next])
  }

  function applySels(sels: Sel[]) {
    const list = dedupeSels(sels)
    const primary = list[list.length - 1] ?? { anchor: cursor, head: cursor }
    const head = clampPoint(primary.head, lines)
    const anchorPoint = clampPoint(primary.anchor, lines)
    setCarets(list.slice(0, -1).map((sel) => ({ anchor: clampPoint(sel.anchor, lines), head: clampPoint(sel.head, lines), goal: sel.goal })))
    setAnchor(samePoint(anchorPoint, head) ? null : anchorPoint)
    setCursor(head)
    goal.current = primary.goal ?? visualColumn(lines[head.line] ?? '', head.column, shownColumns)
    reveal(head.line, head.column)
  }

  function pushCursorUndo() {
    cursorPast.current.push(currentSels())
    if (cursorPast.current.length > 64) cursorPast.current.shift()
  }

  function editLines(result: { lines: string[]; sels: Sel[] } | null) {
    if (!result) return
    commitSels(result.lines.join('\n'), result.sels)
  }

  function stepVisual(point: Point, delta: number, goalUnits: number): Point {
    if (lines.length === 0 || delta === 0) return point
    const step = delta < 0 ? -1 : 1
    let left = Math.abs(delta)
    let line = point.line
    let row = rowIndex(lines[line] ?? '', point.column, shownColumns)
    while (left > 0) {
      const count = rowStarts(lines[line] ?? '', shownColumns).length
      if (step > 0 && row + 1 < count) {
        row += 1
        left -= 1
        continue
      }
      if (step < 0 && row > 0) {
        row -= 1
        left -= 1
        continue
      }
      const nextLine = line + step
      if (nextLine < 0 || nextLine >= lines.length) break
      line = nextLine
      row = step > 0 ? 0 : Math.max(0, rowStarts(lines[line] ?? '', shownColumns).length - 1)
      left -= 1
    }
    return { line, column: columnOnRow(lines[line] ?? '', row, goalUnits, shownColumns) }
  }

  function moveCaret(sel: Sel, dir: -1 | 1, shift: boolean, command: boolean): Sel {
    if (command) {
      const head = moveByWord(lines, sel.head, dir)
      return { anchor: shift ? sel.anchor : head, head, goal: visualColumn(lines[head.line] ?? '', head.column, shownColumns) }
    }
    const line = lines[sel.head.line] ?? ''
    let column = sel.head.column + dir
    let lineNo = sel.head.line
    if (column < 0 && lineNo > 0) {
      lineNo -= 1
      column = lines[lineNo]?.length ?? 0
    } else if (column > line.length && lineNo < lines.length - 1 && !command) {
      lineNo += 1
      column = 0
    }
    const head = clampPoint({ line: lineNo, column }, lines)
    return { anchor: shift ? sel.anchor : head, head, goal: visualColumn(lines[head.line] ?? '', head.column, shownColumns) }
  }

  function moveCaretVertical(sel: Sel, delta: number, shift: boolean): Sel {
    const goalUnits = sel.goal ?? visualColumn(lines[sel.head.line] ?? '', sel.head.column, shownColumns)
    const head = stepVisual(sel.head, delta, goalUnits)
    return { anchor: shift ? sel.anchor : head, head, goal: goalUnits }
  }

  function addCursorVertical(dir: -1 | 1) {
    const sels = currentSels()
    const edge = sels.reduce((best, sel) => {
      const cmp = sel.head.line - best.head.line || sel.head.column - best.head.column
      if (dir < 0) return cmp < 0 ? sel : best
      return cmp > 0 ? sel : best
    })
    const goalUnits = edge.goal ?? visualColumn(lines[edge.head.line] ?? '', edge.head.column, shownColumns)
    const next = stepVisual(edge.head, dir, goalUnits)
    if (samePoint(next, edge.head) || sels.some((sel) => samePoint(sel.head, next) && samePoint(sel.anchor, sel.head))) return
    pushCursorUndo()
    applySels([...sels, { anchor: next, head: next, goal: goalUnits }])
  }

  function selectMatches() {
    if (!query || found.invalid || found.matches.length === 0) return
    const sels = selectionsFromMatches(sourceText, found.matches)
    if (sels.length === 0) return
    pushCursorUndo()
    applySels(sels)
    imeRef.current?.focus({ preventScroll: true })
  }

  function replaceCurrent() {
    if (!query || found.invalid || found.matches.length === 0) return
    const match = found.matches[Math.min(active, found.matches.length - 1)]
    if (!match) return
    const edited = replaceOnce(sourceText, match.start, match.end, replacement, regex, query, sensitive)
    const upcoming = collectMatches(edited.text, query, regex, sensitive)
    const nextIndex = Math.min(active, Math.max(0, upcoming.matches.length - 1))
    const hit = upcoming.matches[nextIndex]
    setActive(hit ? nextIndex : 0)
    if (hit) {
      commitSels(edited.text, [{ anchor: pointAt(edited.text, hit.start), head: pointAt(edited.text, hit.end) }])
      return
    }
    const caret = pointAt(edited.text, edited.caret)
    commitSels(edited.text, [{ anchor: caret, head: caret }])
  }

  function replaceEvery() {
    if (!query || found.invalid) return
    const next = replaceAllMatches(sourceText, query, replacement, regex, sensitive)
    if (next !== sourceText) commitSels(next, [{ anchor: cursor, head: cursor }])
    if (!findAll) return
    for (const doc of library) {
      const replaced = replaceAllMatches(doc.body, query, replacement, regex, sensitive)
      if (replaced !== doc.body) onReplaceDoc?.(doc.id, replaced)
    }
  }

  function backToSearch() {
    setReplaceOn(false)
    window.requestAnimationFrame(() => {
      findRef.current?.focus()
      findRef.current?.select()
    })
  }

  function closeGlobal() {
    setFindAll(false)
    setReplaceOn(false)
    window.requestAnimationFrame(() => {
      findRef.current?.focus()
      findRef.current?.select()
    })
  }

  function handleEditShortcut(event: {
    key: string
    code: string
    shiftKey: boolean
    altKey: boolean
    ctrlKey: boolean
    metaKey: boolean
    preventDefault(): void
    stopPropagation(): void
    nativeEvent: { isComposing: boolean }
  }): boolean {
    if (composing.current || event.nativeEvent.isComposing) return false
    const shift = event.shiftKey
    const alt = event.altKey
    const command = event.ctrlKey || event.metaKey
    const lower = event.key.toLowerCase()
    if (command && !alt && !shift && lower === 'u') {
      event.preventDefault()
      const prev = cursorPast.current.pop()
      if (prev?.length) applySels(prev)
      return true
    }
    if (command && !alt && !shift && lower === 'd') {
      event.preventDefault()
      pushCursorUndo()
      const next = selectNext(sourceText, currentSels())
      if (!next) cursorPast.current.pop()
      else applySels(next)
      return true
    }
    if (command && shift && !alt && lower === 'l') {
      event.preventDefault()
      pushCursorUndo()
      const next = selectAllOccurrences(sourceText, currentSels())
      if (!next) cursorPast.current.pop()
      else applySels(next)
      return true
    }
    if (command && shift && !alt && lower === 'k') {
      event.preventDefault()
      editLines(deleteLines(lines, currentSels()))
      return true
    }
    if (lower === 'enter' && command && !alt) {
      event.preventDefault()
      editLines(insertBlank(lines, currentSels(), shift ? 'above' : 'below'))
      return true
    }
    const indent = event.key === ']' || event.code === 'BracketRight' ? 1 : event.key === '[' || event.code === 'BracketLeft' ? -1 : 0
    if (command && !alt && !shift && indent) {
      event.preventDefault()
      editLines(indentLines(lines, currentSels(), indent as -1 | 1))
      return true
    }
    if (command && !alt && !shift && (event.key === '/' || event.code === 'Slash')) {
      event.preventDefault()
      editLines(toggleComments(lines, currentSels()))
      return true
    }
    if (!command && alt && shift && lower === 'f') {
      event.preventDefault()
      const next = formatDocument(sourceText)
      if (next !== sourceText) commitSels(next, currentSels())
      return true
    }
    if (!command && !shift && alt && lower === 'z') {
      event.preventDefault()
      setWrap((current) => {
        const next = !current
        storeWrap(next)
        return next
      })
      return true
    }
    if (!command && alt && shift && lower === 'i') {
      event.preventDefault()
      pushCursorUndo()
      applySels(cursorsAtLineEnds(lines, currentSels()))
      return true
    }
    if (alt && command && !shift && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      addCursorVertical(event.key === 'ArrowUp' ? -1 : 1)
      return true
    }
    if (alt && !command && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      const dir = event.key === 'ArrowUp' ? -1 : 1
      if (shift) editLines(copyLines(lines, currentSels(), dir))
      else editLines(moveLines(lines, currentSels(), dir))
      return true
    }
    if (alt && lower === 'enter') {
      event.preventDefault()
      selectMatches()
      return true
    }
    if (event.key === 'Escape' && (carets.length > 0 || anchor)) {
      event.preventDefault()
      event.stopPropagation()
      setCarets([])
      setAnchor(null)
      return true
    }
    if (event.key === 'Tab') {
      const sels = currentSels()
      const multiline = sels.some((sel) => orderPoints(sel.anchor, sel.head)[0].line !== orderPoints(sel.anchor, sel.head)[1].line)
      if (multiline || carets.length > 0) {
        event.preventDefault()
        if (shift || multiline) editLines(indentLines(lines, sels, shift ? -1 : 1))
        else insertText('\t')
        return true
      }
    }
    if (carets.length > 0 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'Home' || event.key === 'End' || event.key === 'PageUp' || event.key === 'PageDown')) {
      event.preventDefault()
      const sels = currentSels()
      let next = sels
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = sels.map((sel) => moveCaret(sel, event.key === 'ArrowLeft' ? -1 : 1, shift, command))
      else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') next = sels.map((sel) => moveCaretVertical(sel, event.key === 'ArrowUp' ? -1 : 1, shift))
      else if (event.key === 'PageUp' || event.key === 'PageDown') {
        const page = Math.max(1, Math.floor(viewHeight / LINE) - 1)
        next = sels.map((sel) => moveCaretVertical(sel, event.key === 'PageUp' ? -page : page, shift))
      } else {
        next = sels.map((sel) => {
          const text = lines[sel.head.line] ?? ''
          const starts = rowStarts(text, shownColumns)
          const row = rowIndex(text, sel.head.column, shownColumns)
          const column = event.key === 'Home' ? (starts[row] ?? 0) : (starts[row + 1] ?? text.length)
          const head = { line: sel.head.line, column }
          return { anchor: shift ? sel.anchor : head, head, goal: visualColumn(text, column, shownColumns) }
        })
      }
      applySels(dedupeSels(next))
      return true
    }
    if (lower === 'enter' && carets.length > 0) {
      event.preventDefault()
      insertText('\n')
      return true
    }
    return false
  }

  const count = found.matches.length

  const globalHits = query ? docHits : []

  return (
    <div className="log-page">
      {findAll && (
        <div className="log-global" role="dialog" aria-label={replaceOn ? '全局替换' : '全局查找'}>
          <div className="log-global-head">
            <p>{replaceOn ? '全局替换' : '全局查找'}</p>
            <button type="button" onClick={closeGlobal}>
              关闭
            </button>
          </div>
          <form
            className={found.invalid ? 'log-global-form invalid' : 'log-global-form'}
            role="search"
            onSubmit={(event) => {
              event.preventDefault()
              stepMatch(1)
            }}
          >
            <div className="log-global-row">
              <input
                ref={findRef}
                aria-label="全局搜索"
                placeholder="在全部笔记里搜索"
                value={query}
                onChange={(event) => armSearch(event.target.value, regex, sensitive)}
                onKeyDown={(event) => {
                  if (event.altKey && event.key === 'Enter') {
                    event.preventDefault()
                    selectMatches()
                    return
                  }
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    stepMatch(event.shiftKey ? -1 : 1)
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    if (replaceOn) backToSearch()
                    else closeGlobal()
                  }
                }}
              />
              <button type="button" aria-pressed={sensitive} title="区分大小写" onClick={() => armSearch(query, regex, !sensitive)}>
                Aa
              </button>
              <button type="button" aria-pressed={regex} title="使用正则表达式" onClick={() => armSearch(query, !regex, sensitive)}>
                .*
              </button>
              <span className="log-find-count">{query ? (found.invalid ? '正则无效' : count === 0 && globalHits.length === 0 ? '无结果' : `${count + globalHits.reduce((sum, hit) => sum + hit.count, 0)} 处`) : ''}</span>
              <button type="button" aria-label="上一处" disabled={count === 0} onClick={() => stepMatch(-1)}>
                ↑
              </button>
              <button type="button" aria-label="下一处" disabled={count === 0} onClick={() => stepMatch(1)}>
                ↓
              </button>
              {replaceOn && (
                <button type="button" onClick={backToSearch}>
                  只搜索
                </button>
              )}
            </div>
            {replaceOn && (
              <div className="log-global-row">
                <input
                  ref={replaceRef}
                  aria-label="全局替换"
                  placeholder="替换为"
                  value={replacement}
                  onChange={(event) => setReplacement(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      if (event.altKey) replaceEvery()
                      else replaceCurrent()
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      backToSearch()
                    }
                  }}
                />
                <button type="button" disabled={!query || found.invalid || count === 0} onClick={replaceCurrent}>
                  替换
                </button>
                <button type="button" disabled={!query || found.invalid || (count === 0 && globalHits.length === 0)} onClick={replaceEvery}>
                  全部页面
                </button>
              </div>
            )}
          </form>
          {!query ? (
            <p className="log-global-note">在 Daily、感想、草稿和任务里查找。</p>
          ) : (
            <div className="log-global-hits">
              <button
                type="button"
                className="log-global-hit"
                onClick={() => {
                  const match = found.matches[active] ?? found.matches[0]
                  if (match) showFound(match)
                  imeRef.current?.focus({ preventScroll: true })
                }}
              >
                <span>Daily</span>
                <span>{found.invalid ? '正则无效' : `${count} 处`}</span>
              </button>
              {globalHits.map((hit) => (
                <button key={hit.id} type="button" className="log-global-hit" onClick={() => onOpenDoc?.(hit.id)}>
                  <span>{hit.title}</span>
                  <span>{hit.count} 处</span>
                </button>
              ))}
              {!found.invalid && count === 0 && globalHits.length === 0 && <p className="log-global-note">没有匹配</p>}
            </div>
          )}
        </div>
      )}
      <div className="log-top">
        <button type="button" className="log-today" onClick={addToday}>
          今天
        </button>
        <nav className="log-crumbs" aria-label="标题" ref={crumbsRef}>
          {path.map((heading, index) => (
            <span key={heading.line} className="log-crumb">
              {index > 0 && (
                <span className="log-crumb-sep" aria-hidden="true">
                  &gt;
                </span>
              )}
              <button
                type="button"
                aria-expanded={openLine === heading.line}
                title={heading.text}
                onClick={() => setOpenLine((current) => (current === heading.line ? null : heading.line))}
              >
                {heading.text}
              </button>
              {openLine === heading.line && (
                <ul className="log-crumb-menu" role="listbox" aria-label={`${heading.text} 的同级标题`}>
                  {siblings(headings, heading).map((item) => (
                    <li key={item.line}>
                      <button type="button" aria-current={item.line === heading.line} onClick={() => jump(item.line)}>
                        {item.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </span>
          ))}
        </nav>
        <div className="log-tools">
          {!findAll && (
          <form
            className={found.invalid ? 'log-find invalid' : 'log-find'}
            role="search"
            onSubmit={(event) => {
              event.preventDefault()
              stepMatch(1)
            }}
          >
            <input
              ref={findRef}
              aria-label="搜索"
              placeholder="搜索"
              value={query}
              onChange={(event) => armSearch(event.target.value, regex, sensitive)}
              onKeyDown={(event) => {
                if (event.altKey && event.key === 'Enter') {
                  event.preventDefault()
                  selectMatches()
                  return
                }
                if (event.key === 'Enter') {
                  event.preventDefault()
                  stepMatch(event.shiftKey ? -1 : 1)
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  if (replaceOn) {
                    backToSearch()
                    return
                  }
                  armSearch('', regex, sensitive)
                  event.currentTarget.blur()
                }
              }}
            />
            <button type="button" aria-pressed={sensitive} title="区分大小写" onClick={() => armSearch(query, regex, !sensitive)}>
              Aa
            </button>
            <button type="button" aria-pressed={regex} title="使用正则表达式" onClick={() => armSearch(query, !regex, sensitive)}>
              .*
            </button>
            <span className="log-find-count">{query ? (found.invalid ? '正则无效' : count === 0 ? '无结果' : `${active + 1}/${count}`) : ''}</span>
            <button type="button" aria-label="上一处" disabled={count === 0} onClick={() => stepMatch(-1)}>
              ↑
            </button>
            <button type="button" aria-label="下一处" disabled={count === 0} onClick={() => stepMatch(1)}>
              ↓
            </button>
            {replaceOn && (
              <div className="log-replace">
                <input
                  ref={replaceRef}
                  aria-label="替换"
                  placeholder="替换"
                  value={replacement}
                  onChange={(event) => setReplacement(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      if (event.altKey) replaceEvery()
                      else replaceCurrent()
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      backToSearch()
                    }
                  }}
                />
                <button type="button" disabled={!query || found.invalid || count === 0} onClick={replaceCurrent}>
                  替换
                </button>
                <button type="button" disabled={!query || found.invalid || count === 0} onClick={replaceEvery}>
                  全部
                </button>
                <button type="button" onClick={backToSearch}>
                  只搜索
                </button>
              </div>
            )}
          </form>
          )}
          <DailyDownload source={sourceText} />
          <button
            type="button"
            className="log-mode"
            aria-pressed={preview}
            aria-label={preview ? '源码' : '渲染'}
            title={preview ? '源码' : '渲染'}
            onClick={() => {
              if (!preview) {
                setPreviewStart(place.current.preview)
                const match = query ? found.matches[active] : undefined
                if (match) queuePreviewJump(match.line)
                else setPreviewJump(null)
              }
              setPreview((value) => !value)
            }}
          >
            <span className="log-dot" />
          </button>
        </div>
      </div>
      <div className="log-stage">
      {preview ? (
        <LogPreview
          source={sourceText}
          matches={found.matches}
          active={active}
          initialScroll={previewStart}
          jump={previewJump}
          endJump={previewEnd}
          onOpenDoc={onOpenDoc}
          onReleaseEnd={() => setPreviewEnd(null)}
          onScroll={(node) => {
            place.current.preview = node.scrollTop
            place.current.mode = 'preview'
            markPreviewEdge(node)
            rememberSoon()
          }}
        />
      ) : (
        <>
        <div
          className={wrap ? 'log-frame' : 'log-frame nowrap'}
          ref={frameRef}
          onScroll={onFrameScroll}
          onDragOver={(event) => {
            if (![...event.dataTransfer.types].includes('Files') && !event.dataTransfer.types.includes('text/uri-list')) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
          }}
          onDrop={(event) => {
            if (event.dataTransfer.files.length === 0 && !event.dataTransfer.types.includes('text/uri-list')) return
            event.preventDefault()
            const point = pointFromEvent(event)
            takeClipboard(event.dataTransfer, [{ anchor: point, head: point }])
          }}
          onMouseDown={(event) => {
            if (event.button !== 0) return
            const target = event.target
            if (target instanceof Element && target.closest('textarea')) return
            event.preventDefault()
            const point = pointFromEvent(event)
            if (event.altKey) {
              const sels = currentSels()
              const index = sels.findIndex((sel) => samePoint(sel.anchor, sel.head) && samePoint(sel.head, point))
              if (index >= 0 && sels.length > 1) {
                pushCursorUndo()
                applySels(sels.filter((_, item) => item !== index))
              } else if (index < 0) {
                pushCursorUndo()
                applySels([...sels, { anchor: point, head: point, goal: visualColumn(lines[point.line] ?? '', point.column, shownColumns) }])
              }
              imeRef.current?.focus({ preventScroll: true })
              return
            }
            if (event.detail === 2) {
              const cell = frameRef.current?.querySelector(`[data-line="${point.line}"] .log-cell`)
              const probe = cell instanceof HTMLElement ? charIndexAt(cell, event.clientX, event.clientY) : point.column
              const [from, to] = tokenBounds(lines[point.line] ?? '', probe)
              const start = { line: point.line, column: from }
              const end = { line: point.line, column: to }
              setCarets([])
              if (from === to) {
                if (!event.shiftKey) setAnchor(point)
                setCursor(point)
              } else if (event.shiftKey) {
                const origin = anchor ?? cursor
                const forward = point.line > origin.line || (point.line === origin.line && probe >= origin.column)
                setAnchor(origin)
                setCursor(forward ? end : start)
              } else {
                setAnchor(start)
                setCursor(end)
              }
              goal.current = visualColumn(lines[point.line] ?? '', to, shownColumns)
              imeRef.current?.focus({ preventScroll: true })
              return
            }
            setCarets([])
            if (event.shiftKey) setAnchor((current) => current ?? cursor)
            else setAnchor(point)
            setCursor(point)
            goal.current = visualColumn(lines[point.line] ?? '', point.column, shownColumns)
            imeRef.current?.focus({ preventScroll: true })
            const move = (ev: MouseEvent) => {
              const next = pointFromEvent(ev)
              setCursor(next)
              goal.current = visualColumn(lines[next.line] ?? '', next.column, shownColumns)
            }
            const up = () => {
              window.removeEventListener('mousemove', move)
              window.removeEventListener('mouseup', up)
            }
            window.addEventListener('mousemove', move)
            window.addEventListener('mouseup', up)
          }}
        >
          <div className="log-sheet" style={{ height: layout.total + Math.max(0, viewHeight - LINE), width: sheetWidth }}>
            {Array.from({ length: Math.max(0, end - start) }, (_, slot) => {
              const index = start + slot
              const text = lines[index] ?? ''
              const origin = offsets[index] ?? 0
              return (
                <div key={index} className={spans.some((span) => index > span.start.line && index < span.end.line) ? 'log-row chosen' : 'log-row'} data-line={index} style={{ top: layout.tops[index] ?? 0, height: (layout.rows[index] ?? 1) * LINE }}>
                  <span className={index === cursor.line || carets.some((sel) => sel.head.line === index) ? 'log-no current' : 'log-no'} style={{ width: gutter, transform: `translateX(${scrollLeft}px)` }}>
                    {index + 1}
                  </span>
                  <span className="log-cell">{paintLine(text, lineDecor(text, origin, found.matches, active, spans, index), colors.length === lines.length ? colors[index] : undefined)}</span>
                </div>
              )
            })}
            <div className="log-carets">
              {focused && !imeOpen && caretPoints.map((_, index) => <div key={index} data-caret={index} className="log-caret" />)}
            </div>
            <textarea
              ref={imeRef}
              className={imeOpen ? 'log-ime composing' : 'log-ime'}
              aria-label="日志正文"
              spellCheck={false}
              rows={1}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onCompositionStart={() => {
                composing.current = true
                setImeOpen(true)
              }}
              onCompositionEnd={(event) => {
                composing.current = false
                setImeOpen(false)
                const text = event.currentTarget.value
                event.currentTarget.value = ''
                if (text) insertText(text)
              }}
              onInput={(event) => {
                if (composing.current || event.nativeEvent.isComposing) return
                const text = event.currentTarget.value
                if (!text) return
                event.currentTarget.value = ''
                insertText(text)
              }}
              onPaste={(event) => {
                event.preventDefault()
                event.currentTarget.value = ''
                takeClipboard(event.clipboardData, liveSels())
              }}
              onCopy={(event) => {
                const text = currentSels().map((sel) => selectedText(lines, sel.anchor, sel.head)).filter(Boolean).join('\n')
                if (!text) return
                event.preventDefault()
                event.clipboardData.setData('text/plain', text)
              }}
              onCut={(event) => {
                const text = currentSels().map((sel) => selectedText(lines, sel.anchor, sel.head)).filter(Boolean).join('\n')
                if (!text) return
                event.preventDefault()
                event.clipboardData.setData('text/plain', text)
                const edited = insertAtSels(lines, currentSels(), '')
                commitSels(edited.lines.join('\n'), edited.sels)
              }}
              onKeyDown={(event) => {
                if (handleEditShortcut(event)) return
                const shift = event.shiftKey
                const command = event.ctrlKey || event.metaKey
                if (command && event.key.toLowerCase() === 'z' && !event.altKey) {
                  event.preventDefault()
                  if (shift) redo()
                  else undo()
                  return
                }
                if (command && event.key.toLowerCase() === 'y') {
                  event.preventDefault()
                  redo()
                  return
                }
                if (command && event.key.toLowerCase() === 'a' && !event.altKey && !event.shiftKey) {
                  event.preventDefault()
                  setCarets([])
                  setAnchor({ line: 0, column: 0 })
                  const last = lines.length - 1
                  setCursor({ line: last, column: lines[last]?.length ?? 0 })
                  return
                }
                if (event.key === 'Enter') {
                  if (composing.current || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  const plain = shift || selectedRange()
                  const edit = plain ? null : listEnterEdit(lines, cursor.line, cursor.column, cursor.column)
                  if (edit) commit(edit.text, edit.caret)
                  else insertText('\n')
                  return
                }
                if (event.key === 'Tab') {
                  event.preventDefault()
                  const edit = selectedRange() || composing.current ? null : listTabEdit(lines, cursor.line, cursor.column, shift)
                  if (edit) commit(edit.text, edit.caret)
                  else if (!shift) insertText('\t')
                  return
                }
                if (event.key === 'Backspace') {
                  if (composing.current || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  const edit = selectedRange() || carets.length > 0 ? null : listBackspaceEdit(lines, cursor.line, cursor.column)
                  if (edit) commit(edit.text, edit.caret)
                  else erase(true)
                  return
                }
                if (event.key === 'Delete') {
                  event.preventDefault()
                  erase(false)
                  return
                }
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                  event.preventDefault()
                  const dir = event.key === 'ArrowLeft' ? -1 : 1
                  if (command) {
                    moveTo(moveByWord(lines, cursor, dir), shift)
                    return
                  }
                  const line = lines[cursor.line] ?? ''
                  let column = cursor.column + dir
                  let lineNo = cursor.line
                  if (column < 0 && lineNo > 0) {
                    lineNo -= 1
                    column = lines[lineNo]?.length ?? 0
                  } else if (column > line.length && lineNo < lines.length - 1 && !command) {
                    lineNo += 1
                    column = 0
                  }
                  moveTo({ line: lineNo, column }, shift)
                  return
                }
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault()
                  moveVertical(event.key === 'ArrowUp' ? -1 : 1, shift)
                  return
                }
                if (event.key === 'Home' || event.key === 'End') {
                  event.preventDefault()
                  const text = lines[cursor.line] ?? ''
                  const starts = rowStarts(text, shownColumns)
                  const row = rowIndex(text, cursor.column, shownColumns)
                  const column = event.key === 'Home' ? (starts[row] ?? 0) : (starts[row + 1] ?? text.length)
                  moveTo({ line: cursor.line, column }, shift)
                  return
                }
                if (event.key === 'PageUp' || event.key === 'PageDown') {
                  event.preventDefault()
                  const page = Math.max(1, Math.floor(viewHeight / LINE) - 1)
                  moveVertical(event.key === 'PageUp' ? -page : page, shift)
                }
              }}
            />
          </div>
        </div>
        <FindRuler hostRef={frameRef} spots={findSpots} />
        </>
      )}
      </div>
      {(preview ? previewAtEnd : sourceAtEnd) ? null : (
        <button type="button" className="log-end" aria-label="跳到页底" title="到底" onClick={jumpToEnd}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3V9.6" />
            <path d="M7 7.8 12 17.2 17 7.8" />
            <path d="M4 18.4h16" />
          </svg>
        </button>
      )}
    </div>
  )
}

const placeKey = 'myplans.daily.place'

type Place = { mode: 'source' | 'preview'; line: number; source: number; sourceLeft: number; preview: number }

function readWrap(): boolean {
  try {
    return localStorage.getItem('myplans.daily.wrap') !== '0'
  } catch {
    return true
  }
}

function storeWrap(on: boolean) {
  try {
    localStorage.setItem('myplans.daily.wrap', on ? '1' : '0')
  } catch {
    return
  }
}

function readPlace(): Place | null {
  try {
    const raw = localStorage.getItem(placeKey)
    if (!raw) return null
    const data = JSON.parse(raw) as Partial<Place>
    const { mode, line, source, sourceLeft, preview } = data
    if ((mode !== 'source' && mode !== 'preview') || line == null || source == null || preview == null) return null
    if (!Number.isFinite(line) || !Number.isFinite(source) || !Number.isFinite(preview)) return null
    return {
      mode,
      line: Math.max(0, line),
      source: Math.max(0, source),
      sourceLeft: sourceLeft != null && Number.isFinite(sourceLeft) ? Math.max(0, sourceLeft) : 0,
      preview: Math.max(0, preview),
    }
  } catch {
    return null
  }
}

function writePlace(place: Place) {
  try {
    localStorage.setItem(placeKey, JSON.stringify(place))
  } catch {
    return
  }
}

function selectionSpan(anchor: Point | null, cursor: Point): { start: Point; end: Point } | null {
  if (!anchor || samePoint(anchor, cursor)) return null
  const [start, end] = orderPoints(anchor, cursor)
  return { start, end }
}

type CaretEdit = { text: string; caret: Point }

function joined(lines: string[], caret: Point): CaretEdit {
  return { text: lines.join('\n'), caret }
}

function inCodeFence(lines: string[], lineNo: number): boolean {
  let open = false
  for (let index = 0; index < lineNo; index += 1) {
    if (/^\s{0,3}(```|~~~)/.test(lines[index] ?? '')) open = !open
  }
  return open
}

function leadingLength(text: string): number {
  return /^[ \t]*/.exec(text)?.[0].length ?? 0
}

function listIndentUnit(lines: string[], lineNo: number): number {
  const current = leadingLength(lines[lineNo] ?? '')
  for (let index = lineNo - 1; index >= 0; index -= 1) {
    const match = /^(\s*)(([-+*]|[0-9]+[.)]) +)/.exec(lines[index] ?? '')
    if (match && match[1].length <= current) return Math.max(1, match[2].length)
  }
  return 2
}

function lookUpwardForMarker(lines: string[], line: number, currentIndentation: number): number {
  for (let prev = line - 1; prev >= 0; prev -= 1) {
    const prevLine = (lines[prev] ?? '').replace(/\t/g, '    ')
    const ordered = /^(\s*)(([0-9]+)[.)] +)/.exec(prevLine)
    if (ordered) {
      const prevLeading = ordered[1].length
      const prevMarker = ordered[3]
      if (currentIndentation < prevLeading) continue
      if (currentIndentation <= prevLeading + prevMarker.length) return Number(prevMarker) + 1
      return 1
    }
    const bullet = /^(\s*)([-+*] +)/.exec(prevLine)
    if (bullet) {
      if (currentIndentation >= bullet[1].length) break
      continue
    }
    const text = /^(\s*)\S/.exec(prevLine)
    if (text && text[1].length < 3) break
  }
  return 1
}

function renumberOrdered(lines: string[], start: number): string[] {
  const next = lines.slice()
  let line = start
  while (line >= 0 && line < next.length) {
    const current = next[line] ?? ''
    const match = /^(\s*)([0-9]+)([.)])( +)/.exec(current)
    if (!match) break
    const leading = match[1]
    const marker = match[2]
    const delimiter = match[3]
    const trailing = match[4]
    const fixed = lookUpwardForMarker(next, line, leading.replace(/\t/g, '    ').length)
    if (marker !== String(fixed)) {
      const width = marker.length + delimiter.length + trailing.length
      const rebuilt = `${fixed}${delimiter}${' '.repeat(Math.max(1, width - (String(fixed).length + delimiter.length)))}`
      next[line] = leading + rebuilt + current.slice(leading.length + width)
    }
    let found = -1
    for (let index = line + 1; index < next.length; index += 1) {
      const text = next[index] ?? ''
      if (text.startsWith('#')) break
      if (/^\s*[0-9]+[.)] +/.test(text)) {
        found = index
        break
      }
      const previous = next[index - 1] ?? ''
      if (previous.trim() === '' && !text.startsWith('   ') && !text.startsWith('\t')) break
    }
    if (found < 0) break
    line = found
  }
  return next
}

function renumberAfter(lines: string[], lineNo: number): string[] {
  if (/^\s*[0-9]+[.)] +/.test(lines[lineNo] ?? '')) return renumberOrdered(lines, lineNo)
  for (let index = lineNo + 1; index < lines.length; index += 1) {
    const text = lines[index] ?? ''
    if (text.trim() === '') continue
    if (text.startsWith('#')) return lines
    if (/^\s*[0-9]+[.)] +/.test(text)) return renumberOrdered(lines, index)
    return lines
  }
  return lines
}

function withOrderedFix(before: string, lines: string[], lineNo: number, caret: Point): CaretEdit {
  if (!/^\s*[0-9]+[.)] +/.test(before)) return joined(lines, caret)
  return joined(renumberAfter(lines, lineNo), caret)
}

function insertAt(lines: string[], lineNo: number, column: number, text: string): CaretEdit {
  const line = lines[lineNo] ?? ''
  const parts = `${line.slice(0, column)}${text}${line.slice(column)}`.split('\n')
  const next = lines.slice(0, lineNo).concat(parts, lines.slice(lineNo + 1))
  const inserted = text.split('\n')
  return joined(next, { line: lineNo + inserted.length - 1, column: inserted[inserted.length - 1].length })
}

function listEnterEdit(lines: string[], lineNo: number, column: number, breakAt: number): CaretEdit | null {
  if (inCodeFence(lines, lineNo)) return null
  const line = lines[lineNo] ?? ''
  const before = line.slice(0, column)
  const after = line.slice(column)
  const compact = line.replace(/\s/g, '')
  if (compact.length > 2 && (compact.replace(/-/g, '') === '' || compact.replace(/\*/g, '') === '')) return null
  if (/^([-+*]|[0-9]+[.)])( +\[[ x]\])?$/.test(before.trim()) && after.trim() === '') {
    if (/^\s+([-+*]|[0-9]+[.)]) +(\[[ x]\] )?$/.test(before)) {
      const removed = Math.min(listIndentUnit(lines, lineNo), leadingLength(line))
      const next = lines.slice()
      next[lineNo] = line.slice(removed)
      return withOrderedFix(before, next, lineNo, { line: lineNo, column: Math.max(0, column - removed) })
    }
    if (/^([-+*]|[0-9]+[.)]) $/.test(before)) {
      const next = lines.slice()
      next[lineNo] = after
      return withOrderedFix(before, next, lineNo, { line: lineNo, column: 0 })
    }
    if (/^([-+*]|[0-9]+[.)]) +(\[[ x]\] )$/.test(before)) {
      const next = lines.slice()
      next[lineNo] = before.slice(0, -4) + after
      return withOrderedFix(before, next, lineNo, { line: lineNo, column: before.length - 4 })
    }
    return null
  }
  if (/^> /.test(before)) {
    const emptyArrow = line.replace(/[ \t]+$/, '') === '>'
    if (emptyArrow && lineNo === 0) {
      const next = lines.slice()
      next[0] = line.slice(column)
      return joined(next, { line: 0, column: 0 })
    }
    if (emptyArrow && (lines[lineNo - 1] ?? '').replace(/[ \t]+$/, '') === '>') {
      const next = lines.slice()
      next.splice(lineNo - 1, 2, '', line.slice(column))
      return joined(next, { line: lineNo, column: 0 })
    }
    if (emptyArrow) {
      const start = line.trim().length
      const next = lines.slice()
      next[lineNo] = line.slice(0, start)
      return insertAt(next, lineNo, start, '\n> ')
    }
    return insertAt(lines, lineNo, breakAt, '\n> ')
  }
  const unordered = /^((\s*[-+*] +)(\[[ x]\] +)?)/.exec(before)
  if (unordered) {
    const matched = unordered[0]
    const prefix = unordered[1]
    const bullet = unordered[2]
    if (unordered[3] && matched === before && breakAt === column) {
      const inner = bullet.length + 1
      const next = lines.slice()
      next[lineNo] = `${line.slice(0, inner)} ${line.slice(inner + 1)}`
      return insertAt(next, lineNo, column, `\n${prefix}`)
    }
    return insertAt(lines, lineNo, breakAt, `\n${prefix.replace('[x]', '[ ]')}`)
  }
  const ordered = /^(\s*)([0-9]+)([.)])( +)((\[[ x]\] +)?)/.exec(before)
  if (ordered) {
    const leading = ordered[1]
    const previous = ordered[2]
    const delimiter = ordered[3]
    const trailing = ordered[4]
    const checkbox = (ordered[5] ?? '').replace('[x]', '[ ]')
    const align = (previous + delimiter + trailing).length
    const marker = String(Number(previous) + 1)
    const prefix = `${leading}${marker}${delimiter}${' '.repeat(Math.max(1, align - (marker + delimiter).length))}${checkbox}`
    const edit = insertAt(lines, lineNo, breakAt, `\n${prefix}`)
    return joined(renumberOrdered(edit.text.split('\n'), edit.caret.line), edit.caret)
  }
  return null
}

function listBackspaceEdit(lines: string[], lineNo: number, column: number): CaretEdit | null {
  if (inCodeFence(lines, lineNo)) return null
  const line = lines[lineNo] ?? ''
  const before = line.slice(0, column)
  if (/^\s+([-+*]|[0-9]+[.)]) $/.test(before)) {
    const removed = Math.min(listIndentUnit(lines, lineNo), leadingLength(line))
    if (removed <= 0) return null
    const next = lines.slice()
    next[lineNo] = line.slice(removed)
    return withOrderedFix(before, next, lineNo, { line: lineNo, column: Math.max(0, column - removed) })
  }
  if (/^([-+*]|[0-9]+[.)]) $/.test(before)) {
    const next = lines.slice()
    next[lineNo] = ' '.repeat(before.length) + line.slice(column)
    return withOrderedFix(before, next, lineNo, { line: lineNo, column })
  }
  if (/^\s*([-+*]|[0-9]+[.)]) +(\[[ x]\] )$/.test(before)) {
    const next = lines.slice()
    next[lineNo] = before.slice(0, -4) + line.slice(column)
    return withOrderedFix(before, next, lineNo, { line: lineNo, column: before.length - 4 })
  }
  return null
}

function listTabEdit(lines: string[], lineNo: number, column: number, shift: boolean): CaretEdit | null {
  if (inCodeFence(lines, lineNo)) return null
  const line = lines[lineNo] ?? ''
  const marker = /^\s*([-+*]|[0-9]+[.)]) +(\[[ x]\] +)?/.exec(line)
  if (!marker || (!shift && column > marker[0].length)) return null
  const unit = listIndentUnit(lines, lineNo)
  const next = lines.slice()
  if (shift) {
    const removed = Math.min(unit, leadingLength(line))
    if (removed <= 0) return null
    next[lineNo] = line.slice(removed)
    const caret = { line: lineNo, column: Math.max(0, column - removed) }
    return /^\s*[0-9]+[.)] +/.test(line) ? joined(renumberOrdered(next, lineNo), caret) : joined(next, caret)
  }
  next[lineNo] = `${' '.repeat(unit)}${line}`
  const caret = { line: lineNo, column: column + unit }
  return /^\s*[0-9]+[.)] +/.test(line) ? joined(renumberOrdered(next, lineNo), caret) : joined(next, caret)
}

function selectedText(lines: string[], anchor: Point | null, cursor: Point): string {
  const span = selectionSpan(anchor, cursor)
  if (!span) return ''
  const [start, end] = [span.start, span.end]
  if (start.line === end.line) return (lines[start.line] ?? '').slice(start.column, end.column)
  const chunks = [(lines[start.line] ?? '').slice(start.column)]
  for (let line = start.line + 1; line < end.line; line += 1) chunks.push(lines[line] ?? '')
  chunks.push((lines[end.line] ?? '').slice(0, end.column))
  return chunks.join('\n')
}

const CELL_PAD = 20

function isWide(code: number): boolean {
  return (
    code >= 0x1100 &&
    (code <= 0x115f ||
      (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe19) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1f9ff))
  )
}

function unitWidth(text: string, index: number, used: number): { width: number; size: number } {
  if (text[index] === '\t') return { width: 2 - (used % 2), size: 1 }
  const code = text.codePointAt(index) ?? 0
  return { width: isWide(code) ? 2 : 1, size: code > 0xffff ? 2 : 1 }
}

function rowStarts(text: string, columns: number): number[] {
  const starts = [0]
  if (columns < 1 || text.length === 0) return starts
  let index = 0
  while (index < text.length) {
    let used = 0
    let lastBreak = -1
    let i = index
    while (i < text.length) {
      const piece = unitWidth(text, i, used)
      if (used > 0 && used + piece.width > columns) break
      used += piece.width
      i += piece.size
      const prev = text[i - piece.size]
      if (prev === ' ' || prev === '\t') lastBreak = i
      if (used >= columns) break
    }
    if (i >= text.length) break
    let next = lastBreak > index ? lastBreak : i
    if (next <= index) next = index + unitWidth(text, index, 0).size
    starts.push(next)
    index = next
  }
  return starts
}

function rowIndex(text: string, column: number, columns: number): number {
  const starts = rowStarts(text, columns)
  let row = 0
  while (row + 1 < starts.length && starts[row + 1] <= column) row += 1
  return row
}

function visualColumn(text: string, column: number, columns: number): number {
  const starts = rowStarts(text, columns)
  let row = 0
  while (row + 1 < starts.length && starts[row + 1] <= column) row += 1
  let used = 0
  const end = Math.min(column, text.length)
  for (let i = starts[row] ?? 0; i < end; ) {
    const piece = unitWidth(text, i, used)
    if (i + piece.size > end) break
    if (used > 0 && used + piece.width > columns) break
    used += piece.width
    i += piece.size
  }
  return used
}

function columnOnRow(text: string, row: number, goalUnits: number, columns: number): number {
  const starts = rowStarts(text, columns)
  const safe = Math.max(0, Math.min(row, starts.length - 1))
  const start = starts[safe] ?? 0
  const end = starts[safe + 1] ?? text.length
  let used = 0
  let i = start
  while (i < end) {
    const piece = unitWidth(text, i, used)
    if (used > 0 && used + piece.width > columns) break
    if (goalUnits < used + piece.width / 2) return i
    used += piece.width
    i += piece.size
  }
  return end
}

function layoutLines(lines: string[], columns: number): { tops: number[]; rows: number[]; total: number } {
  const tops: number[] = []
  const rows: number[] = []
  let y = 0
  for (const line of lines) {
    tops.push(y)
    const count = rowStarts(line, columns).length
    rows.push(count)
    y += count * LINE
  }
  return { tops, rows, total: y }
}

function lineAt(tops: number[], y: number): number {
  if (tops.length === 0) return 0
  let lo = 0
  let hi = tops.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (tops[mid] <= y) lo = mid + 1
    else hi = mid
  }
  return Math.max(0, Math.min(tops.length - 1, lo - 1))
}

function visibleEnd(tops: number[], from: number, limit: number): number {
  let index = Math.max(0, from)
  while (index < tops.length && tops[index] < limit) index += 1
  return index
}

function wrapColumns(frame: HTMLElement, gutter: number): { columns: number; unit: number } {
  const style = getComputedStyle(frame)
  const pad = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
  const probe = document.createElement('span')
  probe.textContent = '0000000000'
  probe.style.cssText = 'position:absolute;left:-9999px;visibility:hidden;white-space:pre;font:inherit'
  frame.appendChild(probe)
  const unit = probe.getBoundingClientRect().width / 10 || 7.5
  probe.remove()
  const inner = frame.clientWidth - pad - gutter - CELL_PAD
  if (unit <= 0 || inner <= 0) return { columns: 1, unit }
  return { columns: Math.max(1, Math.floor(inner / unit)), unit }
}

function charIndexAt(cell: HTMLElement, clientX: number, clientY: number): number {
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  let offset = 0
  let best = 0
  let bestScore = Infinity
  let node = walker.nextNode() as Text | null
  while (node) {
    for (let index = 0; index < node.data.length; ) {
      const size = (node.data.codePointAt(index) ?? 0) > 0xffff ? 2 : 1
      const range = document.createRange()
      range.setStart(node, index)
      range.setEnd(node, Math.min(node.data.length, index + size))
      const rect = range.getClientRects()[0]
      const start = offset + index
      index += size
      if (!rect) continue
      const score = Math.abs(clientY - (rect.top + rect.height / 2)) * 10000 + Math.abs(clientX - (rect.left + rect.width / 2))
      if (score < bestScore) {
        bestScore = score
        best = start
      }
    }
    offset += node.data.length
    node = walker.nextNode() as Text | null
  }
  return best
}

function columnAt(cell: HTMLElement, clientX: number, clientY: number): number {
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  let offset = 0
  let best = 0
  let bestScore = Infinity
  let node = walker.nextNode() as Text | null
  while (node) {
    for (let index = 0; index <= node.data.length; index += 1) {
      const range = document.createRange()
      range.setStart(node, index)
      range.collapse(true)
      const rect = range.getClientRects()[0]
      if (!rect) continue
      const dy = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0
      const score = dy * 10000 + Math.abs(clientX - rect.left)
      if (score < bestScore) {
        bestScore = score
        best = offset + index
      }
    }
    offset += node.data.length
    node = walker.nextNode() as Text | null
  }
  return best
}

function caretBox(cell: HTMLElement, column: number, sheet: HTMLElement): { x: number; y: number } | null {
  const sheetRect = sheet.getBoundingClientRect()
  if (column <= 0) {
    const rect = cell.getBoundingClientRect()
    const pad = Number.parseFloat(getComputedStyle(cell).paddingLeft) || 0
    return { x: rect.left + pad - sheetRect.left, y: rect.top - sheetRect.top }
  }
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  let seen = 0
  let node = walker.nextNode() as Text | null
  while (node) {
    if (seen + node.data.length >= column) {
      const range = document.createRange()
      range.setStart(node, Math.max(0, column - seen))
      range.collapse(true)
      const rect = range.getClientRects()[0]
      if (rect) return { x: rect.left - sheetRect.left, y: rect.top - sheetRect.top }
    }
    seen += node.data.length
    node = walker.nextNode() as Text | null
  }
  const rect = cell.getBoundingClientRect()
  const pad = Number.parseFloat(getComputedStyle(cell).paddingLeft) || 0
  return { x: rect.left + pad - sheetRect.left, y: rect.bottom - LINE - sheetRect.top }
}

type Decor = { start: number; end: number; find: boolean; current: boolean; selected: boolean }

function lineDecor(text: string, origin: number, matches: Match[], active: number, spans: { start: Point; end: Point }[], line: number): Decor[] {
  const ranges: Decor[] = []
  matches.forEach((match, index) => {
    if (match.end <= origin || match.start >= origin + text.length) return
    ranges.push({
      start: Math.max(0, match.start - origin),
      end: Math.min(text.length, match.end - origin),
      find: true,
      current: index === active,
      selected: false,
    })
  })
  for (const span of spans) {
    if (line < span.start.line || line > span.end.line) continue
    const start = line === span.start.line ? span.start.column : 0
    const end = line === span.end.line ? span.end.column : text.length
    if (end > start) ranges.push({ start, end, find: false, current: false, selected: true })
  }
  return ranges
}

function paintLine(text: string, ranges: Decor[], colors: LineToken[] | undefined): ReactNode {
  if (!text) return ''
  const cuts = new Set<number>([0, text.length])
  ranges.forEach((range) => {
    cuts.add(range.start)
    cuts.add(range.end)
  })
  colors?.forEach((token) => {
    cuts.add(token.start)
    cuts.add(token.end)
  })
  const points = [...cuts].filter((point) => point >= 0 && point <= text.length).sort((a, b) => a - b)
  return points.slice(0, -1).map((from, index) => {
    const to = points[index + 1]
    if (from === to) return null
    const slice = text.slice(from, to)
    const hit = ranges.find((range) => range.start <= from && range.end >= to)
    const token = colors?.find((item) => item.start <= from && item.end >= to)
    const className = [hit?.selected ? 'log-select' : '', hit?.find ? (hit.current ? 'log-mark current' : 'log-mark') : ''].filter(Boolean).join(' ')
    return (
      <span key={from} className={className || undefined} style={tokenStyle(token)}>
        {slice}
      </span>
    )
  })
}

function tokenStyle(token: LineToken | undefined): CSSProperties | undefined {
  if (!token) return undefined
  const style: CSSProperties = {}
  if (token.color) style.color = token.color
  if (token.style & 1) style.fontStyle = 'italic'
  if (token.style & 2) style.fontWeight = 700
  const decoration = [token.style & 4 ? 'underline' : '', token.style & 8 ? 'line-through' : ''].filter(Boolean).join(' ')
  if (decoration) style.textDecoration = decoration
  return style
}


function headingPath(headings: MarkdownHeading[], line: number): MarkdownHeading[] {
  const path: MarkdownHeading[] = []
  for (const heading of headings) {
    if (heading.line > line) break
    while (path.length > 0 && path[path.length - 1].level >= heading.level) path.pop()
    path.push(heading)
  }
  return path
}

function parentLine(headings: MarkdownHeading[], index: number): number | null {
  const level = headings[index].level
  for (let i = index - 1; i >= 0; i -= 1) {
    if (headings[i].level < level) return headings[i].line
  }
  return null
}

function siblings(headings: MarkdownHeading[], heading: MarkdownHeading): MarkdownHeading[] {
  const index = headings.findIndex((item) => item.line === heading.line)
  if (index < 0) return [heading]
  const parent = parentLine(headings, index)
  return headings.filter((item, itemIndex) => item.level === heading.level && parentLine(headings, itemIndex) === parent)
}

const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function todayStamp(now = new Date()): string {
  return `### ${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${weekdays[now.getDay()]}`
}

type Part = { text: string; start: number }
type Block =
  | { kind: 'heading'; level: number; text: string; line: number; start: number }
  | { kind: 'code'; text: string; line: number; start: number }
  | { kind: 'quote'; line: number; parts: Part[] }
  | { kind: 'list'; ordered: boolean; line: number; items: { text: string; line: number; start: number; checked?: boolean }[] }
  | { kind: 'hr'; line: number }
  | { kind: 'p'; line: number; parts: Part[] }

function previewContentEnd(node: HTMLElement) {
  const padTop = Number.parseFloat(getComputedStyle(node).paddingTop) || 0
  const raw = node.querySelector('.log-preview-inner')?.getAttribute('data-total')
  const content = Number(raw)
  if (!Number.isFinite(content)) return 0
  return Math.max(0, padTop + content - node.clientHeight)
}

type FindSpot = { y: number; current: boolean; index: number }
type FindMark = { ratio: number; current: boolean; index: number }

function sourceFindSpots(
  matches: Match[],
  active: number,
  query: string,
  invalid: boolean,
  lines: string[],
  offsets: number[],
  layout: { tops: number[] },
  columns: number,
): FindSpot[] {
  if (!query || invalid || matches.length === 0) return []
  return matches.map((match, index) => {
    const line = Math.min(match.line, Math.max(0, lines.length - 1))
    const origin = offsets[line] ?? 0
    const column = Math.max(0, match.start - origin)
    const y = (layout.tops[line] ?? 0) + rowIndex(lines[line] ?? '', column, columns) * LINE
    return { y, current: index === active, index }
  })
}

function previewFindSpots(matches: Match[], active: number, blocks: Block[], tops: number[], padTop: number): FindSpot[] {
  if (matches.length === 0) return []
  return matches.map((match, index) => ({
    y: padTop + previewMatchY(match, blocks, tops),
    current: index === active,
    index,
  }))
}

function previewMatchY(match: Match, blocks: Block[], tops: number[]): number {
  if (blocks.length === 0) return 0
  let index = 0
  for (let cursor = 0; cursor < blocks.length; cursor += 1) {
    if ((blocks[cursor]?.line ?? 0) <= match.line) index = cursor
    else break
  }
  const block = blocks[index]
  const next = blocks[index + 1]
  const start = tops[index] ?? 0
  const end = tops[index + 1] ?? start
  const span = Math.max(0, end - start)
  if (!block || span === 0) return start
  if (block.kind === 'list') {
    const item = block.items.findIndex((entry) => entry.line === match.line)
    if (item >= 0) return start + ((item + 0.5) / Math.max(1, block.items.length)) * span
  }
  const lastLine = next ? Math.max(block.line, next.line - 1) : block.line
  const range = Math.max(1, lastLine - block.line)
  const t = Math.min(1, Math.max(0, (match.line - block.line) / range))
  return start + t * span
}

function packFindMarks(marks: FindMark[], viewHeight: number): FindMark[] {
  if (marks.length === 0 || viewHeight < 1) return marks
  const packed: FindMark[] = []
  for (const mark of marks) {
    const last = packed[packed.length - 1]
    if (last && Math.abs(last.ratio - mark.ratio) * viewHeight < 2) {
      if (mark.current || !last.current) packed[packed.length - 1] = mark.current ? mark : last
      continue
    }
    packed.push(mark)
  }
  return packed
}

function sameFindMarks(left: FindMark[], right: FindMark[]): boolean {
  if (left.length !== right.length) return false
  return left.every((mark, index) => {
    const other = right[index]
    return other != null && mark.index === other.index && mark.current === other.current && Math.abs(mark.ratio - other.ratio) < 0.0005
  })
}

function FindRuler({ hostRef, spots }: { hostRef: RefObject<HTMLElement | null>; spots: FindSpot[] }) {
  const [inset, setInset] = useState({ bottom: 0, width: 12 })
  const [marks, setMarks] = useState<FindMark[]>([])
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const update = () => {
      const width = host.offsetWidth - host.clientWidth
      const height = Math.max(1, host.scrollHeight)
      const nextInset = {
        bottom: Math.max(0, host.offsetHeight - host.clientHeight),
        width: width > 0 ? width : 12,
      }
      setInset((current) => (current.bottom === nextInset.bottom && current.width === nextInset.width ? current : nextInset))
      const nextMarks = packFindMarks(
        spots.map((spot) => ({
          ratio: spot.y / height,
          current: spot.current,
          index: spot.index,
        })),
        host.clientHeight,
      )
      setMarks((current) => (sameFindMarks(current, nextMarks) ? current : nextMarks))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(host)
    const sheet = host.firstElementChild
    if (sheet) observer.observe(sheet)
    return () => observer.disconnect()
  }, [hostRef, spots])
  if (spots.length === 0 || marks.length === 0) return null
  return (
    <div className="log-find-ruler" style={{ bottom: inset.bottom, width: inset.width }} aria-hidden="true">
      {marks.map((mark) => (
        <span
          key={mark.index}
          className={mark.current ? 'log-find-tick current' : 'log-find-tick'}
          style={{ top: `${Math.min(100, Math.max(0, mark.ratio * 100))}%` }}
        />
      ))}
    </div>
  )
}

function LogPreview({
  source,
  matches,
  active,
  initialScroll,
  jump,
  endJump,
  onOpenDoc,
  onReleaseEnd,
  onScroll,
}: {
  source: string
  matches: Match[]
  active: number
  initialScroll: number
  jump: { id: number; line: number } | null
  endJump: { id: number } | null
  onOpenDoc?: (id: string) => void
  onReleaseEnd: () => void
  onScroll: (node: HTMLElement) => void
}) {
  const blocks = useMemo(() => parseBlocks(source), [source])
  const [measured, setMeasured] = useState<Record<number, number>>({})
  const tops = useMemo(() => {
    const list = [0]
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index]
      list.push(list[index] + (measured[index] ?? (block ? blockHeight(block) : 32)))
    }
    return list
  }, [blocks, measured])
  const localRef = useRef<HTMLElement | null>(null)
  const scrollRaf = useRef(0)
  const pendingScroll = useRef(0)
  const holdEnd = useRef(false)
  const pinnedAt = useRef<number | null>(null)
  const [scroll, setScroll] = useState(initialScroll)
  const [view, setView] = useState(800)
  const [tail, setTail] = useState(0)
  const [layoutTick, setLayoutTick] = useState(0)
  const [previewPad, setPreviewPad] = useState(20)
  const total = tops[tops.length - 1] ?? 0
  const findSpots = useMemo(
    () => previewFindSpots(matches, active, blocks, tops, previewPad),
    [active, blocks, matches, previewPad, tops],
  )
  let from = 0
  let hi = blocks.length
  while (from < hi) {
    const mid = Math.floor((from + hi) / 2)
    if ((tops[mid + 1] ?? 0) <= scroll) from = mid + 1
    else hi = mid
  }
  from = Math.max(0, from - 2)
  let to = from
  while (to < blocks.length && (tops[to] ?? 0) < scroll + view + 480) to += 1

  const [measuredSource, setMeasuredSource] = useState(source)
  const [jumpPin, setJumpPin] = useState<{ id: number; top: number } | null>(null)
  const [endPin, setEndPin] = useState<number | null>(null)
  if (measuredSource !== source) {
    setMeasuredSource(source)
    setMeasured({})
  }
  if (endJump == null) {
    if (endPin != null) setEndPin(null)
  } else if (endPin !== endJump.id) {
    setEndPin(endJump.id)
  }
  if (jump && jumpPin?.id !== jump.id) {
    let index = 0
    for (let cursor = 0; cursor < blocks.length; cursor += 1) {
      const block = blocks[cursor]
      if (block && block.line <= jump.line) index = cursor
      else break
    }
    setJumpPin({ id: jump.id, top: Math.max(0, (tops[index] ?? 0) - 240) })
  }

  useLayoutEffect(() => {
    const node = localRef.current
    if (!node || jump) return
    node.scrollTop = initialScroll
    setScroll(node.scrollTop)
  }, [initialScroll, jump])

  useLayoutEffect(() => {
    const node = localRef.current
    if (!node || !jumpPin || endPin != null) return
    node.scrollTop = jumpPin.top
    setScroll(node.scrollTop)
  }, [jumpPin, endPin])

  useLayoutEffect(() => {
    const node = localRef.current
    if (!node || endPin == null) {
      pinnedAt.current = null
      return
    }
    const next = previewContentEnd(node)
    const previous = pinnedAt.current
    const userMoved = previous != null && Math.abs(node.scrollTop - previous) > 48
    if (userMoved && node.scrollTop > next + 48) return
    pinnedAt.current = next
    if (Math.abs(node.scrollTop - next) < 1) return
    holdEnd.current = true
    node.scrollTop = next
    setScroll(node.scrollTop)
    onScroll(node)
  }, [endPin, total, view])

  useLayoutEffect(() => {
    const root = localRef.current
    if (!root) return
    const nodes = root.querySelectorAll<HTMLElement>('.log-preview-block')
    setMeasured((prev) => {
      let changed = false
      const next: Record<number, number> = { ...prev }
      nodes.forEach((el) => {
        const index = Number(el.dataset.index)
        const height = el.offsetHeight
        if (!Number.isFinite(index) || height < 1 || Math.abs((next[index] ?? 0) - height) < 2) return
        next[index] = height
        changed = true
      })
      return changed ? next : prev
    })
  }, [scroll, view, source, matches, active, layoutTick])

  useLayoutEffect(() => {
    const node = localRef.current
    if (!node) return
    onScroll(node)
  }, [scroll, total, view])

  useLayoutEffect(() => {
    const node = localRef.current
    if (!node) return
    const padBottom = Number.parseFloat(getComputedStyle(node).paddingBottom) || 0
    const next = Math.max(0, node.clientHeight - padBottom - 28)
    setTail((current) => (Math.abs(current - next) < 2 ? current : next))
  }, [view])

  useLayoutEffect(() => {
    const node = localRef.current
    if (!node) return
    const padTop = Number.parseFloat(getComputedStyle(node).paddingTop) || 0
    setPreviewPad((current) => (Math.abs(current - padTop) < 0.5 ? current : padTop))
  }, [matches, source, tail, total, view, layoutTick])

  useEffect(() => {
    const node = localRef.current
    if (!node) return
    const observer = new ResizeObserver(() => setView(node.clientHeight || 800))
    observer.observe(node)
    setView(node.clientHeight || 800)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(scrollRaf.current)
    }
  }, [])

  return (
    <>
    <article
      ref={localRef}
      className="log-preview markdown"
      onClick={(event) => {
        const link = event.target instanceof Element ? event.target.closest('a') : null
        if (!(link instanceof HTMLAnchorElement)) return
        const pageId = pageIdFromHref(link.getAttribute('href') ?? link.pathname)
        if (!pageId) return
        event.preventDefault()
        onOpenDoc?.(pageId)
      }}
      onLoadCapture={(event) => {
        if (event.target instanceof HTMLImageElement) setLayoutTick((value) => value + 1)
      }}
      onScroll={(event) => {
        const node = event.currentTarget
        if (holdEnd.current) holdEnd.current = false
        else if (endPin != null && node.scrollTop < previewContentEnd(node) - 32) onReleaseEnd()
        pendingScroll.current = node.scrollTop
        onScroll(node)
        if (scrollRaf.current) return
        scrollRaf.current = requestAnimationFrame(() => {
          scrollRaf.current = 0
          setScroll(pendingScroll.current)
        })
      }}
    >
      <div className="log-preview-inner" data-total={total} style={{ height: Math.max(total, 1) + tail }}>
        {blocks.slice(from, to).map((block, slot) => (
          <div
            key={`${block.kind}-${block.line}-${from + slot}`}
            className="log-preview-block"
            data-index={from + slot}
            style={{ top: tops[from + slot] ?? 0 }}
          >
            <PreviewBlock block={block} matches={matches} active={active} />
          </div>
        ))}
      </div>
    </article>
    <FindRuler hostRef={localRef} spots={findSpots} />
    </>
  )
}

function blockHeight(block: Block): number {
  if (blockHasImage(block)) return 320
  if (block.kind === 'heading') return 72
  if (block.kind === 'hr') return 40
  if (block.kind === 'code') return 32 + block.text.split('\n').length * 22
  if (block.kind === 'quote') return 16 + block.parts.reduce((sum, part) => sum + wrappedLines(part.text) * 28, 8)
  if (block.kind === 'list') return 8 + block.items.reduce((sum, item) => sum + wrappedLines(item.text) * 32, 0)
  return 12 + block.parts.reduce((sum, part) => sum + wrappedLines(part.text) * 28, 8)
}

function blockHasImage(block: Block): boolean {
  if (block.kind === 'heading') return /!\[[^\]]*\]\(/.test(block.text)
  if (block.kind === 'p' || block.kind === 'quote') return block.parts.some((part) => /!\[[^\]]*\]\(/.test(part.text))
  if (block.kind === 'list') return block.items.some((item) => /!\[[^\]]*\]\(/.test(item.text))
  return false
}

function wrappedLines(text: string): number {
  return Math.max(1, Math.ceil(text.length / 40))
}

function PreviewBlock({ block, matches, active }: { block: Block; matches: Match[]; active: number }) {
  const id = `log-line-${block.line}`
  if (block.kind === 'heading') {
    const Tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
    return <Tag id={id}>{renderInline(block.text, block.start, matches, active)}</Tag>
  }
  if (block.kind === 'code') {
    return (
      <pre id={id}>
        <code>{markPlain(block.text, block.start, matches, active)}</code>
      </pre>
    )
  }
  if (block.kind === 'quote') return <blockquote id={id}>{joinParts(block.parts, matches, active)}</blockquote>
  if (block.kind === 'hr') return <hr id={id} />
  if (block.kind === 'list') {
    const Tag = block.ordered ? 'ol' : 'ul'
    return (
      <Tag>
        {block.items.map((item) => (
          <li key={item.line} id={`log-line-${item.line}`} className={item.checked == null ? undefined : 'task'}>
            {item.checked == null ? null : <input type="checkbox" disabled checked={item.checked} aria-label="完成" />}
            {renderInline(item.text, item.start, matches, active)}
          </li>
        ))}
      </Tag>
    )
  }
  return <p id={id}>{joinParts(block.parts, matches, active)}</p>
}

function joinParts(parts: Part[], matches: Match[], active: number): ReactNode {
  return parts.map((part, index) => (
    <span key={part.start}>
      {index > 0 && <br />}
      {renderInline(part.text, part.start, matches, active)}
    </span>
  ))
}

function parseBlocks(source: string): Block[] {
  const lines = source.split('\n')
  const offsets = lineOffsets(source)
  const blocks: Block[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (line.trim() === '') {
      index += 1
      continue
    }
    const fence = /^(```|~~~)/.exec(line)
    if (fence) {
      const marker = fence[1]
      let close = index + 1
      while (close < lines.length && !lines[close].startsWith(marker)) close += 1
      if (close < lines.length) {
        const startLine = index
        const code = lines.slice(index + 1, close)
        const codeStart = startLine + 1 < offsets.length ? offsets[startLine + 1] : offsets[startLine] + line.length + 1
        index = close + 1
        blocks.push({ kind: 'code', text: code.join('\n'), line: startLine, start: codeStart })
        continue
      }
      blocks.push({ kind: 'p', line: index, parts: [{ text: line, start: offsets[index] }] })
      index += 1
      continue
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: heading[1].length,
        text: heading[2].trim(),
        line: index,
        start: offsets[index] + line.indexOf(heading[2].trim()),
      })
      index += 1
      continue
    }
    if (/^([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push({ kind: 'hr', line: index })
      index += 1
      continue
    }
    if (/^>\s?/.test(line)) {
      const startLine = index
      const parts: Part[] = []
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        const raw = lines[index].replace(/^>\s?/, '')
        parts.push({ text: raw, start: offsets[index] + (lines[index].length - raw.length) })
        index += 1
      }
      blocks.push({ kind: 'quote', line: startLine, parts })
      continue
    }
    if (/^(\s*)([-*+]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line)
      const items: { text: string; line: number; start: number; checked?: boolean }[] = []
      const before = index
      while (index < lines.length && /^(\s*)([-*+]|\d+\.)\s+/.test(lines[index]) && /^\s*\d+\./.test(lines[index]) === ordered) {
        const item = /^(\s*)([-*+]|\d+\.)\s+(?:\[([ xX])\]\s+)?([^\r]*)$/.exec(lines[index])
        if (!item) break
        const text = item[4]
        items.push({
          text,
          line: index,
          start: offsets[index] + lines[index].length - text.length,
          checked: item[3] == null ? undefined : item[3].toLowerCase() === 'x',
        })
        index += 1
      }
      if (index === before) index += 1
      if (items.length > 0) blocks.push({ kind: 'list', ordered, line: items[0].line, items })
      continue
    }
    const startLine = index
    const parts: Part[] = []
    while (
      index < lines.length &&
      lines[index].trim() !== '' &&
      !/^(#{1,6})\s+/.test(lines[index]) &&
      !/^(```|~~~)/.test(lines[index]) &&
      !/^>\s?/.test(lines[index]) &&
      !/^(\s*)([-*+]|\d+\.)\s+/.test(lines[index]) &&
      !/^([-*_])\1{2,}\s*$/.test(lines[index])
    ) {
      parts.push({ text: lines[index], start: offsets[index] })
      index += 1
    }
    if (parts.length === 0) {
      index += 1
      continue
    }
    blocks.push({ kind: 'p', line: startLine, parts })
  }
  return blocks
}

function lineOffsets(source: string): number[] {
  const offsets = [0]
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10) offsets.push(index + 1)
  }
  return offsets
}

type Token =
  | { kind: 'text' | 'code' | 'strong' | 'em' | 'strike'; text: string; start: number }
  | { kind: 'link'; text: string; href: string; start: number }
  | { kind: 'image'; alt: string; src: string; start: number }

function renderInline(text: string, start: number, matches: Match[], active: number): ReactNode {
  return tokenizeInline(text, start).map((token, index) => {
    if (token.kind === 'code') return <code key={index}>{markPlain(token.text, token.start, matches, active)}</code>
    if (token.kind === 'strong') return <strong key={index}>{renderInline(token.text, token.start, matches, active)}</strong>
    if (token.kind === 'em') return <em key={index}>{renderInline(token.text, token.start, matches, active)}</em>
    if (token.kind === 'strike') return <del key={index}>{renderInline(token.text, token.start, matches, active)}</del>
    if (token.kind === 'image') {
      const src = safeSrc(token.src)
      return src ? <img key={index} src={src} alt={token.alt} /> : <span key={index}>{`![${token.alt}](${token.src})`}</span>
    }
    if (token.kind === 'link') {
      const href = safeHref(token.href)
      const label = renderInline(token.text, token.start, matches, active)
      return href ? (
        <a key={index} href={href} target={href.startsWith('/media/') ? '_blank' : undefined} rel={href.startsWith('/media/') ? 'noreferrer' : undefined}>
          {label}
        </a>
      ) : (
        <span key={index}>{label}</span>
      )
    }
    return <span key={index}>{markPlain(token.text, token.start, matches, active)}</span>
  })
}

function tokenizeInline(text: string, abs: number): Token[] {
  const tokens: Token[] = []
  let index = 0
  while (index < text.length) {
    if (text.startsWith('![', index)) {
      const image = /^!\[([^\]]*)\]\(([^)\s]+)\)/.exec(text.slice(index))
      if (image) {
        tokens.push({ kind: 'image', alt: image[1], src: image[2], start: abs + index })
        index += image[0].length
        continue
      }
    }
    if (text[index] === '`') {
      const end = text.indexOf('`', index + 1)
      if (end > index) {
        tokens.push({ kind: 'code', text: text.slice(index + 1, end), start: abs + index + 1 })
        index = end + 1
        continue
      }
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(text.slice(index))
    if (link) {
      tokens.push({ kind: 'link', text: link[1], href: link[2], start: abs + index + 1 })
      index += link[0].length
      continue
    }
    if (text.startsWith('~~', index)) {
      const end = text.indexOf('~~', index + 2)
      if (end > index + 2) {
        tokens.push({ kind: 'strike', text: text.slice(index + 2, end), start: abs + index + 2 })
        index = end + 2
        continue
      }
    }
    if (text.startsWith('**', index) || text.startsWith('__', index)) {
      const marker = text.slice(index, index + 2)
      const end = text.indexOf(marker, index + 2)
      if (end > index + 1) {
        tokens.push({ kind: 'strong', text: text.slice(index + 2, end), start: abs + index + 2 })
        index = end + 2
        continue
      }
    }
    if ((text[index] === '*' || text[index] === '_') && text[index + 1] !== text[index]) {
      const end = text.indexOf(text[index], index + 1)
      if (end > index) {
        tokens.push({ kind: 'em', text: text.slice(index + 1, end), start: abs + index + 1 })
        index = end + 1
        continue
      }
    }
    let next = index + 1
    while (
      next < text.length &&
      !text.startsWith('![', next) &&
      text[next] !== '`' &&
      text[next] !== '[' &&
      text[next] !== '*' &&
      text[next] !== '_' &&
      text[next] !== '~'
    ) {
      next += 1
    }
    tokens.push({ kind: 'text', text: text.slice(index, next), start: abs + index })
    index = next
  }
  return tokens
}

function markPlain(text: string, start: number, matches: Match[], active: number): ReactNode {
  const end = start + text.length
  const cuts = new Set([0, text.length])
  const hit = matches.flatMap((match, index) => {
    if (match.end <= start || match.start >= end) return []
    cuts.add(Math.max(0, match.start - start))
    cuts.add(Math.min(text.length, match.end - start))
    return [{ index, from: Math.max(match.start, start), to: Math.min(match.end, end) }]
  })
  const points = [...cuts].sort((a, b) => a - b)
  return points.slice(0, -1).map((from, index) => {
    const to = points[index + 1]
    if (from === to) return null
    const slice = text.slice(from, to)
    const abs = start + from
    const current = hit.find((item) => item.from <= abs && item.to >= abs + slice.length && item.index === active)
    const marked = hit.some((item) => item.from <= abs && item.to >= abs + slice.length)
    if (!marked) return <span key={from}>{slice}</span>
    return (
      <mark key={from} className={current ? 'log-mark current' : 'log-mark'} data-find-current={current ? '' : undefined}>
        {slice}
      </mark>
    )
  })
}

function safeSrc(src: string): string | null {
  if (/^\/media\/[A-Za-z0-9_-]{8,32}\.[A-Za-z0-9]{1,8}$/.test(src)) return src
  try {
    const url = new URL(src)
    if (url.protocol === 'http:' || url.protocol === 'https:') return src
  } catch {
    return null
  }
  return null
}

function safeHref(href: string): string | null {
  if (href.startsWith('#') || href.startsWith('/')) return href
  try {
    const url = new URL(href)
    if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') return href
  } catch {
    return null
  }
  return null
}
