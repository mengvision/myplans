import { useEffect, useState } from 'react'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

export type CodeStyle = 'vscode-light' | 'vscode-dark'

const KEY = 'anye.code.style'
const listeners = new Set<(style: CodeStyle) => void>()

type Palette = {
  background: string
  foreground: string
  caret: string
  selection: string
  gutter: string
  gutterText: string
  line: string
  activeLine: string
  keyword: string
  control: string
  string: string
  number: string
  comment: string
  fn: string
  type: string
  variable: string
  tag: string
  attribute: string
  operator: string
}

const light: Palette = {
  background: '#ffffff',
  foreground: '#000000',
  caret: '#000000',
  selection: '#add6ff',
  gutter: '#f3f3f3',
  gutterText: '#237893',
  line: '#f3f3f3',
  activeLine: 'rgba(0, 0, 0, 0.05)',
  keyword: '#0000ff',
  control: '#af00db',
  string: '#a31515',
  number: '#098658',
  comment: '#008000',
  fn: '#795e26',
  type: '#267f99',
  variable: '#001080',
  tag: '#800000',
  attribute: '#e50000',
  operator: '#000000',
}

const dark: Palette = {
  background: '#1e1e1e',
  foreground: '#d4d4d4',
  caret: '#aeafad',
  selection: '#264f78',
  gutter: '#1e1e1e',
  gutterText: '#858585',
  line: '#2a2d2e',
  activeLine: 'rgba(255, 255, 255, 0.06)',
  keyword: '#569cd6',
  control: '#c586c0',
  string: '#ce9178',
  number: '#b5cea8',
  comment: '#6a9955',
  fn: '#dcdcaa',
  type: '#4ec9b0',
  variable: '#9cdcfe',
  tag: '#569cd6',
  attribute: '#9cdcfe',
  operator: '#d4d4d4',
}

export function readCodeStyle(): CodeStyle {
  try {
    return localStorage.getItem(KEY) === 'vscode-dark' ? 'vscode-dark' : 'vscode-light'
  } catch {
    return 'vscode-light'
  }
}

export function bootCodeStyle() {
  document.documentElement.dataset.codeStyle = readCodeStyle()
}

export function storeCodeStyle(style: CodeStyle) {
  try {
    localStorage.setItem(KEY, style)
  } catch {
    /* 写不进时，这次选择只留在当前页面 */
  }
  document.documentElement.dataset.codeStyle = style
  listeners.forEach((listener) => listener(style))
}

export function useCodeStyle(): CodeStyle {
  const [style, setStyle] = useState(readCodeStyle)
  useEffect(() => {
    listeners.add(setStyle)
    return () => {
      listeners.delete(setStyle)
    }
  }, [])
  return style
}

export function shikiTheme(style: CodeStyle): 'light-plus' | 'dark-plus' {
  return style === 'vscode-dark' ? 'dark-plus' : 'light-plus'
}

export function codeMirrorTheme(style: CodeStyle) {
  const palette = style === 'vscode-dark' ? dark : light
  const painted = HighlightStyle.define([
    { tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.bool, tags.null, tags.atom], color: palette.keyword },
    { tag: tags.controlKeyword, color: palette.control },
    { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.inserted], color: palette.string },
    { tag: tags.number, color: palette.number },
    { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment, tags.meta], color: palette.comment },
    { tag: [tags.variableName, tags.propertyName, tags.name], color: palette.variable },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.labelName], color: palette.fn },
    { tag: [tags.typeName, tags.className, tags.namespace], color: palette.type },
    { tag: tags.tagName, color: palette.tag },
    { tag: tags.attributeName, color: palette.attribute },
    { tag: [tags.operator, tags.punctuation, tags.bracket, tags.separator], color: palette.operator },
    { tag: tags.strong, fontWeight: 'bold' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through' },
  ])
  const frame = EditorView.theme(
    {
      '&': { color: palette.foreground, backgroundColor: palette.background },
      '.cm-content': { caretColor: palette.caret },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: palette.caret },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: palette.selection,
      },
      // 选区画在行背景下面，当前行用半透明底色，选中才透得出来
      '.cm-activeLine': { backgroundColor: palette.activeLine },
      '.cm-gutters': { backgroundColor: palette.gutter, color: palette.gutterText, border: 'none' },
      '.cm-activeLineGutter': { backgroundColor: palette.line },
    },
    { dark: style === 'vscode-dark' },
  )
  return [frame, syntaxHighlighting(painted)]
}
