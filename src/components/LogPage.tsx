import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { markdownHeadings, todayISO, type MarkdownHeading } from '../domain'

type LogPageProps = {
  body: string
  onChange: (body: string) => void
}

type Match = { start: number; end: number; line: number }

export function LogPage({ body, onChange }: LogPageProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const gutterRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<HTMLPreElement>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const crumbsRef = useRef<HTMLElement>(null)
  const pendingLine = useRef<number | null>(null)
  const caret = useRef<number | null>(null)
  const revealSearch = useRef(false)
  const [cursorLine, setCursorLine] = useState(0)
  const [preview, setPreview] = useState(false)
  const [openLine, setOpenLine] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [regex, setRegex] = useState(false)
  const [sensitive, setSensitive] = useState(false)
  const [active, setActive] = useState(0)
  const headings = markdownHeadings(body)
  const path = headingPath(headings, cursorLine)
  const lines = body.split('\n')
  const found = useMemo(() => collectMatches(body, query, regex, sensitive), [body, query, regex, sensitive])

  useEffect(() => {
    if (pendingLine.current != null) {
      const line = pendingLine.current
      pendingLine.current = null
      if (!preview) revealLine(inputRef.current, line)
      syncScroll()
      return
    }
    const input = inputRef.current
    if (caret.current == null || !input || preview) return
    const pos = caret.current
    caret.current = null
    input.setSelectionRange(pos, pos)
  }, [body, preview])

  useEffect(() => {
    if (!revealSearch.current) return
    revealSearch.current = false
    const match = found.matches[active]
    if (!match) return
    if (preview) {
      document.querySelector('.log-preview [data-find-current]')?.scrollIntoView({ block: 'center' })
      return
    }
    showMatch(inputRef.current, match)
    syncScroll()
  }, [active, found, preview, query, regex, sensitive])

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
        event.preventDefault()
        findRef.current?.focus()
        findRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function syncScroll() {
    const input = inputRef.current
    if (!input) return
    if (gutterRef.current) gutterRef.current.scrollTop = input.scrollTop
    if (highlightRef.current) {
      highlightRef.current.scrollTop = input.scrollTop
      highlightRef.current.scrollLeft = input.scrollLeft
    }
  }

  function syncCursor(input: HTMLTextAreaElement) {
    setCursorLine(input.value.slice(0, input.selectionStart).split('\n').length - 1)
  }

  function jump(line: number) {
    setOpenLine(null)
    setCursorLine(line)
    if (preview) {
      document.getElementById(`log-line-${line}`)?.scrollIntoView({ block: 'center' })
      return
    }
    revealLine(inputRef.current, line)
    syncScroll()
  }

  function addToday() {
    const heading = `# ${todayISO()}`
    const line = body.split('\n').findIndex((item) => item.trim() === heading)
    if (line >= 0) {
      jump(line)
      return
    }
    pendingLine.current = 0
    const rest = body.replace(/^\n+/, '')
    onChange(rest ? `${heading}\n\n${rest}` : `${heading}\n\n`)
  }

  function armSearch(nextQuery: string, nextRegex: boolean, nextSensitive: boolean) {
    const next = collectMatches(body, nextQuery, nextRegex, nextSensitive)
    revealSearch.current = true
    setQuery(nextQuery)
    setRegex(nextRegex)
    setSensitive(nextSensitive)
    setActive(0)
    if (next.matches[0]) setCursorLine(next.matches[0].line)
  }

  function stepMatch(delta: number) {
    if (found.matches.length === 0) return
    const next = (active + delta + found.matches.length) % found.matches.length
    revealSearch.current = true
    setActive(next)
    setCursorLine(found.matches[next].line)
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
              if (query) revealSearch.current = true
              setPreview((value) => !value)
            }}
          >
            <span className="log-dot" />
          </button>
        </div>
      </div>
      {preview ? (
        <LogPreview source={body} matches={found.matches} active={active} />
      ) : (
        <div className="log-code">
          <div className="log-gutter" ref={gutterRef} aria-hidden="true">
            {lines.map((_, index) => (
              <span key={index} className={index === cursorLine ? 'log-no current' : 'log-no'}>
                {index + 1}
              </span>
            ))}
          </div>
          <div className="log-editor">
            <pre className="log-highlight" ref={highlightRef} aria-hidden="true">
              {highlightText(body, found.matches, active)}
            </pre>
            <textarea
              ref={inputRef}
              className="log-input"
              aria-label="日志正文"
              spellCheck={false}
              wrap="off"
              value={body}
              onChange={(event) => {
                onChange(event.target.value)
                syncCursor(event.target)
              }}
              onScroll={syncScroll}
              onKeyUp={(event) => syncCursor(event.currentTarget)}
              onClick={(event) => syncCursor(event.currentTarget)}
              onKeyDown={(event) => {
                if (event.key !== 'Tab') return
                event.preventDefault()
                const input = event.currentTarget
                const start = input.selectionStart
                const end = input.selectionEnd
                caret.current = start + 1
                onChange(`${body.slice(0, start)}\t${body.slice(end)}`)
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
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

function highlightText(body: string, matches: Match[], active: number): ReactNode {
  if (matches.length === 0) return body
  const nodes: ReactNode[] = []
  let cursor = 0
  matches.forEach((match, index) => {
    if (match.start < cursor) return
    if (match.start > cursor) nodes.push(body.slice(cursor, match.start))
    nodes.push(
      <mark key={index} className={index === active ? 'log-mark current' : 'log-mark'}>
        {body.slice(match.start, match.end)}
      </mark>,
    )
    cursor = match.end
  })
  if (cursor < body.length) nodes.push(body.slice(cursor))
  return nodes
}

function showMatch(input: HTMLTextAreaElement | null, match: Match) {
  if (!input) return
  input.setSelectionRange(match.start, match.end)
  const style = getComputedStyle(input)
  const lineHeight = Number.parseFloat(style.lineHeight)
  const padding = Number.parseFloat(style.paddingTop)
  if (Number.isFinite(lineHeight)) input.scrollTop = Math.max(0, padding + match.line * lineHeight - input.clientHeight / 3)
}

function revealLine(input: HTMLTextAreaElement | null, line: number) {
  if (!input) return
  const lines = input.value.split('\n')
  const safe = Math.max(0, Math.min(line, Math.max(lines.length - 1, 0)))
  let offset = 0
  for (let index = 0; index < safe; index += 1) offset += lines[index].length + 1
  input.focus()
  input.setSelectionRange(offset, offset + lines[safe].length)
  const style = getComputedStyle(input)
  const lineHeight = Number.parseFloat(style.lineHeight)
  const padding = Number.parseFloat(style.paddingTop)
  if (Number.isFinite(lineHeight)) input.scrollTop = Math.max(0, padding + safe * lineHeight - input.clientHeight / 3)
}

type Part = { text: string; start: number }
type Block =
  | { kind: 'heading'; level: number; text: string; line: number; start: number }
  | { kind: 'code'; text: string; line: number; start: number }
  | { kind: 'quote'; line: number; parts: Part[] }
  | { kind: 'list'; ordered: boolean; line: number; items: { text: string; line: number; start: number; checked?: boolean }[] }
  | { kind: 'hr'; line: number }
  | { kind: 'p'; line: number; parts: Part[] }

function LogPreview({ source, matches, active }: { source: string; matches: Match[]; active: number }) {
  const blocks = parseBlocks(source)
  return (
    <article className="log-preview markdown">
      <div className="log-preview-inner">
        {blocks.map((block) => {
          const id = `log-line-${block.line}`
          if (block.kind === 'heading') {
            const Tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
            return (
              <Tag key={id} id={id}>
                {renderInline(block.text, block.start, matches, active)}
              </Tag>
            )
          }
          if (block.kind === 'code') {
            return (
              <pre key={id} id={id}>
                <code>{markPlain(block.text, block.start, matches, active)}</code>
              </pre>
            )
          }
          if (block.kind === 'quote') {
            return (
              <blockquote key={id} id={id}>
                {joinParts(block.parts, matches, active)}
              </blockquote>
            )
          }
          if (block.kind === 'hr') return <hr key={id} id={id} />
          if (block.kind === 'list') {
            const Tag = block.ordered ? 'ol' : 'ul'
            return (
              <Tag key={id}>
                {block.items.map((item) => (
                  <li key={item.line} id={`log-line-${item.line}`} className={item.checked == null ? undefined : 'task'}>
                    {item.checked == null ? null : <input type="checkbox" disabled checked={item.checked} aria-label="完成" />}
                    {renderInline(item.text, item.start, matches, active)}
                  </li>
                ))}
              </Tag>
            )
          }
          return (
            <p key={id} id={id}>
              {joinParts(block.parts, matches, active)}
            </p>
          )
        })}
      </div>
    </article>
  )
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
      const startLine = index
      index += 1
      const code: string[] = []
      while (index < lines.length && !lines[index].startsWith(marker)) {
        code.push(lines[index])
        index += 1
      }
      const codeStart = startLine + 1 < offsets.length ? offsets[startLine + 1] : offsets[startLine] + line.length + 1
      if (index < lines.length) index += 1
      blocks.push({ kind: 'code', text: code.join('\n'), line: startLine, start: codeStart })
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
      while (index < lines.length && /^(\s*)([-*+]|\d+\.)\s+/.test(lines[index]) && /^\s*\d+\./.test(lines[index]) === ordered) {
        const item = /^(\s*)([-*+]|\d+\.)\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(lines[index])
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
