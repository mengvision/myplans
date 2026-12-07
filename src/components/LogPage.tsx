import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { markdownHeadings, type MarkdownHeading } from '../domain'

type LogPageProps = {
  body: string
  onChange: (body: string) => void
}

type Match = { start: number; end: number; line: number }
type Point = { line: number; column: number }
type Snap = { body: string; cursor: Point }

const LINE = 24
const OVERSCAN = 12

export function LogPage({ body, onChange }: LogPageProps) {
  const frameRef = useRef<HTMLDivElement>(null)
  const imeRef = useRef<HTMLTextAreaElement>(null)
  const caretRef = useRef<HTMLDivElement>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const crumbsRef = useRef<HTMLElement>(null)
  const goal = useRef(0)
  const previewJumpSeq = useRef(0)
  const composing = useRef(false)
  const [imeOpen, setImeOpen] = useState(false)
  const undoStack = useRef<Snap[]>([])
  const redoStack = useRef<Snap[]>([])
  const [saved] = useState(readPlace)
  const openedAtEnd = useRef(saved == null)
  const sourceText = useMemo(() => body.replace(/\r\n?/g, '\n'), [body])
  const lines = useMemo(() => sourceText.split('\n'), [sourceText])
  const endLine = Math.max(0, lines.length - 1)
  const place = useRef<Place>(
    saved ?? { mode: 'source', line: endLine, source: endLine * LINE, sourceLeft: 0, preview: 0 },
  )
  const saveTimer = useRef(0)
  const [cursor, setCursor] = useState<Point>({ line: saved ? Math.min(saved.line, endLine) : endLine, column: 0 })
  const [anchor, setAnchor] = useState<Point | null>(null)
  const [focused, setFocused] = useState(false)
  const [preview, setPreview] = useState(saved?.mode === 'preview')
  const [previewStart, setPreviewStart] = useState(() => saved?.preview ?? 0)
  const [previewJump, setPreviewJump] = useState<{ id: number; line: number } | null>(null)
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
  const headings = markdownHeadings(sourceText)
  const path = headingPath(headings, cursor.line)
  const found = useMemo(() => collectMatches(sourceText, query, regex, sensitive), [sourceText, query, regex, sensitive])
  const offsets = useMemo(() => lineOffsets(sourceText), [sourceText])
  const headingRow = useMemo(() => headingRows(lines), [lines])
  const gutter = Math.max(3, String(lines.length).length) * 10 + 20
  const sheetWidth = gutter + Math.min(lines.reduce((max, line) => Math.max(max, line.length), 0), 2000) * 16 + 48
  const start = Math.max(0, Math.min(lines.length - 1, Math.floor(scrollTop / LINE) - OVERSCAN))
  const end = Math.min(lines.length, Math.ceil((scrollTop + viewHeight) / LINE) + OVERSCAN)
  const selection = useMemo(() => selectionSpan(anchor, cursor), [anchor, cursor])

  useEffect(() => {
    place.current.line = cursor.line
    place.current.mode = preview ? 'preview' : 'source'
    rememberSoon()
  }, [cursor.line, preview])

  useEffect(() => {
    const frame = frameRef.current
    if (!frame || preview) return
    const observer = new ResizeObserver(() => setViewHeight(frame.clientHeight || 640))
    observer.observe(frame)
    setViewHeight(frame.clientHeight || 640)
    return () => observer.disconnect()
  }, [preview])

  useLayoutEffect(() => {
    if (preview) return
    const frame = frameRef.current
    if (!frame) return
    const top = openedAtEnd.current ? frame.scrollHeight : place.current.source
    frame.scrollTop = top
    frame.scrollLeft = place.current.sourceLeft
    setScrollTop(frame.scrollTop)
    setScrollLeft(frame.scrollLeft)
    if (openedAtEnd.current) {
      place.current.source = frame.scrollTop
      openedAtEnd.current = false
    }
    imeRef.current?.focus({ preventScroll: true })
  }, [preview])

  useLayoutEffect(() => {
    if (preview) return
    const frame = frameRef.current
    if (!frame) return
    const y = cursor.line * LINE
    const view = frame.clientHeight
    let next = frame.scrollTop
    if (y < next) next = Math.max(0, y - view / 3)
    else if (y + LINE > next + view) next = Math.max(0, y - view / 3)
    if (next !== frame.scrollTop) {
      frame.scrollTop = next
      setScrollTop(frame.scrollTop)
    }
  }, [cursor, preview, body])

  useLayoutEffect(() => {
    if (preview) return
    const frame = frameRef.current
    if (!frame) return
    const cell = frame.querySelector(`[data-line="${cursor.line}"] .log-cell`)
    const x = cell instanceof HTMLElement ? columnX(cell, cursor.column) : 12
    const y = cursor.line * LINE
    if (caretRef.current) caretRef.current.style.transform = `translate(${gutter + x}px, ${y}px)`
    if (imeRef.current && !composing.current) imeRef.current.style.transform = `translate(${gutter + x}px, ${y}px)`
  }, [cursor, preview, body, gutter, focused, start])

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
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        const target = event.target
        if (target instanceof HTMLElement && target.closest('.log-find')) return
        event.preventDefault()
        findRef.current?.focus()
        findRef.current?.select()
      }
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

  function reveal(line: number) {
    const frame = frameRef.current
    if (!frame) return
    const top = line * LINE
    const view = frame.clientHeight || viewHeight
    let next = frame.scrollTop
    if (top < next || top + LINE > next + view) next = Math.max(0, top - view / 3)
    frame.scrollTop = next
    setScrollTop(frame.scrollTop)
  }

  function commit(next: string, caret: Point) {
    if (next !== body) {
      undoStack.current.push({ body, cursor })
      if (undoStack.current.length > 200) undoStack.current.shift()
      redoStack.current = []
      onChange(next)
    }
    setAnchor(null)
    setCursor(caret)
    goal.current = caret.column
  }

  function undo() {
    const snap = undoStack.current.pop()
    if (!snap) return
    redoStack.current.push({ body, cursor })
    setAnchor(null)
    setCursor(snap.cursor)
    onChange(snap.body)
  }

  function redo() {
    const snap = redoStack.current.pop()
    if (!snap) return
    undoStack.current.push({ body, cursor })
    setAnchor(null)
    setCursor(snap.cursor)
    onChange(snap.body)
  }

  function selectedRange(): [Point, Point] | null {
    if (!anchor || samePoint(anchor, cursor)) return null
    return orderPoints(anchor, cursor)
  }

  function insertText(text: string) {
    const range = selectedRange()
    const start = range ? range[0] : cursor
    const finish = range ? range[1] : cursor
    const edited = spliceLines(lines, start, finish, text)
    commit(edited.text, edited.caret)
  }

  function erase(backward: boolean) {
    const range = selectedRange()
    if (range) {
      const edited = spliceLines(lines, range[0], range[1], '')
      commit(edited.text, edited.caret)
      return
    }
    if (backward) {
      if (cursor.column === 0 && cursor.line === 0) return
      const start = cursor.column === 0 ? { line: cursor.line - 1, column: lines[cursor.line - 1]?.length ?? 0 } : { line: cursor.line, column: cursor.column - 1 }
      const edited = spliceLines(lines, start, cursor, '')
      commit(edited.text, edited.caret)
      return
    }
    const line = lines[cursor.line] ?? ''
    if (cursor.column >= line.length && cursor.line >= lines.length - 1) return
    const finish = cursor.column >= line.length ? { line: cursor.line + 1, column: 0 } : { line: cursor.line, column: cursor.column + 1 }
    const edited = spliceLines(lines, cursor, finish, '')
    commit(edited.text, edited.caret)
  }

  function moveTo(point: Point, shift: boolean) {
    const next = clampPoint(point, lines)
    if (shift) setAnchor((current) => current ?? cursor)
    else setAnchor(null)
    setCursor(next)
    goal.current = next.column
    reveal(next.line)
  }

  function moveVertical(delta: number, shift: boolean) {
    const line = Math.max(0, Math.min(lines.length - 1, cursor.line + delta))
    moveTo({ line, column: Math.min(goal.current, lines[line]?.length ?? 0) }, shift)
  }

  function pointFromEvent(event: { clientX: number; clientY: number }): Point {
    const frame = frameRef.current
    if (!frame) return cursor
    const rect = frame.getBoundingClientRect()
    const line = Math.max(0, Math.min(lines.length - 1, Math.floor((event.clientY - rect.top + frame.scrollTop) / LINE)))
    const cell = frame.querySelector(`[data-line="${line}"] .log-cell`)
    if (!(cell instanceof HTMLElement)) return { line, column: 0 }
    return { line, column: columnAt(cell, event.clientX) }
  }

  function onFrameScroll() {
    const frame = frameRef.current
    if (!frame) return
    const nextTop = frame.scrollTop
    const nextLeft = frame.scrollLeft
    setScrollTop((prev) => (Math.floor(prev / LINE) === Math.floor(nextTop / LINE) ? prev : nextTop))
    setScrollLeft((prev) => (prev === nextLeft ? prev : nextLeft))
    place.current.source = nextTop
    place.current.sourceLeft = nextLeft
    place.current.mode = 'source'
    rememberSoon()
  }

  function jump(line: number) {
    setOpenLine(null)
    const next = Math.max(0, Math.min(lines.length - 1, line))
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
    undoStack.current.push({ body, cursor })
    redoStack.current = []
    setAnchor(null)
    setCursor({ line, column: heading.length })
    goal.current = heading.length
    onChange(next)
    requestAnimationFrame(() => reveal(line))
  }

  function queuePreviewJump(line: number) {
    previewJumpSeq.current += 1
    setPreviewJump({ id: previewJumpSeq.current, line })
  }

  function showFound(match: Match) {
    if (preview) {
      queuePreviewJump(match.line)
      return
    }
    const origin = offsets[match.line] ?? 0
    const line = Math.min(match.line, lines.length - 1)
    setAnchor({ line, column: Math.max(0, match.start - origin) })
    setCursor({ line, column: Math.max(0, match.end - origin) })
    reveal(line)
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

  const count = found.matches.length

  return (
    <div className="log-page">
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
                if (event.key === 'Enter') {
                  event.preventDefault()
                  stepMatch(event.shiftKey ? -1 : 1)
                } else if (event.key === 'Escape') {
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
          </form>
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
      {preview ? (
        <LogPreview source={sourceText} matches={found.matches} active={active} initialScroll={previewStart} jump={previewJump} onScroll={(node) => {
          place.current.preview = node.scrollTop
          place.current.mode = 'preview'
          rememberSoon()
        }} />
      ) : (
        <div
          className="log-frame"
          ref={frameRef}
          onScroll={onFrameScroll}
          onMouseDown={(event) => {
            if (event.button !== 0) return
            const target = event.target
            if (target instanceof Element && target.closest('textarea')) return
            event.preventDefault()
            const point = pointFromEvent(event)
            if (event.shiftKey) setAnchor((current) => current ?? cursor)
            else setAnchor(point)
            setCursor(point)
            goal.current = point.column
            imeRef.current?.focus({ preventScroll: true })
            const move = (ev: MouseEvent) => {
              const next = pointFromEvent(ev)
              setCursor(next)
              goal.current = next.column
            }
            const up = () => {
              window.removeEventListener('mousemove', move)
              window.removeEventListener('mouseup', up)
            }
            window.addEventListener('mousemove', move)
            window.addEventListener('mouseup', up)
          }}
        >
          <div className="log-sheet" style={{ height: lines.length * LINE + 64, width: Math.max(sheetWidth, gutter + 32) }}>
            {Array.from({ length: Math.max(0, end - start) }, (_, slot) => {
              const index = start + slot
              const text = lines[index] ?? ''
              const origin = offsets[index] ?? 0
              return (
                <div key={index} className={selection && index > selection.start.line && index < selection.end.line ? 'log-row chosen' : 'log-row'} data-line={index} style={{ top: index * LINE }}>
                  <span className={index === cursor.line ? 'log-no current' : 'log-no'} style={{ width: gutter, transform: `translateX(${scrollLeft}px)` }}>
                    {index + 1}
                  </span>
                  <span className={headingRow[index] ? 'log-cell log-h' : 'log-cell'}>{paintLine(text, lineDecor(text, origin, found.matches, active, selection, index))}</span>
                </div>
              )
            })}
            {focused && !imeOpen && selection == null && <div ref={caretRef} className="log-caret" />}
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
                insertText(event.clipboardData.getData('text/plain'))
              }}
              onCopy={(event) => {
                const text = selectedText(lines, anchor, cursor)
                if (!text) return
                event.preventDefault()
                event.clipboardData.setData('text/plain', text)
              }}
              onCut={(event) => {
                const text = selectedText(lines, anchor, cursor)
                if (!text) return
                event.preventDefault()
                event.clipboardData.setData('text/plain', text)
                erase(true)
              }}
              onKeyDown={(event) => {
                const shift = event.shiftKey
                const command = event.ctrlKey || event.metaKey
                if (command && event.key.toLowerCase() === 'z') {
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
                if (command && event.key.toLowerCase() === 'a') {
                  event.preventDefault()
                  setAnchor({ line: 0, column: 0 })
                  const last = lines.length - 1
                  setCursor({ line: last, column: lines[last]?.length ?? 0 })
                  return
                }
                if (event.key === 'Enter') {
                  event.preventDefault()
                  insertText('\n')
                  return
                }
                if (event.key === 'Tab') {
                  event.preventDefault()
                  insertText('\t')
                  return
                }
                if (event.key === 'Backspace') {
                  event.preventDefault()
                  erase(true)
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
                  const line = lines[cursor.line] ?? ''
                  let column = cursor.column + dir
                  let lineNo = cursor.line
                  if (command) column = dir < 0 ? skipWord(line, cursor.column, -1) : skipWord(line, cursor.column, 1)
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
                  const column = event.key === 'Home' ? 0 : (lines[cursor.line]?.length ?? 0)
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
      )}
    </div>
  )
}

const placeKey = 'myplans.daily.place'

type Place = { mode: 'source' | 'preview'; line: number; source: number; sourceLeft: number; preview: number }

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

function headingRows(lines: string[]): boolean[] {
  const fenceAt: number[] = []
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fenceAt.push(index)
  })
  const inside = Array.from({ length: lines.length }, () => false)
  for (let pair = 0; pair + 1 < fenceAt.length; pair += 2) {
    for (let index = fenceAt[pair]; index <= fenceAt[pair + 1]; index += 1) inside[index] = true
  }
  return lines.map((line, index) => !inside[index] && /^#{1,6}\s+\S/.test(line))
}

function samePoint(a: Point, b: Point): boolean {
  return a.line === b.line && a.column === b.column
}

function comparePoint(a: Point, b: Point): number {
  if (a.line !== b.line) return a.line - b.line
  return a.column - b.column
}

function orderPoints(a: Point, b: Point): [Point, Point] {
  return comparePoint(a, b) <= 0 ? [a, b] : [b, a]
}

function clampPoint(point: Point, lines: string[]): Point {
  const line = Math.max(0, Math.min(lines.length - 1, point.line))
  return { line, column: Math.max(0, Math.min(lines[line]?.length ?? 0, point.column)) }
}

function selectionSpan(anchor: Point | null, cursor: Point): { start: Point; end: Point } | null {
  if (!anchor || samePoint(anchor, cursor)) return null
  const [start, end] = orderPoints(anchor, cursor)
  return { start, end }
}

function spliceLines(lines: string[], start: Point, end: Point, insert: string): { text: string; caret: Point } {
  const [a, b] = orderPoints(start, end)
  const head = (lines[a.line] ?? '').slice(0, a.column)
  const tail = (lines[b.line] ?? '').slice(b.column)
  const parts = `${head}${insert}${tail}`.split('\n')
  const next = lines.slice(0, a.line).concat(parts, lines.slice(b.line + 1))
  const insertParts = insert.split('\n')
  const column = insertParts.length === 1 ? head.length + insert.length : insertParts[insertParts.length - 1].length
  return { text: next.join('\n'), caret: { line: a.line + parts.length - 1, column } }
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

function skipWord(line: string, column: number, dir: -1 | 1): number {
  let index = column
  if (dir < 0) {
    while (index > 0 && /\s/.test(line[index - 1] ?? '')) index -= 1
    while (index > 0 && !/\s/.test(line[index - 1] ?? '')) index -= 1
    return index
  }
  while (index < line.length && !/\s/.test(line[index] ?? '')) index += 1
  while (index < line.length && /\s/.test(line[index] ?? '')) index += 1
  return index
}

function columnAt(cell: HTMLElement, clientX: number): number {
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  let offset = 0
  let best = 0
  let node = walker.nextNode() as Text | null
  while (node) {
    for (let index = 0; index < node.data.length; index += 1) {
      const range = document.createRange()
      range.setStart(node, index)
      range.setEnd(node, index + 1)
      const rect = range.getClientRects()[0]
      if (!rect) continue
      if (clientX < rect.left + rect.width / 2) return offset + index
      best = offset + index + 1
    }
    offset += node.data.length
    node = walker.nextNode() as Text | null
  }
  return best
}

function columnX(cell: HTMLElement, column: number): number {
  const host = cell.getBoundingClientRect().left
  if (column <= 0) return 12
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  let seen = 0
  let node = walker.nextNode() as Text | null
  while (node) {
    if (seen + node.data.length >= column) {
      const range = document.createRange()
      range.setStart(node, column - seen)
      range.collapse(true)
      const rect = range.getClientRects()[0]
      if (rect) return rect.left - host
    }
    seen += node.data.length
    node = walker.nextNode() as Text | null
  }
  return cell.getBoundingClientRect().width
}

type Decor = { start: number; end: number; find: boolean; current: boolean; selected: boolean }

function lineDecor(text: string, origin: number, matches: Match[], active: number, selection: { start: Point; end: Point } | null, line: number): Decor[] {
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
  if (selection && line >= selection.start.line && line <= selection.end.line) {
    const start = line === selection.start.line ? selection.start.column : 0
    const end = line === selection.end.line ? selection.end.column : text.length
    if (end > start) ranges.push({ start, end, find: false, current: false, selected: true })
  }
  return ranges
}

function paintLine(text: string, ranges: Decor[]): ReactNode {
  if (!text) return ''
  const cuts = new Set<number>([0, text.length])
  ranges.forEach((range) => {
    cuts.add(range.start)
    cuts.add(range.end)
  })
  const points = [...cuts].filter((point) => point >= 0 && point <= text.length).sort((a, b) => a - b)
  return points.slice(0, -1).map((from, index) => {
    const to = points[index + 1]
    if (from === to) return null
    const slice = text.slice(from, to)
    const hit = ranges.find((range) => range.start <= from && range.end >= to)
    if (!hit) return <span key={from}>{slice}</span>
    const className = [hit.selected ? 'log-select' : '', hit.find ? (hit.current ? 'log-mark current' : 'log-mark') : ''].filter(Boolean).join(' ')
    return (
      <span key={from} className={className}>
        {slice}
      </span>
    )
  })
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

function collectMatches(text: string, query: string, regex: boolean, sensitive: boolean): { matches: Match[]; invalid: boolean } {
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
      from = at + needle.length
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

function LogPreview({
  source,
  matches,
  active,
  initialScroll,
  jump,
  onScroll,
}: {
  source: string
  matches: Match[]
  active: number
  initialScroll: number
  jump: { id: number; line: number } | null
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
  const [scroll, setScroll] = useState(initialScroll)
  const [view, setView] = useState(800)
  const total = tops[tops.length - 1] ?? 0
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
  if (measuredSource !== source) {
    setMeasuredSource(source)
    setMeasured({})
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
    if (!node || !jumpPin) return
    node.scrollTop = jumpPin.top
    setScroll(node.scrollTop)
  }, [jumpPin])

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
  }, [scroll, view, source, matches, active])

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
    <article
      ref={localRef}
      className="log-preview markdown"
      onScroll={(event) => {
        pendingScroll.current = event.currentTarget.scrollTop
        onScroll(event.currentTarget)
        if (scrollRaf.current) return
        scrollRaf.current = requestAnimationFrame(() => {
          scrollRaf.current = 0
          setScroll(pendingScroll.current)
        })
      }}
    >
      <div className="log-preview-inner" style={{ height: Math.max(total, 1) }}>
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
  )
}

function blockHeight(block: Block): number {
  if (block.kind === 'heading') return 72
  if (block.kind === 'hr') return 40
  if (block.kind === 'code') return 32 + block.text.split('\n').length * 22
  if (block.kind === 'quote') return 16 + block.parts.reduce((sum, part) => sum + wrappedLines(part.text) * 28, 8)
  if (block.kind === 'list') return 8 + block.items.reduce((sum, item) => sum + wrappedLines(item.text) * 32, 0)
  return 12 + block.parts.reduce((sum, part) => sum + wrappedLines(part.text) * 28, 8)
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
  | { kind: 'text' | 'code' | 'strong' | 'em'; text: string; start: number }
  | { kind: 'link'; text: string; href: string; start: number }

function renderInline(text: string, start: number, matches: Match[], active: number): ReactNode {
  return tokenizeInline(text, start).map((token, index) => {
    if (token.kind === 'code') return <code key={index}>{markPlain(token.text, token.start, matches, active)}</code>
    if (token.kind === 'strong') return <strong key={index}>{renderInline(token.text, token.start, matches, active)}</strong>
    if (token.kind === 'em') return <em key={index}>{renderInline(token.text, token.start, matches, active)}</em>
    if (token.kind === 'link') {
      const href = safeHref(token.href)
      const label = renderInline(token.text, token.start, matches, active)
      return href ? (
        <a key={index} href={href}>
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
    while (next < text.length && text[next] !== '`' && text[next] !== '[' && text[next] !== '*' && text[next] !== '_') next += 1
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
