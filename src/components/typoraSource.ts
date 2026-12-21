import type { Mark, Node as ProseNode, Schema } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'

export type SourceEdit = { from: number; to: number }

export const sourceEditKey = new PluginKey<SourceEdit | null>('typora-source')

type SourcePluginState = SourceEdit | null

const markOrder = ['inlineCode', 'link', 'strike_through', 'emphasis', 'strong'] as const

type MarkRange = { from: number; to: number; mark: Mark }

export const typoraSource = $prose(
  () =>
    new Plugin<SourcePluginState>({
      key: sourceEditKey,
      state: {
        init: () => null,
        apply(tr, edit) {
          const meta: unknown = tr.getMeta(sourceEditKey)
          if (meta === null) return null
          if (isSourceEdit(meta)) return meta
          if (!edit) return null
          const from = tr.mapping.map(edit.from)
          const to = tr.mapping.map(edit.to)
          if (from >= to) return null
          const text = tr.doc.textBetween(from, to, '\n', '\n')
          return looksLikeSource(text) ? { from, to } : null
        },
      },
      view() {
        return {
          update(view) {
            syncSourceEdit(view)
          },
        }
      },
      props: {
        decorations(state) {
          const edit = sourceEditKey.getState(state)
          if (!edit) return null
          return sourceDecorations(state, edit)
        },
      },
    }),
)

export function handleSourceEditKey(view: EditorView, event: KeyboardEvent): boolean {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return false
  if (event.key !== 'Backspace' && event.key !== 'Delete') return false
  const { state } = view
  if (!state.selection.empty) return false
  if (sourceEditKey.getState(state)) return false
  const pos = state.selection.from
  if (event.key === 'Backspace') {
    const range = markEndingAt(state, pos)
    if (!range) return false
    expandRange(view, range, 'end')
    deleteBeside(view, 'Backspace')
    return true
  }
  const range = markStartingAt(state, pos)
  if (!range) return false
  expandRange(view, range, 'start')
  deleteBeside(view, 'Delete')
  return true
}

export function collapseSourceState(state: EditorState): EditorState {
  const edit = sourceEditKey.getState(state)
  if (!edit) return state
  const text = state.doc.textBetween(edit.from, edit.to, '\n', '\n')
  if (!looksLikeSource(text)) return state
  const tr = collapseTransaction(state, edit)
  return tr ? state.apply(tr) : state
}

function syncSourceEdit(view: EditorView) {
  if (view.isDestroyed || view.composing) return
  const { state } = view
  const edit = sourceEditKey.getState(state)
  if (edit) {
    const text = state.doc.textBetween(edit.from, edit.to, '\n', '\n')
    if (!looksLikeSource(text)) {
      view.dispatch(state.tr.setMeta(sourceEditKey, null))
      return
    }
    if (!view.hasFocus()) {
      collapseEdit(view, edit)
      return
    }
    const { from, to, empty } = state.selection
    if (empty && from >= edit.from && to <= edit.to) return
    collapseEdit(view, edit)
    return
  }
  if (!view.hasFocus() || !state.selection.empty) return
  const range = markAtCaret(state)
  if (range) expandRange(view, range, 'keep')
}

function expandRange(view: EditorView, range: MarkRange, caret: 'keep' | 'end' | 'start') {
  const source = serializeRange(view.state, range)
  if (!source) return
  const marks = view.state.doc.resolve(range.from).marksAcross(view.state.doc.resolve(range.to)) ?? []
  const node = view.state.schema.text(source, marks.filter((mark) => !markOrder.includes(mark.type.name as (typeof markOrder)[number])))
  const tr = view.state.tr.replaceWith(range.from, range.to, node)
  const nextFrom = range.from
  const nextTo = range.from + source.length
  let nextCaret = view.state.selection.from
  if (caret === 'end') nextCaret = nextTo
  else if (caret === 'start') nextCaret = nextFrom
  else nextCaret = mapCaretIntoSource(range, source, view.state.selection.from)
  tr.setSelection(TextSelection.create(tr.doc, clamp(nextCaret, nextFrom, nextTo)))
  tr.setMeta(sourceEditKey, { from: nextFrom, to: nextTo })
  view.dispatch(tr)
}

function collapseEdit(view: EditorView, edit: SourceEdit) {
  const tr = collapseTransaction(view.state, edit)
  if (tr) view.dispatch(tr)
}

function collapseTransaction(state: EditorState, edit: SourceEdit): Transaction | null {
  const text = state.doc.textBetween(edit.from, edit.to, '\n', '\n')
  const outer = state.doc.resolve(edit.from).marksAcross(state.doc.resolve(edit.to)) ?? []
  const nodes = parseInline(state.schema, text, outer.filter((mark) => !markOrder.includes(mark.type.name as (typeof markOrder)[number])))
  if (nodes.length === 0) return null
  const caret = state.selection.from
  const tr = state.tr.replaceWith(edit.from, edit.to, nodes)
  const restored = nodes.reduce((sum, node) => sum + node.nodeSize, 0)
  const nextCaret = mapCaretOutOfSource(text, caret - edit.from, restored)
  tr.setSelection(TextSelection.create(tr.doc, clamp(edit.from + nextCaret, edit.from, edit.from + restored)))
  tr.setMeta(sourceEditKey, null)
  return tr
}

