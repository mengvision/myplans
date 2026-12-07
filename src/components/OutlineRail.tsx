import { useEffect, useRef, useState } from 'react'
import { markdownHeadings } from '../domain'

type OutlineItem = {
  key: string
  level: number
  text: string
  line: number
  el: HTMLElement | null
}

type OutlineRailProps = {
  root: HTMLElement
  source: boolean
}

export function OutlineRail({ root, source }: OutlineRailProps) {
  const [items, setItems] = useState<OutlineItem[]>([])
  const [active, setActive] = useState(0)
  const [near, setNear] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const holdRef = useRef<number | null>(null)
  const jumpLockRef = useRef(0)

  useEffect(() => {
    const scroller = root.querySelector('.page-scroll')
    if (!(scroller instanceof HTMLElement)) return
    let frame = 0
    let follow: 'scroll' | 'caret' = 'scroll'

    const pull = () => {
      const next = source ? sourceItems(root) : previewItems(root)
      let index = 0
      if (next.length > 0) {
        const held = holdRef.current
        if (held != null && held >= 0 && held < next.length) index = held
        else if (source) index = sourceActive(root, next)
        else if (follow === 'caret') index = caretActive(root, next) ?? previewActive(scroller, next)
        else index = previewActive(scroller, next)
      }
      setItems((current) => (sameItems(current, next) ? current : next))
      setActive((current) => (current === index ? current : index))
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(pull)
    }
    const onScroll = () => {
      if (performance.now() < jumpLockRef.current) return
      holdRef.current = null
      follow = 'scroll'
      schedule()
    }
    const release = () => {
      holdRef.current = null
      follow = 'scroll'
      schedule()
    }
    const onSelect = () => {
      if (source) {
        const area = root.querySelector('.typora-source')
        if (area instanceof HTMLTextAreaElement && document.activeElement === area) {
          holdRef.current = null
          schedule()
        }
        return
      }
      const prose = root.querySelector('.ProseMirror')
      const node = document.getSelection()?.anchorNode
      if (!(prose instanceof HTMLElement) || !node || !prose.contains(node)) return
      if (document.activeElement !== prose && !prose.contains(document.activeElement)) return
      holdRef.current = null
      follow = 'caret'
      schedule()
    }

    schedule()
    document.addEventListener('selectionchange', onSelect)
    scroller.addEventListener('scroll', onScroll, { passive: true })
    scroller.addEventListener('wheel', release, { passive: true })
    scroller.addEventListener('touchmove', release, { passive: true })
    const area = root.querySelector('.typora-source')
    if (area instanceof HTMLTextAreaElement) area.addEventListener('input', schedule)
    const observer = new MutationObserver(schedule)
    if (!source) observer.observe(scroller, { childList: true, subtree: true, characterData: true })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      scroller.removeEventListener('scroll', onScroll)
      scroller.removeEventListener('wheel', release)
      scroller.removeEventListener('touchmove', release)
      document.removeEventListener('selectionchange', onSelect)
      if (area instanceof HTMLTextAreaElement) area.removeEventListener('input', schedule)
    }
  }, [root, source])

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const current = list.querySelector<HTMLElement>('[aria-current="true"]')
    if (!current) return
    const top = current.offsetTop
    const bottom = top + current.offsetHeight
    if (top < list.scrollTop) list.scrollTop = top
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
  }, [active, items])

  if (items.length === 0) return null
  const deepest = items.reduce((max, item) => Math.max(max, item.level), 1)

  function jump(item: OutlineItem) {
    const scroller = root.querySelector('.page-scroll')
    if (!(scroller instanceof HTMLElement)) return
    const index = items.findIndex((entry) => entry.key === item.key && entry.line === item.line)
    if (index >= 0) {
      holdRef.current = index
      jumpLockRef.current = performance.now() + 400
      setActive(index)
    }
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    if (item.el) {
      const top = item.el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      scroller.scrollTo({ top: Math.max(0, top - 8), behavior })
      placeCaret(item.el)
      return
    }
    const area = root.querySelector('.typora-source')
    if (!(area instanceof HTMLTextAreaElement)) return
    const lines = area.value.split('\n')
    let pos = 0
    for (let index = 0; index < item.line && index < lines.length; index += 1) pos += lines[index].length + 1
    area.focus()
    area.setSelectionRange(pos, pos)
    const lineHeight = Number.parseFloat(getComputedStyle(area).lineHeight) || 28
    const top = area.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop + item.line * lineHeight
    scroller.scrollTo({ top: Math.max(0, top - 8), behavior })
  }

  return (
    <nav className={near ? 'outline-rail is-near' : 'outline-rail'} aria-label="标题">
      <div
        ref={listRef}
        className="outline-list"
        onMouseEnter={() => setNear(true)}
        onMouseLeave={() => setNear(false)}
      >
        {items.map((item, index) => (
          <button
            key={item.key}
            type="button"
            className="outline-item"
            data-level={item.level}
            style={{ paddingRight: (deepest - item.level) * 10 }}
            aria-current={index === active ? 'true' : undefined}
            aria-label={item.text}
            onClick={() => jump(item)}
          >
            <span className="outline-label" aria-hidden="true">
              {item.text}
            </span>
            <span className="outline-dash" />
          </button>
        ))}
      </div>
    </nav>
  )
}

