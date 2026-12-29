import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Crepe } from '@milkdown/crepe'
import { editorViewCtx, serializerCtx } from '@milkdown/kit/core'
import type { Ctx } from '@milkdown/kit/ctx'
import { insert, replaceAll } from '@milkdown/kit/utils'
import { Milkdown, MilkdownProvider, useEditor } from '@milkdown/react'
import '@milkdown/crepe/theme/common/style.css'
import '@milkdown/crepe/theme/classic.css'
import '../codeBlock.css'
import { codeMirrorTheme, useCodeStyle } from '../codeStyle'
import { matchPageChoices, pageIdFromHref, pageLink, pageSlash } from '../pageRef'
import { captureClipboard, pastedText } from '../pasteSource'
import { tableMarkdownFromCapture } from '../pasteTable'
import { markdownSlash } from './markdownSlash'
import { PageSlashMenu, type PageChoice } from './PageLinks'
import { OutlineRail } from './OutlineRail'
import { typoraMarks } from './typoraMarks'
import { collapseSourceState, handleSourceEditKey, typoraSource } from './typoraSource'

const noPages: PageChoice[] = []

type SlashHit = { query: string; token: string; from: number; to: number; top: number; left: number }

type PageEditorProps = {
  initial: string
  placeholder?: string
  onMarkdown?: (markdown: string) => void
  onOpenPage?: (id: string) => void
  pages?: PageChoice[]
  readOnly?: boolean
}

export type PageEditorHandle = {
  focus: () => void
}

export const PageEditor = forwardRef<PageEditorHandle, PageEditorProps>(function PageEditor(
  { initial, placeholder, onMarkdown, onOpenPage, pages = noPages, readOnly = false },
  ref,
) {
  const style = useCodeStyle()
  return (
    <MilkdownProvider key={style}>
      <CrepeBody
        ref={ref}
        style={style}
        initial={initial}
        placeholder={placeholder}
        onMarkdown={onMarkdown}
        onOpenPage={onOpenPage}
        pages={pages}
        readOnly={readOnly}
      />
    </MilkdownProvider>
  )
})

