import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { shikiTheme, useCodeStyle } from '../codeStyle'
import { markdownHeadings, type MarkdownHeading } from '../domain'
import { highlightLog, type LineToken } from '../logHighlight'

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
  const previewEndSeq = useRef(0)
  const pinEnd = useRef(false)
  const composing = useRef(false)
  const [imeOpen, setImeOpen] = useState(false)
  const undoStack = useRef<Snap[]>([])
  const redoStack = useRef<Snap[]>([])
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
  const headings = markdownHeadings(sourceText)
  const path = headingPath(headings, cursor.line)
  const found = useMemo(() => collectMatches(sourceText, query, regex, sensitive), [sourceText, query, regex, sensitive])
  const offsets = useMemo(() => lineOffsets(sourceText), [sourceText])
  const codeStyle = useCodeStyle()
  const [colors, setColors] = useState<LineToken[][]>([])
  const gutter = Math.max(3, String(lines.length).length) * 10 + 20
  const layout = useMemo(() => layoutLines(lines, columns), [lines, columns])
  const start = lines.length === 0 ? 0 : Math.max(0, lineAt(layout.tops, scrollTop) - OVERSCAN)
  const end = Math.min(lines.length, visibleEnd(layout.tops, start, scrollTop + viewHeight) + OVERSCAN)
  const selection = useMemo(() => selectionSpan(anchor, cursor), [anchor, cursor])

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
      setColumns((current) => (current === next ? current : next))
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
    if (measured !== columns) {
      setColumns(measured)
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
  }, [preview, columns, gutter])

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
    const y = (layout.tops[cursor.line] ?? 0) + rowIndex(lines[cursor.line] ?? '', cursor.column, columns) * LINE
    const view = frame.clientHeight
    let next = frame.scrollTop
    if (y < next) next = Math.max(0, y - view / 3)
    else if (y + LINE > next + view) next = Math.max(0, y - view / 3)
    if (next !== frame.scrollTop) {
      frame.scrollTop = next
      setScrollTop(frame.scrollTop)
    }
  }, [cursor, preview, body, columns])

  useLayoutEffect(() => {
    if (preview) return
    const frame = frameRef.current
    if (!frame) return
    const text = lines[cursor.line] ?? ''
    const fallbackY = (layout.tops[cursor.line] ?? 0) + rowIndex(text, cursor.column, columns) * LINE
    const cell = frame.querySelector(`[data-line="${cursor.line}"] .log-cell`)
    const sheet = frame.querySelector('.log-sheet')
    const box = cell instanceof HTMLElement && sheet instanceof HTMLElement ? caretBox(cell, cursor.column, sheet) : null
    const x = box?.x ?? gutter + CELL_PAD
    const y = box?.y ?? fallbackY
    if (caretRef.current) caretRef.current.style.transform = `translate(${x}px, ${y}px)`
    if (imeRef.current && !composing.current) imeRef.current.style.transform = `translate(${x}px, ${y}px)`
  }, [cursor, preview, body, gutter, focused, start, columns])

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

  function reveal(line: number, column = 0) {
    const frame = frameRef.current
    if (!frame) return
    const top = (layout.tops[line] ?? line * LINE) + rowIndex(lines[line] ?? '', column, columns) * LINE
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
    const host = next === body ? lines : next.split('\n')
    goal.current = visualColumn(host[caret.line] ?? '', caret.column, columns)
  }

  function undo() {
    const snap = undoStack.current.pop()
    if (!snap) return
    redoStack.current.push({ body, cursor })
    setAnchor(null)
    setCursor(snap.cursor)
    const restored = snap.body.split('\n')
    goal.current = visualColumn(restored[snap.cursor.line] ?? '', snap.cursor.column, columns)
    onChange(snap.body)
  }

  function redo() {
    const snap = redoStack.current.pop()
    if (!snap) return
    undoStack.current.push({ body, cursor })
    setAnchor(null)
    setCursor(snap.cursor)
    const restored = snap.body.split('\n')
    goal.current = visualColumn(restored[snap.cursor.line] ?? '', snap.cursor.column, columns)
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

  function moveTo(point: Point, shift: boolean, keepGoal = false) {
    const next = clampPoint(point, lines)
    if (shift) setAnchor((current) => current ?? cursor)
    else setAnchor(null)
    setCursor(next)
    if (!keepGoal) goal.current = visualColumn(lines[next.line] ?? '', next.column, columns)
    reveal(next.line, next.column)
  }

  function moveVertical(delta: number, shift: boolean) {
    if (lines.length === 0 || delta === 0) return
    const step = delta < 0 ? -1 : 1
    let left = Math.abs(delta)
    let line = cursor.line
    let row = rowIndex(lines[line] ?? '', cursor.column, columns)
    while (left > 0) {
      const count = rowStarts(lines[line] ?? '', columns).length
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
      row = step > 0 ? 0 : rowStarts(lines[line] ?? '', columns).length - 1
      left -= 1
    }
    moveTo({ line, column: columnOnRow(lines[line] ?? '', row, goal.current, columns) }, shift, true)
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
      return { line, column: columnOnRow(lines[line] ?? '', row, 10_000, columns) }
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
    goal.current = visualColumn(heading, heading.length, columns)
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
    setAnchor(null)
    setCursor({ line: last, column })
    goal.current = visualColumn(lines[last] ?? '', column, columns)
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
    setAnchor({ line, column: Math.max(0, match.start - origin) })
    setCursor({ line, column })
    goal.current = visualColumn(lines[line] ?? '', column, columns)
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
        <LogPreview
          source={sourceText}
          matches={found.matches}
          active={active}
          initialScroll={previewStart}
          jump={previewJump}
          endJump={previewEnd}
          onReleaseEnd={() => setPreviewEnd(null)}
          onScroll={(node) => {
            place.current.preview = node.scrollTop
            place.current.mode = 'preview'
            markPreviewEdge(node)
            rememberSoon()
          }}
        />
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
            goal.current = visualColumn(lines[point.line] ?? '', point.column, columns)
            imeRef.current?.focus({ preventScroll: true })
            const move = (ev: MouseEvent) => {
              const next = pointFromEvent(ev)
              setCursor(next)
              goal.current = visualColumn(lines[next.line] ?? '', next.column, columns)
            }
            const up = () => {
              window.removeEventListener('mousemove', move)
              window.removeEventListener('mouseup', up)
            }
            window.addEventListener('mousemove', move)
            window.addEventListener('mouseup', up)
          }}
        >
          <div className="log-sheet" style={{ height: layout.total + Math.max(0, viewHeight - LINE) }}>
            {Array.from({ length: Math.max(0, end - start) }, (_, slot) => {
              const index = start + slot
              const text = lines[index] ?? ''
              const origin = offsets[index] ?? 0
              return (
                <div key={index} className={selection && index > selection.start.line && index < selection.end.line ? 'log-row chosen' : 'log-row'} data-line={index} style={{ top: layout.tops[index] ?? 0, height: (layout.rows[index] ?? 1) * LINE }}>
                  <span className={index === cursor.line ? 'log-no current' : 'log-no'} style={{ width: gutter, transform: `translateX(${scrollLeft}px)` }}>
                    {index + 1}
                  </span>
                  <span className="log-cell">{paintLine(text, lineDecor(text, origin, found.matches, active, selection, index), colors.length === lines.length ? colors[index] : undefined)}</span>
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
                  if (composing.current || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  const plain = shift || selectedRange()
                  const edit = plain ? null : listEnterEdit(lines, cursor.line, cursor.column, event.ctrlKey ? (lines[cursor.line]?.length ?? cursor.column) : cursor.column)
                  if (edit) commit(edit.text, edit.caret)
                  else if (event.ctrlKey && !shift && !selectedRange()) {
                    const next = lines.slice()
                    next.splice(cursor.line + 1, 0, '')
                    commit(next.join('\n'), { line: cursor.line + 1, column: 0 })
                  } else insertText('\n')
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
                  const edit = selectedRange() ? null : listBackspaceEdit(lines, cursor.line, cursor.column)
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
                  const text = lines[cursor.line] ?? ''
                  const starts = rowStarts(text, columns)
                  const row = rowIndex(text, cursor.column, columns)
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
      )}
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

function wrapColumns(frame: HTMLElement, gutter: number): number {
  const style = getComputedStyle(frame)
  const pad = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
  const probe = document.createElement('span')
  probe.textContent = '0000000000'
  probe.style.cssText = 'position:absolute;left:-9999px;visibility:hidden;white-space:pre;font:inherit'
  frame.appendChild(probe)
  const half = probe.getBoundingClientRect().width / 10 || 7.5
  probe.remove()
  const inner = frame.clientWidth - pad - gutter - CELL_PAD
  if (half <= 0 || inner <= 0) return 1
  return Math.max(1, Math.floor(inner / half))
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

function previewContentEnd(node: HTMLElement) {
  const padTop = Number.parseFloat(getComputedStyle(node).paddingTop) || 0
  const raw = node.querySelector('.log-preview-inner')?.getAttribute('data-total')
  const content = Number(raw)
  if (!Number.isFinite(content)) return 0
  return Math.max(0, padTop + content - node.clientHeight)
}

function LogPreview({
  source,
  matches,
  active,
  initialScroll,
  jump,
  endJump,
  onReleaseEnd,
  onScroll,
}: {
  source: string
  matches: Match[]
  active: number
  initialScroll: number
  jump: { id: number; line: number } | null
  endJump: { id: number } | null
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
  }, [scroll, view, source, matches, active])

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
  | { kind: 'text' | 'code' | 'strong' | 'em' | 'strike'; text: string; start: number }
  | { kind: 'link'; text: string; href: string; start: number }

function renderInline(text: string, start: number, matches: Match[], active: number): ReactNode {
  return tokenizeInline(text, start).map((token, index) => {
    if (token.kind === 'code') return <code key={index}>{markPlain(token.text, token.start, matches, active)}</code>
    if (token.kind === 'strong') return <strong key={index}>{renderInline(token.text, token.start, matches, active)}</strong>
    if (token.kind === 'em') return <em key={index}>{renderInline(token.text, token.start, matches, active)}</em>
    if (token.kind === 'strike') return <del key={index}>{renderInline(token.text, token.start, matches, active)}</del>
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
    while (next < text.length && text[next] !== '`' && text[next] !== '[' && text[next] !== '*' && text[next] !== '_' && text[next] !== '~') next += 1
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