function deleteBeside(view: EditorView, key: 'Backspace' | 'Delete') {
  const { state } = view
  const pos = state.selection.from
  if (key === 'Backspace') {
    if (pos <= 0) return
    view.dispatch(state.tr.delete(pos - 1, pos).scrollIntoView())
    return
  }
  if (pos >= state.doc.content.size) return
  view.dispatch(state.tr.delete(pos, pos + 1).scrollIntoView())
}

function markAtCaret(state: EditorState): MarkRange | null {
  const $from = state.selection.$from
  if (!$from.parent.isTextblock || $from.parent.type.name === 'code_block') return null
  const marks = state.storedMarks ?? $from.marks()
  for (const name of markOrder) {
    if (!marks.some((mark) => mark.type.name === name)) continue
    const range = markRangeAround(state, name, $from.pos)
    if (range) return range
  }
  return null
}

function markEndingAt(state: EditorState, pos: number): MarkRange | null {
  return markBeside(state, pos, 'end')
}

function markStartingAt(state: EditorState, pos: number): MarkRange | null {
  return markBeside(state, pos, 'start')
}

function markBeside(state: EditorState, pos: number, edge: 'start' | 'end'): MarkRange | null {
  const $pos = state.doc.resolve(pos)
  if (!$pos.parent.isTextblock || $pos.parent.type.name === 'code_block') return null
  for (const name of markOrder) {
    const range = markRangeAround(state, name, edge === 'end' ? pos - 1 : pos)
    if (!range) continue
    if (edge === 'end' && range.to === pos) return range
    if (edge === 'start' && range.from === pos) return range
  }
  return null
}

function markRangeAround(state: EditorState, name: string, pos: number): MarkRange | null {
  const $pos = state.doc.resolve(clamp(pos, 0, state.doc.content.size))
  const parent = $pos.parent
  if (!parent.isTextblock) return null
  const blockPos = $pos.start()
  let found: MarkRange | null = null
  parent.forEach((node, offset) => {
    if (found || !node.isText) return
    const mark = node.marks.find((item) => item.type.name === name)
    if (!mark) return
    let from = blockPos + offset
    let to = from + node.nodeSize
    let cursor = offset - 1
    while (cursor >= 0) {
      const prev = textAt(parent, cursor)
      if (!prev || !prev.marks.some((item) => item.eq(mark))) break
      from -= prev.nodeSize
      cursor -= prev.nodeSize
    }
    let nextOffset = offset + node.nodeSize
    while (nextOffset < parent.content.size) {
      const next = parent.childAfter(nextOffset).node
      if (!next || !next.isText || !next.marks.some((item) => item.eq(mark))) break
      to += next.nodeSize
      nextOffset += next.nodeSize
    }
    if (pos >= from && pos <= to) found = { from, to, mark }
  })
  if (found) return found
  const here = state.doc.resolve(clamp(pos, 0, state.doc.content.size))
  const mark = here.marks().find((item) => item.type.name === name)
  if (!mark) return null
  return null
}

function textAt(parent: ProseNode, offset: number): ProseNode | null {
  if (offset < 0 || offset >= parent.content.size) return null
  const node = parent.childAfter(offset).node
  return node?.isText ? node : null
}

function serializeRange(state: EditorState, range: MarkRange): string {
  return `${openDelimiter(range.mark)}${serializeInline(state, range.from, range.to, range.mark.type.name)}${closeDelimiter(range.mark)}`
}

function serializeInline(state: EditorState, from: number, to: number, skip: string): string {
  let out = ''
  let cursor = from
  while (cursor < to) {
    const inner = innermostMark(state, cursor, skip)
    if (inner && inner.from >= from && inner.to <= to && inner.from <= cursor) {
      out += serializeRange(state, inner)
      cursor = inner.to
      continue
    }
    const next = inner && inner.from > cursor ? inner.from : to
    out += state.doc.textBetween(cursor, Math.min(next, to), '\n', '\n')
    cursor = Math.min(next, to)
  }
  return out
}

function innermostMark(state: EditorState, pos: number, skip: string): MarkRange | null {
  for (const name of markOrder) {
    if (name === skip) continue
    const range = markRangeAround(state, name, pos)
    if (range && range.from <= pos && pos < range.to) return range
  }
  return null
}