const CrepeBody = forwardRef<PageEditorHandle, PageEditorProps & { style: ReturnType<typeof useCodeStyle> }>(function CrepeBody(
  { style, initial, placeholder, onMarkdown, onOpenPage, pages = noPages, readOnly = false },
  ref,
) {
  const initialRef = useRef(initial)
  const notify = useRef(onMarkdown)
  const crepeRef = useRef<Crepe | null>(null)
  const sourceRef = useRef<HTMLTextAreaElement>(null)
  const [source, setSource] = useState(false)
  const [sourceText, setSourceText] = useState(initial)
  const textRef = useRef(initial)
  const placeCaret = useRef<number | null>(null)
  const sourceMode = useRef(false)
  const openPage = useRef(onOpenPage)
  const pagesRef = useRef(pages)
  const placeLink = useRef<(markdown: string, from: number, to: number) => void>(() => {})
  const slashRef = useRef<SlashHit | null>(null)
  const dismissed = useRef('')
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [slash, setSlash] = useState<SlashHit | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)

  useEffect(() => {
    notify.current = onMarkdown
  }, [onMarkdown])

  useEffect(() => {
    openPage.current = onOpenPage
  }, [onOpenPage])

  useEffect(() => {
    sourceMode.current = source
  }, [source])

  useEffect(() => {
    pagesRef.current = pages
  }, [pages])

  useEffect(() => {
    slashRef.current = slash
  }, [slash])

  useEffect(() => {
    placeLink.current = (markdown, from, to) => {
      const parsed = /^\[([^\]]*)\]\(([^)\s]+)\)$/.exec(markdown.trim())
      const token = markdown.trim()
      if (sourceMode.current) {
        const current = textRef.current
        const start = clamp(from, 0, current.length)
        const end = clamp(to, start, current.length)
        const piece = surround(current, start, end, token)
        const next = `${current.slice(0, start)}${piece}${current.slice(end)}`
        textRef.current = next
        placeCaret.current = start + piece.length
        setSourceText(next)
        notify.current?.(next)
        return
      }
      const crepe = crepeRef.current
      if (!crepe) return
      try {
        crepe.editor.action((ctx) => {
          const view = ctx.get(editorViewCtx)
          const state = view.state
          const range =
            from >= 0 && to >= from && to <= state.doc.content.size
              ? { from, to }
              : { from: state.selection.from, to: state.selection.to }
          const before = range.from > 0 ? state.doc.textBetween(Math.max(0, range.from - 1), range.from) : ''
          const after = range.to < state.doc.content.size ? state.doc.textBetween(range.to, Math.min(state.doc.content.size, range.to + 1)) : ''
          const lead = before !== '' && !/\s/.test(before) ? ' ' : ''
          const trail = after === '' || !/\s/.test(after) ? ' ' : ''
          const mark = state.schema.marks.link
          const label = parsed?.[1] || parsed?.[2] || token
          const href = parsed?.[2]
          if (!parsed || !mark || !href) {
            view.dispatch(state.tr.insertText(`${lead}${token}${trail}`, range.from, range.to).scrollIntoView())
            view.focus()
            return
          }
          const link = state.schema.text(label, [mark.create({ href, title: null })])
          const nodes = [...(lead ? [state.schema.text(lead)] : []), link, ...(trail ? [state.schema.text(trail)] : [])]
          try {
            view.dispatch(state.tr.replaceWith(range.from, range.to, nodes).scrollIntoView())
          } catch {
            view.dispatch(state.tr.insertText(`${lead}${token}${trail}`, range.from, range.to).scrollIntoView())
          }
          view.focus()
        })
      } catch {
        return
      }
    }
  }, [source])

  useEffect(() => {
    if (readOnly) return
    function publish(next: SlashHit | null) {
      const prev = slashRef.current
      if (
        prev?.query === next?.query &&
        prev?.from === next?.from &&
        prev?.to === next?.to &&
        prev?.top === next?.top &&
        prev?.left === next?.left
      ) {
        return
      }
      if (prev?.query !== next?.query) setSlashIndex(0)
      slashRef.current = next
      setSlash(next)
    }
    function sync() {
      const active = document.activeElement
      if (!(active instanceof Element) || !active.closest('.typora-shell')) {
        publish(null)
        return
      }
      if (sourceMode.current) {
        const node = sourceRef.current
        if (!node || document.activeElement !== node) {
          publish(null)
          return
        }
        const caret = node.selectionStart ?? 0
        const before = node.value.slice(0, caret)
        const found = pageSlash(before)
        if (!found || inFence(before, found.from) || dismissed.current === before.slice(found.from)) {
          if (!found) dismissed.current = ''
          publish(null)
          return
        }
        const point = caretPoint(node)
        const token = before.slice(found.from)
        publish({
          query: found.query,
          token,
          from: found.from,
          to: caret,
          top: Math.round(point.top),
          left: Math.min(Math.round(point.left), window.innerWidth - 280),
        })
        return
      }
      const crepe = crepeRef.current
      if (!crepe) return
      try {
        crepe.editor.action((ctx) => {
          const view = ctx.get(editorViewCtx)
          if (!view.hasFocus() || !view.state.selection.empty) {
            publish(null)
            return
          }
          const head = view.state.selection.$head
          if (!head.parent.isTextblock || head.parent.type.name === 'code_block') {
            publish(null)
            return
          }
          const before = head.parent.textBetween(0, head.parentOffset)
          const found = pageSlash(before)
          if (!found || dismissed.current === before.slice(found.from)) {
            if (!found) dismissed.current = ''
            publish(null)
            return
          }
          const coords = view.coordsAtPos(head.pos)
          publish({
            query: found.query,
            token: before.slice(found.from),
            from: head.start() + found.from,
            to: head.pos,
            top: Math.round(coords.bottom + 6),
            left: Math.min(Math.round(coords.left), window.innerWidth - 280),
          })
        })
      } catch {
        publish(null)
      }
    }
    document.addEventListener('selectionchange', sync)
    document.addEventListener('keyup', sync)
    return () => {
      document.removeEventListener('selectionchange', sync)
      document.removeEventListener('keyup', sync)
    }
  }, [readOnly])

  function rememberHost(node: HTMLDivElement | null) {
    const page = node?.closest('article.page')
    if (!(page instanceof HTMLElement)) return
    setHost((current) => (current === page ? current : page))
  }

  useEditor((root) => {
    const locked = readOnly
    const crepe = new Crepe({
      root,
      defaultValue: initialRef.current,
      features: {
        [Crepe.Feature.ListItem]: false,
        [Crepe.Feature.ImageBlock]: false,
        [Crepe.Feature.Table]: false,
        ...(locked
          ? {
              [Crepe.Feature.BlockEdit]: false,
              [Crepe.Feature.Placeholder]: false,
              [Crepe.Feature.Toolbar]: false,
              [Crepe.Feature.LinkTooltip]: false,
            }
          : {}),
      },
      featureConfigs: {
        [Crepe.Feature.CodeMirror]: { theme: codeMirrorTheme(style) },
        ...(locked
          ? {}
          : {
              [Crepe.Feature.Placeholder]: {
                text: placeholder ?? '输入 / 补上 Markdown 符号，输入 /page 插入页面',
              },
              [Crepe.Feature.BlockEdit]: {
                textGroup: null,
                listGroup: null,
                advancedGroup: null,
                blockHandle: { shouldShow: () => false },
                buildMenu: markdownSlash,
              },
            }),
      },
    })
    crepe.editor.use(typoraMarks)
    crepe.editor.use(typoraSource)
    if (locked) crepe.setReadonly(true)
    crepeRef.current = crepe
    if (!locked) {
      crepe.on((api) => {
        api.markdownUpdated((ctx, markdown, prev) => {
          const next = stableMarkdown(ctx, markdown)
          if (next === prev) return
          notify.current?.(next)
        })
      })
    }
    return crepe
  }, [])

  useEffect(() => {
    textRef.current = sourceText
  }, [sourceText])

  useEffect(() => {
    if (source) sourceRef.current?.focus()
  }, [source])

  useEffect(() => {
    const node = sourceRef.current
    const pos = placeCaret.current
    if (!source || !node || pos == null) return
    placeCaret.current = null
    node.focus()
    node.selectionStart = node.selectionEnd = pos
  }, [source, sourceText])

  function insertSource(text: string, start: number, end: number, base: string) {
    if (!text) return
    const current = textRef.current
    const same = current === base
    const node = sourceRef.current
    const at = same ? start : (node?.selectionStart ?? current.length)
    const to = same ? end : (node?.selectionEnd ?? at)
    const piece = blockPiece(current, at, to, text)
    const next = `${current.slice(0, at)}${piece}${current.slice(to)}`
    textRef.current = next
    placeCaret.current = at + piece.length
    setSourceText(next)
    notify.current?.(next)
  }

  function acceptTransfer(data: DataTransfer, start: number, end: number) {
    const base = textRef.current
    const captured = captureClipboard(data)
    const table = tableMarkdownFromCapture(captured)
    if (table) {
      insertSource(table, start, end, base)
      return
    }
    void pastedText(captured).then((text) => insertSource(text, start, end, base))
  }

  function pasteTable(data: DataTransfer): boolean {
    const captured = captureClipboard(data)
    const table = tableMarkdownFromCapture(captured)
    if (!table) return false
    const crepe = crepeRef.current
    if (!crepe) return false
    try {
      let allowed = false
      crepe.editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        allowed = canPlaceTable(view.state.selection.$from)
      })
      if (!allowed) return false
      crepe.editor.action(insert(`\n\n${table}\n\n`))
      return true
    } catch {
      return false
    }
  }

  useImperativeHandle(ref, () => ({
    focus() {
      const tryFocus = (left: number) => {
        if (sourceMode.current) {
          const node = sourceRef.current
          if (node) {
            node.focus()
            node.selectionStart = node.selectionEnd = 0
            return
          }
        } else {
          const crepe = crepeRef.current
          if (crepe) {
            try {
              crepe.editor.action((ctx) => {
                const view = ctx.get(editorViewCtx)
                view.focus()
              })
              return
            } catch {
              // editor is still mounting
            }
          }
        }
        if (left <= 0) return
        requestAnimationFrame(() => tryFocus(left - 1))
      }
      tryFocus(24)
    },
  }))

  function showSource() {
    const crepe = crepeRef.current
    if (!crepe) return
    try {
      setSourceText(crepe.getMarkdown())
      setSource(true)
    } catch {
      return
    }
  }

  function showPreview() {
    const crepe = crepeRef.current
    if (!crepe) return
    const text = sourceRef.current?.value ?? sourceText
    try {
      crepe.editor.action(replaceAll(text))
    } catch {
      return
    }
    setSource(false)
  }

  function pickSlash(id: string) {
    const hit = slashRef.current
    const choice = pagesRef.current.find((item) => item.id === id)
    if (!hit || !choice) return
    dismissed.current = ''
    slashRef.current = null
    setSlash(null)
    placeLink.current(pageLink(choice.id, choice.label), hit.from, hit.to)
  }

  const toggle = readOnly ? null : (
    <button
      type="button"
      className={source ? 'source-toggle on' : 'source-toggle'}
      aria-pressed={source}
      aria-label={source ? '回到预览' : '源码'}
      title={source ? '回到预览' : '源码'}
      onClick={source ? showPreview : showSource}
    >
      源码
    </button>
  )

  return (
    <div
      ref={rememberHost}
      className={source ? 'typora-shell is-source' : readOnly ? 'typora-shell is-readonly' : 'typora-shell'}
      onPasteCapture={(event) => {
        if (source || readOnly || !event.clipboardData) return
        if (!pasteTable(event.clipboardData)) return
        event.preventDefault()
        event.stopPropagation()
      }}
      onKeyDownCapture={(event) => {
        const hit = slashRef.current
        if (hit && !event.nativeEvent.isComposing) {
          const shown = matchPageChoices(hit.query, pagesRef.current)
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            event.stopPropagation()
            if (shown.length === 0) return
            setSlashIndex((index) => {
              const step = event.key === 'ArrowDown' ? 1 : -1
              return (index + step + shown.length) % shown.length
            })
            return
          }
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            event.stopPropagation()
            const choice = shown[Math.min(slashIndex, Math.max(0, shown.length - 1))]
            if (choice) pickSlash(choice.id)
            return
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            dismissed.current = hit.token
            slashRef.current = null
            setSlash(null)
            return
          }
        }
        if (source || readOnly || event.nativeEvent.isComposing) return
        const crepe = crepeRef.current
        if (!crepe) return
        try {
          crepe.editor.action((ctx) => {
            const view = ctx.get(editorViewCtx)
            if (!handleSourceEditKey(view, event.nativeEvent)) return
            event.preventDefault()
            event.stopPropagation()
          })
        } catch {
          return
        }
      }}

      onClickCapture={(event) => {
        const link = event.target instanceof Element ? event.target.closest('a') : null
        if (!(link instanceof HTMLAnchorElement)) return
        const href = link.getAttribute('href') ?? ''
        if (link.pathname.startsWith('/media/') || href.startsWith('/media/')) {
          event.preventDefault()
          event.stopPropagation()
          window.open(link.href, '_blank', 'noopener')
          return
        }
        const pageId = pageIdFromHref(href || link.pathname)
        if (!pageId) return
        event.preventDefault()
        event.stopPropagation()
        openPage.current?.(pageId)
      }}
    >
      <Milkdown />
      {source && (
        <textarea
          ref={sourceRef}
          className="typora-source"
          aria-label="Markdown 源码"
          spellCheck={false}
          value={sourceText}
          onChange={(event) => {
            textRef.current = event.target.value
            setSourceText(event.target.value)
            notify.current?.(event.target.value)
          }}
          onDragOver={(event) => {
            if (![...event.dataTransfer.types].includes('Files')) return
            event.preventDefault()
          }}
          onDrop={(event) => {
            if (event.dataTransfer.files.length === 0 && !event.dataTransfer.types.includes('text/uri-list')) return
            event.preventDefault()
            const node = event.currentTarget
            acceptTransfer(event.dataTransfer, node.selectionStart ?? textRef.current.length, node.selectionEnd ?? node.selectionStart ?? textRef.current.length)
          }}
          onPaste={(event) => {
            event.preventDefault()
            const node = event.currentTarget
            const start = node.selectionStart ?? textRef.current.length
            const end = node.selectionEnd ?? start
            acceptTransfer(event.clipboardData, start, end)
          }}
        />
      )}
      {toggle ? (host ? createPortal(toggle, host) : toggle) : null}
      {host ? createPortal(<OutlineRail root={host} source={source} />, host) : null}
      {slash &&
        createPortal(
          <PageSlashMenu
            query={slash.query}
            choices={pages}
            active={slashIndex}
            top={slash.top}
            left={slash.left}
            onHover={setSlashIndex}
            onPick={pickSlash}
          />,
          document.body,
        )}
    </div>
  )
})

