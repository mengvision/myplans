import { useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { displayTitle, formatDue, type Task } from '../domain'

type CardView = 'full' | 'title'

const VIEW_KEY = 'anye.draft.views'
const papers = ['#fffdf8', '#fbf6ea', '#f4efe4', '#f7f3ea', '#eef3ee', '#f8f1ea']

type DraftBoardProps = {
  drafts: Task[]
  flow: 'row' | 'column'
  citedIds: ReadonlySet<string>
  onOpen: (id: string) => void
  onCreate: () => void
}

export function DraftBoard({ drafts, flow, citedIds, onOpen, onCreate }: DraftBoardProps) {
  const [views, setViews] = useState<Record<string, CardView>>(readViews)

  function setView(id: string, view: CardView) {
    setViews((current) => {
      const next = { ...current, [id]: view }
      try {
        localStorage.setItem(VIEW_KEY, JSON.stringify(next))
      } catch {
        return next
      }
      return next
    })
  }

  if (drafts.length === 0) {
    return (
      <div className="draft-scroll">
        <div className="empty">
          <h2>草稿本还是空的</h2>
          <p>新开一页，卡片会按字数自己张开。</p>
          <button type="button" className="btn primary" onClick={onCreate}>
            新开一页
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="draft-scroll">
      <ul className={flow === 'column' ? 'draft-wall is-column' : 'draft-wall is-row'}>
        {drafts.map((draft) => {
          const title = displayTitle(draft) || '未命名'
          const mode = views[draft.id] ?? 'full'
          const seed = mix(draft.id)
          return (
            <li
              key={draft.id}
              className={cardClass(mode, seed)}
              style={{ '--tilt': `${tiltOf(seed)}deg`, '--paper': papers[seed % papers.length] } as CSSProperties}
              onClick={(event) => {
                event.stopPropagation()
                openCard(event, () => onOpen(draft.id))
              }}
            >
              <div className="draft-switch" role="group" aria-label={`${title}的视图`}>
                <button type="button" aria-pressed={mode === 'full'} onClick={() => setView(draft.id, 'full')}>
                  全文
                </button>
                <button type="button" aria-pressed={mode === 'title'} onClick={() => setView(draft.id, 'title')}>
                  标题
                </button>
              </div>
              <button type="button" className="draft-open" aria-label={`打开${title}`}>
                <span className="draft-date">
                  {draft.due ? formatDue(draft.due) : '未标日期'}
                  {citedIds.has(draft.id) && <span className="draft-cited"> · 被引用</span>}
                </span>
                <span className="draft-title">{title}</span>
              </button>
              {mode === 'full' && draft.body.trim() !== '' && <div className="markdown draft-copy">{draftBlocks(draft.body)}</div>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function openCard(event: MouseEvent<HTMLElement>, open: () => void) {
  const target = event.target
  if (!(target instanceof Element)) return
  if (target.closest('.draft-switch')) return
  const selected = window.getSelection()
  if (selected && !selected.isCollapsed && event.currentTarget.contains(selected.anchorNode)) return
  open()
}

function cardClass(mode: CardView, seed: number): string {
  const tape = seed % 5 === 0 ? ' has-tape' : ''
  return mode === 'title' ? `draft-card is-title${tape}` : `draft-card is-full${tape}`
}

function mix(id: string): number {
  let n = 0
  for (let index = 0; index < id.length; index += 1) n = (n * 33 + id.charCodeAt(index)) >>> 0
  return n
}

function tiltOf(seed: number): number {
  return ((seed % 13) - 6) * 0.22
}

function readViews(): Record<string, CardView> {
  try {
    const raw = localStorage.getItem(VIEW_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const views: Record<string, CardView> = {}
    for (const [id, value] of Object.entries(parsed)) {
      if (value === 'full' || value === 'title') views[id] = value
    }
    return views
  } catch {
    return {}
  }
}

function draftBlocks(source: string): ReactNode[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const nodes: ReactNode[] = []
  let index = 0
  let key = 0
  while (index < lines.length) {
    const line = lines[index] ?? ''
    if (line.trim() === '') {
      index += 1
      continue
    }
    if (/^\s*(```|~~~)/.test(line)) {
      const fence = line.trim().startsWith('~~~') ? '~~~' : '```'
      const buf: string[] = []
      index += 1
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith(fence)) {
        buf.push(lines[index] ?? '')
        index += 1
      }
      if (index < lines.length) index += 1
      nodes.push(
        <pre key={key}>
          <code>{buf.join('\n')}</code>
        </pre>,
      )
      key += 1
      continue
    }
    if (isTableStart(lines, index)) {
      const header = splitRow(line)
      index += 2
      const rows: string[][] = []
      while (index < lines.length && (lines[index] ?? '').includes('|') && (lines[index] ?? '').trim() !== '') {
        rows.push(splitRow(lines[index] ?? ''))
        index += 1
      }
      nodes.push(
        <table key={key}>
          <thead>
            <tr>
              {header.map((cell, cellIndex) => (
                <th key={cellIndex}>{inline(cell, `h${key}-${cellIndex}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex}>{inline(cell, `c${key}-${rowIndex}-${cellIndex}`)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      )
      key += 1
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      nodes.push(<hr key={key} />)
      key += 1
      index += 1
      continue
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line.trim())
    if (heading) {
      nodes.push(
        <DraftHeading key={key} level={heading[1].length}>
          {inline(heading[2], `d${key}`)}
        </DraftHeading>,
      )
      key += 1
      index += 1
      continue
    }
    if (/^\s*>/.test(line)) {
      const buf: string[] = []
      while (index < lines.length && /^\s*>/.test(lines[index] ?? '')) {
        buf.push((lines[index] ?? '').replace(/^\s*>\s?/, ''))
        index += 1
      }
      nodes.push(<blockquote key={key}>{inline(buf.join(' '), `q${key}`)}</blockquote>)
      key += 1
      continue
    }
    if (isList(line)) {
      const ordered = isOrdered(line)
      const tasks = isTaskLine(line)
      const items: ReactNode[] = []
      while (
        index < lines.length &&
        isList(lines[index] ?? '') &&
        isOrdered(lines[index] ?? '') === ordered &&
        isTaskLine(lines[index] ?? '') === tasks
      ) {
        const text = (lines[index] ?? '').replace(/^\s*([-*+]|\d+[.)])\s+/, '')
        const task = /^\[([ xX])]\s+/.exec(text)
        if (task) {
          items.push(
            <li key={items.length}>
              <input type="checkbox" checked={task[1].toLowerCase() === 'x'} readOnly tabIndex={-1} />
              {inline(text.slice(task[0].length), `li${key}-${items.length}`)}
            </li>,
          )
        } else {
          items.push(<li key={items.length}>{inline(text, `li${key}-${items.length}`)}</li>)
        }
        index += 1
      }
      nodes.push(ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>)
      key += 1
      continue
    }
    const buf = [line]
    index += 1
    while (index < lines.length && (lines[index] ?? '').trim() !== '' && !startsBlock(lines[index] ?? '') && !isTableStart(lines, index)) {
      buf.push(lines[index] ?? '')
      index += 1
    }
    nodes.push(<p key={key}>{inline(buf.join(' '), `p${key}`)}</p>)
    key += 1
  }
  return nodes
}

function DraftHeading({ level, children }: { level: number; children: ReactNode }) {
  if (level === 1) return <h1>{children}</h1>
  if (level === 2) return <h2>{children}</h2>
  if (level === 3) return <h3>{children}</h3>
  if (level === 4) return <h4>{children}</h4>
  if (level === 5) return <h5>{children}</h5>
  return <h6>{children}</h6>
}

function startsBlock(line: string): boolean {
  const trimmed = line.trim()
  if (/^(```|~~~)/.test(trimmed)) return true
  if (/^(#{1,6})\s+/.test(trimmed)) return true
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true
  if (trimmed.startsWith('>')) return true
  return isList(trimmed)
}

function isList(line: string): boolean {
  return /^\s*([-*+]|\d+[.)])\s+/.test(line)
}

function isTaskLine(line: string): boolean {
  return /^\[([ xX])]\s+/.test(line.replace(/^\s*([-*+]|\d+[.)])\s+/, ''))
}

function isOrdered(line: string): boolean {
  return /^\s*\d+[.)]\s+/.test(line)
}

function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index]
  const next = lines[index + 1]
  if (!line || !next || !line.includes('|')) return false
  return isSep(next)
}

function isSep(line: string): boolean {
  const cells = splitRow(line)
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))
}

function splitRow(line: string): string[] {
  let raw = line.trim()
  if (raw.startsWith('|')) raw = raw.slice(1)
  if (raw.endsWith('|')) raw = raw.slice(0, -1)
  return raw.split('|').map((cell) => cell.trim())
}

function inline(text: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let index = 0
  let serial = 0
  while (index < text.length) {
    if (text.startsWith('**', index)) {
      const end = text.indexOf('**', index + 2)
      if (end > index + 2) {
        nodes.push(<strong key={`${keyBase}-${serial}`}>{text.slice(index + 2, end)}</strong>)
        serial += 1
        index = end + 2
        continue
      }
    }
    if (text.startsWith('~~', index)) {
      const end = text.indexOf('~~', index + 2)
      if (end > index + 2) {
        nodes.push(<del key={`${keyBase}-${serial}`}>{text.slice(index + 2, end)}</del>)
        serial += 1
        index = end + 2
        continue
      }
    }
    if (text[index] === '`') {
      const end = text.indexOf('`', index + 1)
      if (end > index + 1) {
        nodes.push(<code key={`${keyBase}-${serial}`}>{text.slice(index + 1, end)}</code>)
        serial += 1
        index = end + 1
        continue
      }
    }
    if (text[index] === '!' && text[index + 1] === '[') {
      const taken = takeLink(text, index + 1)
      if (taken) {
        nodes.push(<span key={`${keyBase}-${serial}`}>{taken.label}</span>)
        serial += 1
        index = taken.end
        continue
      }
    }
    if (text[index] === '[') {
      const taken = takeLink(text, index)
      if (taken) {
        nodes.push(<span key={`${keyBase}-${serial}`}>{taken.label}</span>)
        serial += 1
        index = taken.end
        continue
      }
    }
    if (text[index] === '*' && text[index + 1] !== '*') {
      const end = text.indexOf('*', index + 1)
      if (end > index + 1 && text[end + 1] !== '*') {
        nodes.push(<em key={`${keyBase}-${serial}`}>{text.slice(index + 1, end)}</em>)
        serial += 1
        index = end + 1
        continue
      }
    }
    const next = nextMark(text, index)
    if (next === index) {
      nodes.push(text[index] ?? '')
      index += 1
      continue
    }
    nodes.push(text.slice(index, next))
    index = next
  }
  return nodes
}

function takeLink(text: string, index: number): { label: string; end: number } | null {
  const close = text.indexOf(']', index + 1)
  if (close <= index + 1 || text[close + 1] !== '(') return null
  const end = text.indexOf(')', close + 2)
  if (end <= close + 2) return null
  return { label: text.slice(index + 1, close), end: end + 1 }
}

function nextMark(text: string, from: number): number {
  const marks = ['**', '~~', '`', '![', '[', '*']
  let at = text.length
  for (const mark of marks) {
    const found = text.indexOf(mark, from)
    if (found >= from && found < at) at = found
  }
  return at
}