function parseInline(schema: Schema, text: string, outer: readonly Mark[]): ProseNode[] {
  const code = schema.marks.inlineCode
  const link = schema.marks.link
  const strike = schema.marks.strike_through
  const strong = schema.marks.strong
  const em = schema.marks.emphasis
  const codeMatch = /^`([^`]+)`$/.exec(text)
  if (code && codeMatch) return [schema.text(codeMatch[1], [...outer, code.create()])]
  const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(text)
  if (link && linkMatch) return parseInline(schema, linkMatch[1], [...outer, link.create({ href: linkMatch[2], title: null })])
  const strikeMatch = /^~~(.+)~~$/.exec(text)
  if (strike && strikeMatch) return parseInline(schema, strikeMatch[1], [...outer, strike.create()])
  const strongMatch = /^(\*\*|__)(.+)\1$/.exec(text)
  if (strong && strongMatch) return parseInline(schema, strongMatch[2], [...outer, strong.create({ marker: strongMatch[1][0] })])
  const emMatch = /^(\*|_)(.+)\1$/.exec(text)
  if (em && emMatch && !text.startsWith('**') && !text.startsWith('__')) {
    return parseInline(schema, emMatch[2], [...outer, em.create({ marker: emMatch[1] })])
  }
  return text ? [schema.text(text, outer.length > 0 ? [...outer] : undefined)] : []
}

function mapCaretIntoSource(range: MarkRange, source: string, caret: number): number {
  const open = openDelimiter(range.mark).length
  if (caret <= range.from) return range.from + open
  if (caret >= range.to) return range.from + source.length - closeDelimiter(range.mark).length
  return range.from + open + (caret - range.from)
}

function mapCaretOutOfSource(source: string, offset: number, restored: number): number {
  const open = leadingDelimiter(source)
  const close = trailingDelimiter(source)
  if (offset <= open) return 0
  if (offset >= source.length - close) return restored
  return Math.min(restored, Math.max(0, offset - open))
}

function sourceDecorations(state: EditorState, edit: SourceEdit): DecorationSet | null {
  const text = state.doc.textBetween(edit.from, edit.to, '\n', '\n')
  if (!text) return null
  const decorations: Decoration[] = []
  const open = leadingDelimiter(text)
  const close = trailingDelimiter(text)
  if (open > 0) decorations.push(Decoration.inline(edit.from, edit.from + open, { class: 'md-mark' }))
  if (close > 0 && edit.to - close > edit.from + open) decorations.push(Decoration.inline(edit.to - close, edit.to, { class: 'md-mark' }))
  if (text.startsWith('`') && open > 0) {
    const innerFrom = edit.from + open
    const innerTo = close > 0 ? edit.to - close : edit.to
    if (innerFrom < innerTo) decorations.push(Decoration.inline(innerFrom, innerTo, { class: 'md-source-code' }))
  }
  return decorations.length > 0 ? DecorationSet.create(state.doc, decorations) : null
}

function openDelimiter(mark: Mark): string {
  if (mark.type.name === 'inlineCode') return '`'
  if (mark.type.name === 'link') return '['
  if (mark.type.name === 'strike_through') return '~~'
  if (mark.type.name === 'strong') return marker(mark).repeat(2)
  if (mark.type.name === 'emphasis') return marker(mark)
  return ''
}

function closeDelimiter(mark: Mark): string {
  if (mark.type.name === 'inlineCode') return '`'
  if (mark.type.name === 'link') return `](${typeof mark.attrs.href === 'string' ? mark.attrs.href : ''})`
  if (mark.type.name === 'strike_through') return '~~'
  if (mark.type.name === 'strong') return marker(mark).repeat(2)
  if (mark.type.name === 'emphasis') return marker(mark)
  return ''
}

function looksLikeSource(text: string): boolean {
  return leadingDelimiter(text) > 0
}

function leadingDelimiter(text: string): number {
  if (text.startsWith('`')) return 1
  if (text.startsWith('[')) return 1
  if (text.startsWith('~~')) return 2
  if (text.startsWith('**') || text.startsWith('__')) return 2
  if (text.startsWith('*') || text.startsWith('_')) return 1
  return 0
}

function trailingDelimiter(text: string): number {
  if (/^`[^`]+`$/.test(text)) return 1
  const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(text)
  if (link) return text.length - 1 - link[1].length
  if (/^~~.+~~$/.test(text)) return 2
  if (/^(\*\*|__).+\1$/.test(text)) return 2
  if (/^(\*|_).+\1$/.test(text) && !text.startsWith('**') && !text.startsWith('__')) return 1
  return 0
}

function marker(mark: Mark): string {
  return typeof mark.attrs.marker === 'string' && mark.attrs.marker ? mark.attrs.marker : '*'
}

function isSourceEdit(value: unknown): value is SourceEdit {
  return typeof value === 'object' && value != null && 'from' in value && 'to' in value && typeof value.from === 'number' && typeof value.to === 'number'
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