function stableMarkdown(ctx: Ctx, fallback: string): string {
  try {
    const view = ctx.get(editorViewCtx)
    const serializer = ctx.get(serializerCtx)
    return serializer(collapseSourceState(view.state).doc)
  } catch {
    return fallback
  }
}

function canPlaceTable($from: { depth: number; node: (depth: number) => { type: { name: string } } }): boolean {
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const name = $from.node(depth).type.name
    if (name === 'code_block' || name === 'table' || name === 'table_cell' || name === 'table_header') return false
  }
  return true
}

function blockPiece(text: string, from: number, to: number, block: string): string {
  if (!/(^|\n)\|/.test(block)) return block
  const before = text.slice(0, from)
  const after = text.slice(to)
  const lead = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const trail = after === '' || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
  return `${lead}${block}${trail}`
}

function surround(text: string, from: number, to: number, token: string): string {
  const before = from > 0 ? text[from - 1] : ''
  const after = text[to] ?? ''
  const lead = before && !/\s/.test(before) ? ' ' : ''
  const trail = !after || !/\s/.test(after) ? ' ' : ''
  return `${lead}${token}${trail}`
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function inFence(text: string, index: number): boolean {
  let fence = ''
  for (const line of text.slice(0, index).split('\n')) {
    if (!/^\s*(```|~~~)/.test(line)) continue
    const token = line.trim().startsWith('~~~') ? '~~~' : '```'
    if (!fence) fence = token
    else if (line.trim().startsWith(fence)) fence = ''
  }
  return fence !== ''
}

function caretPoint(node: HTMLTextAreaElement): { top: number; left: number } {
  const style = getComputedStyle(node)
  const mirror = document.createElement('div')
  mirror.style.position = 'fixed'
  mirror.style.visibility = 'hidden'
  mirror.style.whiteSpace = 'pre-wrap'
  mirror.style.overflowWrap = 'break-word'
  mirror.style.top = '0'
  mirror.style.left = '0'
  for (const prop of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'] as const) {
    mirror.style[prop] = style[prop]
  }
  mirror.style.width = `${node.clientWidth}px`
  mirror.textContent = node.value.slice(0, node.selectionStart ?? 0)
  const mark = document.createElement('span')
  mark.textContent = node.value.slice(node.selectionStart ?? 0) || '.'
  mirror.append(mark)
  document.body.append(mirror)
  const host = node.getBoundingClientRect()
  const origin = mirror.getBoundingClientRect()
  const spot = mark.getBoundingClientRect()
  mirror.remove()
  return {
    top: host.top + (spot.top - origin.top) - node.scrollTop + spot.height,
    left: host.left + (spot.left - origin.left) - node.scrollLeft,
  }
}
