import { useEffect, useState } from 'react'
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

const HEADING_GAP = 8

export function OutlineRail({ root, source }: OutlineRailProps) {
  const [items, setItems] = useState<OutlineItem[]>([])
  const [near, setNear] = useState(false)

  useEffect(() => {
    let frame = 0
    const pull = () => {
      const next = source ? sourceItems(root) : previewItems(root)
      setItems((current) => (sameItems(current, next) ? current : next))
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(pull)
    }

    schedule()
    const area = root.querySelector('.typora-source')
    if (area instanceof HTMLTextAreaElement) area.addEventListener('input', schedule)
    const observer = new MutationObserver(schedule)
    if (!source) {
      const scroller = root.querySelector('.page-scroll')
      if (scroller instanceof HTMLElement) observer.observe(scroller, { childList: true, subtree: true, characterData: true })
    }
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      if (area instanceof HTMLTextAreaElement) area.removeEventListener('input', schedule)
    }
  }, [root, source])

  if (items.length === 0) return null
  const deepest = items.reduce((max, item) => Math.max(max, item.level), 1)

  function jump(item: OutlineItem) {
    const scroller = root.querySelector('.page-scroll')
    if (!(scroller instanceof HTMLElement)) return
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    if (item.el) {
      const gap = scrollGap(item.el)
      const top = item.el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - gap
      scroller.scrollTo({ top: Math.max(0, top), behavior })
      return
    }
    const area = root.querySelector('.typora-source')
    if (!(area instanceof HTMLTextAreaElement)) return
    const paddingTop = Number.parseFloat(getComputedStyle(area).paddingTop) || 0
    const y = wrappedLineTop(area, item.line)
    const areaContentTop = area.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    const maxArea = Math.max(0, area.scrollHeight - area.clientHeight)
    const nextArea = Math.max(0, Math.min(maxArea, y + paddingTop - HEADING_GAP))
    const lineContentY = areaContentTop + paddingTop + y - nextArea
    area.scrollTo({ top: nextArea, behavior })
    scroller.scrollTo({ top: Math.max(0, lineContentY - HEADING_GAP), behavior })
  }

  return (
    <nav className={near ? 'outline-rail is-near' : 'outline-rail'} aria-label="标题">
      <div className="outline-list" onMouseEnter={() => setNear(true)} onMouseLeave={() => setNear(false)}>
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            className="outline-item"
            data-level={item.level}
            style={{ paddingRight: (deepest - item.level) * 10 }}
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

function scrollGap(el: HTMLElement): number {
  const gap = Number.parseFloat(getComputedStyle(el).scrollMarginTop)
  return Number.isFinite(gap) ? gap : HEADING_GAP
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

function headingText(el: HTMLElement): string {
  let text = ''
  el.childNodes.forEach((node) => {
    if (node instanceof HTMLElement && node.classList.contains('md-mark')) return
    text += node.textContent ?? ''
  })
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean || '空标题'
}

function wrappedLineTop(area: HTMLTextAreaElement, line: number): number {
  const style = getComputedStyle(area)
  const probe = document.createElement('div')
  probe.style.position = 'absolute'
  probe.style.visibility = 'hidden'
  probe.style.left = '0'
  probe.style.top = '0'
  probe.style.whiteSpace = 'pre-wrap'
  probe.style.overflowWrap = 'break-word'
  probe.style.width = `${area.clientWidth}px`
  probe.style.fontFamily = style.fontFamily
  probe.style.fontSize = style.fontSize
  probe.style.fontWeight = style.fontWeight
  probe.style.fontStyle = style.fontStyle
  probe.style.letterSpacing = style.letterSpacing
  probe.style.lineHeight = style.lineHeight
  probe.style.padding = '0'
  document.body.appendChild(probe)
  const lines = area.value.split('\n')
  let y = 0
  const end = Math.min(line, lines.length)
  for (let index = 0; index < end; index += 1) {
    probe.textContent = lines[index].length > 0 ? lines[index] : ' '
    y += probe.getBoundingClientRect().height
  }
  probe.remove()
  return y
}

function sameItems(current: OutlineItem[], next: OutlineItem[]): boolean {
  if (current.length !== next.length) return false
  return current.every((item, index) => {
    const other = next[index]
    return item.level === other.level && item.text === other.text && item.line === other.line && item.el === other.el
  })
}