function placeCaret(el: HTMLElement) {
  const prose = el.closest('.ProseMirror')
  if (prose instanceof HTMLElement) prose.focus()
  const selection = window.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.selectNodeContents(el)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
}

function previewItems(root: HTMLElement): OutlineItem[] {
  const prose = root.querySelector('.ProseMirror')
  if (!(prose instanceof HTMLElement)) return []
  return [...prose.querySelectorAll('h1, h2, h3, h4, h5, h6')].flatMap((node, index) => {
    if (!(node instanceof HTMLElement)) return []
    const level = Number(node.tagName.slice(1))
    if (level < 1 || level > 3) return []
    return [{ key: `h-${index}`, level, text: headingText(node), line: index, el: node }]
  })
}

function caretActive(root: HTMLElement, items: OutlineItem[]): number | null {
  const prose = root.querySelector('.ProseMirror')
  const node = document.getSelection()?.anchorNode
  if (!(prose instanceof HTMLElement) || !node || !prose.contains(node)) return null
  let active: number | null = null
  items.forEach((item, index) => {
    const el = item.el
    if (!el) return
    const after = (el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    if (el.contains(node) || after) active = index
  })
  return active
}

function previewActive(scroller: HTMLElement, items: OutlineItem[]): number {
  const frame = scroller.getBoundingClientRect()
  const edge = frame.top + Math.min(Math.max(frame.height * 0.42, 120), 280)
  let active = 0
  items.forEach((item, index) => {
    if (item.el && item.el.getBoundingClientRect().top <= edge) active = index
  })
  return active
}

function sourceItems(root: HTMLElement): OutlineItem[] {
  const area = root.querySelector('.typora-source')
  if (!(area instanceof HTMLTextAreaElement)) return []
  return markdownHeadings(area.value).flatMap((heading) => {
    if (heading.level < 1 || heading.level > 3) return []
    return [{
      key: `s-${heading.line}`,
      level: heading.level,
      text: heading.text || '空标题',
      line: heading.line,
      el: null,
    }]
  })
}

function sourceActive(root: HTMLElement, items: OutlineItem[]): number {
  const area = root.querySelector('.typora-source')
  if (!(area instanceof HTMLTextAreaElement) || items.length === 0) return 0
  const line = area.value.slice(0, area.selectionStart).split('\n').length - 1
  let active = 0
  items.forEach((item, index) => {
    if (item.line <= line) active = index
  })
  return active
}

function headingText(el: HTMLElement): string {
  let text = ''
  el.childNodes.forEach((node) => {
    if (node instanceof HTMLElement && node.classList.contains('md-mark')) return
    text += node.textContent ?? ''
  })
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean || '空标题'
}

function sameItems(current: OutlineItem[], next: OutlineItem[]): boolean {
  if (current.length !== next.length) return false
  return current.every((item, index) => {
    const other = next[index]
    return item.level === other.level && item.text === other.text && item.line === other.line && item.el === other.el
  })
}
