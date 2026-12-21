import type { Mark, Node as ProseNode } from '@milkdown/kit/prose/model'
import { NodeSelection, Plugin, PluginKey } from '@milkdown/kit/prose/state'
import type { EditorState } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { sourceEditKey } from './typoraSource'

const focusKey = new PluginKey<boolean>('typora-focus')

type Line = {
  node: ProseNode
  pos: number
  listItem: { node: ProseNode; pos: number; parent: ProseNode | null } | null
  quote: boolean
}

export const typoraMarks = $prose(
  () =>
    new Plugin({
      key: focusKey,
      state: {
        init: () => false,
        apply(tr, focused) {
          const meta: unknown = tr.getMeta(focusKey)
          return typeof meta === 'boolean' ? meta : focused
        },
      },
      view(editorView) {
        const sync = () => {
          if (editorView.isDestroyed) return
          const focused = editorView.hasFocus()
          if (focusKey.getState(editorView.state) === focused) return
          editorView.dispatch(editorView.state.tr.setMeta(focusKey, focused))
        }
        const onLeave = () => {
          window.setTimeout(sync, 0)
        }
        editorView.dom.addEventListener('focusin', sync)
        editorView.dom.addEventListener('focusout', onLeave)
        return {
          destroy() {
            editorView.dom.removeEventListener('focusin', sync)
            editorView.dom.removeEventListener('focusout', onLeave)
          },
        }
      },
      props: {
        decorations(state) {
          if (!focusKey.getState(state)) return null
          return decorate(state)
        },
      },
    }),
)

function decorate(state: EditorState): DecorationSet | null {
  const line = findLine(state)
  if (!line) return null
  const edit = sourceEditKey.getState(state)
  const widgets: Decoration[] = []
  if (line.node.type.name === 'hr') {
    widgets.push(symbol(line.pos, '---', -1))
  } else if (line.node.type.name === 'code_block') {
    const lang = typeof line.node.attrs.language === 'string' ? line.node.attrs.language : ''
    if (line.quote) widgets.push(fence(line.pos, '> ', -30))
    widgets.push(fence(line.pos, `\`\`\`${lang}`, -10))
    widgets.push(fence(line.pos + line.node.nodeSize, '```', 1))
  } else {
    const at = line.pos + 1
    if (line.quote) widgets.push(symbol(at, '> ', -30))
    if (line.listItem && line.listItem.pos + 1 === line.pos) {
      widgets.push(symbol(at, listMarker(line.listItem.node, line.listItem.parent), -20))
      widgets.push(Decoration.node(line.listItem.pos, line.listItem.pos + line.listItem.node.nodeSize, { class: 'md-active-item' }))
    }
    if (line.node.type.name === 'heading') {
      const level = typeof line.node.attrs.level === 'number' ? line.node.attrs.level : 1
      widgets.push(symbol(at, `${'#'.repeat(Math.min(Math.max(level, 1), 6))} `, -10))
    }
    addMarkSymbols(line.node, line.pos, widgets, edit)
  }
  if (widgets.length === 0) return null
  widgets.sort((a, b) => a.from - b.from || a.to - b.to)
  return DecorationSet.create(state.doc, widgets)
}

function findLine(state: EditorState): Line | null {
  const selection = state.selection
  if (selection instanceof NodeSelection) {
    const name = selection.node.type.name
    if (name !== 'code_block' && name !== 'hr') return null
    return { node: selection.node, pos: selection.from, ...ancestors(selection.$from) }
  }
  const $pos = selection.$head
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    const name = node.type.name
    if (name !== 'paragraph' && name !== 'heading' && name !== 'code_block') continue
    return { node, pos: $pos.before(depth), ...ancestors($pos, depth) }
  }
  return null
}

function ancestors($pos: EditorState['selection']['$head'], skipDepth = $pos.depth + 1): Pick<Line, 'listItem' | 'quote'> {
  let listItem: Line['listItem'] = null
  let quote = false
  for (let depth = Math.min(skipDepth, $pos.depth); depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (!listItem && node.type.name === 'list_item') {
      listItem = { node, pos: $pos.before(depth), parent: depth > 1 ? $pos.node(depth - 1) : null }
    }
    if (node.type.name === 'blockquote') quote = true
  }
  return { listItem, quote }
}

function listMarker(item: ProseNode, parent: ProseNode | null): string {
  if (item.attrs.checked === true) return '- [x] '
  if (item.attrs.checked === false) return '- [ ] '
  const ordered = parent?.type.name === 'ordered_list' || item.attrs.listType === 'ordered'
  if (!ordered) return '- '
  if (typeof item.attrs.label === 'string' && item.attrs.label) {
    return item.attrs.label.endsWith(' ') ? item.attrs.label : `${item.attrs.label} `
  }
  const start = typeof parent?.attrs.order === 'number' ? parent.attrs.order : 1
  let index = start
  parent?.forEach((child, _offset, childIndex) => {
    if (child === item) index = start + childIndex
  })
  return `${index}. `
}

function addMarkSymbols(block: ProseNode, blockPos: number, widgets: Decoration[], edit: { from: number; to: number } | null | undefined) {
  const specs: { name: string; open: (mark: Mark) => string; close: (mark: Mark) => string; side: number }[] = [
    { name: 'link', open: () => '[', close: (mark) => `](${textAttr(mark, 'href')})`, side: 12 },
    { name: 'strike_through', open: () => '~~', close: () => '~~', side: 8 },
    {
      name: 'strong',
      open: (mark) => marker(mark).repeat(2),
      close: (mark) => marker(mark).repeat(2),
      side: 4,
    },
    { name: 'emphasis', open: (mark) => marker(mark), close: (mark) => marker(mark), side: 2 },
    { name: 'inlineCode', open: () => '`', close: () => '`', side: 14 },
  ]
  for (const spec of specs) {
    for (const range of markRanges(block, blockPos, spec.name)) {
      if (edit && range.from < edit.to && range.to > edit.from) continue
      widgets.push(symbol(range.from, spec.open(range.mark), -spec.side))
      widgets.push(symbol(range.to, spec.close(range.mark), spec.side))
    }
  }
}

function markRanges(block: ProseNode, blockPos: number, name: string): { from: number; to: number; mark: Mark }[] {
  const ranges: { from: number; to: number; mark: Mark }[] = []
  block.descendants((node, pos) => {
    if (!node.isText) return
    const mark = node.marks.find((item) => item.type.name === name)
    if (!mark) return
    if (name !== 'inlineCode' && node.marks.some((item) => item.type.name === 'inlineCode')) return
    const from = blockPos + 1 + pos
    const to = from + node.nodeSize
    const last = ranges[ranges.length - 1]
    if (last && last.to === from && sameMark(last.mark, mark)) {
      last.to = to
      return
    }
    ranges.push({ from, to, mark })
  })
  return ranges
}

function sameMark(a: Mark, b: Mark): boolean {
  return a.eq(b)
}

function marker(mark: Mark): string {
  return typeof mark.attrs.marker === 'string' && mark.attrs.marker ? mark.attrs.marker : '*'
}

function textAttr(mark: Mark, key: string): string {
  return typeof mark.attrs[key] === 'string' ? mark.attrs[key] : ''
}

function symbol(pos: number, text: string, side: number): Decoration {
  return Decoration.widget(pos, () => markElement(text, false), { side, ignoreSelection: true, key: `${pos}:${side}:${text}` })
}

function fence(pos: number, text: string, side: number): Decoration {
  return Decoration.widget(pos, () => markElement(text, true), { side, ignoreSelection: true, key: `${pos}:fence:${side}:${text}` })
}

function markElement(text: string, block: boolean): HTMLElement {
  const span = document.createElement('span')
  span.className = block ? 'md-mark fence' : 'md-mark'
  span.textContent = text
  span.setAttribute('aria-hidden', 'true')
  return span
}
