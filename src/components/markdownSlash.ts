import type { Ctx } from '@milkdown/kit/ctx'
import { commandsCtx } from '@milkdown/kit/core'
import {
  addBlockTypeCommand,
  blockquoteSchema,
  bulletListSchema,
  clearTextInCurrentBlockCommand,
  codeBlockSchema,
  headingSchema,
  hrSchema,
  listItemSchema,
  orderedListSchema,
  setBlockTypeCommand,
  wrapInBlockTypeCommand,
} from '@milkdown/kit/preset/commonmark'
import { insertTableCommand } from '@milkdown/kit/preset/gfm'

type SlashBuilder = {
  clear: () => void
  addGroup: (key: string, label: string) => {
    addItem: (key: string, item: { label: string; icon: string; onRun: (ctx: Ctx) => void }) => void
  }
}

const h1Icon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M19 3H5C3.9 3 3 3.9 3 5V19C3 20.1 3.9 21 5 21H19C20.1 21 21 20.1 21 19V5C21 3.9 20.1 3 19 3ZM19 19H5V5H19V19ZM12 17H14V7H10V9H12V17Z"/></svg>`
const h2Icon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M19 3H5C3.9 3 3 3.9 3 5V19C3 20.1 3.9 21 5 21H19C20.1 21 21 20.1 21 19V5C21 3.9 20.1 3 19 3ZM19 19H5V5H19V19ZM15 15H11V13H13C14.1 13 15 12.11 15 11V9C15 7.89 14.1 7 13 7H9V9H13V11H11C9.9 11 9 11.89 9 13V17H15V15Z"/></svg>`
const h3Icon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M19 3H5C3.9 3 3 3.9 3 5V19C3 20.1 3.9 21 5 21H19C20.1 21 21 20.1 21 19V5C21 3.9 20.1 3 19 3ZM19 19H5V5H19V19ZM15 15V13.5C15 12.67 14.33 12 13.5 12C14.33 12 15 11.33 15 10.5V9C15 7.89 14.1 7 13 7H9V9H13V11H11V13H13V15H9V17H13C14.1 17 15 16.11 15 15Z"/></svg>`
const bulletListIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M4 10.5C3.17 10.5 2.5 11.17 2.5 12C2.5 12.83 3.17 13.5 4 13.5C4.83 13.5 5.5 12.83 5.5 12C5.5 11.17 4.83 10.5 4 10.5ZM4 4.5C3.17 4.5 2.5 5.17 2.5 6C2.5 6.83 3.17 7.5 4 7.5C4.83 7.5 5.5 6.83 5.5 6C5.5 5.17 4.83 4.5 4 4.5ZM4 16.5C3.17 16.5 2.5 17.18 2.5 18C2.5 18.82 3.18 19.5 4 19.5C4.82 19.5 5.5 18.82 5.5 18C5.5 17.18 4.83 16.5 4 16.5ZM8 19H20C20.55 19 21 18.55 21 18C21 17.45 20.55 17 20 17H8C7.45 17 7 17.45 7 18C7 18.55 7.45 19 8 19ZM8 13H20C20.55 13 21 12.55 21 12C21 11.45 20.55 11 20 11H8C7.45 11 7 11.45 7 12C7 12.55 7.45 13 8 13ZM7 6C7 6.55 7.45 7 8 7H20C20.55 7 21 6.55 21 6C21 5.45 20.55 5 20 5H8C7.45 5 7 5.45 7 6Z"/></svg>`
const orderedListIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M8 7H20C20.55 7 21 6.55 21 6C21 5.45 20.55 5 20 5H8C7.45 5 7 5.45 7 6C7 6.55 7.45 7 8 7ZM20 17H8C7.45 17 7 17.45 7 18C7 18.55 7.45 19 8 19H20C20.55 19 21 18.55 21 18C21 17.45 20.55 17 20 17ZM20 11H8C7.45 11 7 11.45 7 12C7 12.55 7.45 13 8 13H20C20.55 13 21 12.55 21 12C21 11.45 20.55 11 20 11ZM4.5 16H2.5C2.22 16 2 16.22 2 16.5C2 16.78 2.22 17 2.5 17H4V17.5H3.5C3.22 17.5 3 17.72 3 18C3 18.28 3.22 18.5 3.5 18.5H4V19H2.5C2.22 19 2 19.22 2 19.5C2 19.78 2.22 20 2.5 20H4.5C4.78 20 5 19.78 5 19.5V16.5C5 16.22 4.78 16 4.5 16ZM2.5 5H3V7.5C3 7.78 3.22 8 3.5 8C3.78 8 4 7.78 4 7.5V4.5C4 4.22 3.78 4 3.5 4H2.5C2.22 4 2 4.22 2 4.5C2 4.78 2.22 5 2.5 5ZM4.5 10H2.5C2.22 10 2 10.22 2 10.5C2 10.78 2.22 11 2.5 11H3.8L2.12 12.96C2.04 13.05 2 13.17 2 13.28V13.5C2 13.78 2.22 14 2.5 14H4.5C4.78 14 5 13.78 5 13.5C5 13.22 4.78 13 4.5 13H3.2L4.88 11.04C4.96 10.95 5 10.83 5 10.72V10.5C5 10.22 4.78 10 4.5 10Z"/></svg>`
const todoListIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M5.67 16.34l3.72-3.72a.9.9 0 0 1 1.28 1.27l-4.12 4.13a.9.9 0 0 1-1.27 0l-2.04-2.04a.9.9 0 1 1 1.27-1.27l1.16 1.63zM5.67 8.72l3.72-3.72a.9.9 0 1 1 1.28 1.27L6.55 10.4a.9.9 0 0 1-1.27 0L3.24 8.36a.9.9 0 0 1 1.27-1.27l1.16 1.63zM13.76 16.56h7a.75.75 0 0 0 0-1.5h-7a.75.75 0 0 0 0 1.5zM13.76 8.94h7a.75.75 0 0 0 0-1.5h-7a.75.75 0 0 0 0 1.5z"/></svg>`
const quoteIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M7.17 17c.51 0 .98-.29 1.2-.74l1.42-2.84c.14-.28.21-.58.21-.89V8c0-.55-.45-1-1-1H5c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1h2l-1.03 2.06C5.52 15.95 6.17 17 7.17 17zm10 0c.51 0 .98-.29 1.2-.74l1.42-2.84c.14-.28.21-.58.21-.89V8c0-.55-.45-1-1-1h-4c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1h2l-1.03 2.06c-.45.89.2 1.94 1.2 1.94z"/></svg>`
const codeBlockIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M3 3h18a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v14h16V5H4zm8 10h6v2h-6v-2zm-3.33-3L5.84 9.17l1.41-1.41L11.5 12l-4.25 4.24-1.41-1.41L8.67 12z"/></svg>`
const dividerIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M19 13H5c-.55 0-1-.45-1-1s.45-1 1-1h14c.55 0 1 .45 1 1s-.45 1-1 1z"/></svg>`
const tableIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M20 3H5C3.9 3 3 3.9 3 5v14c0 1.1.9 2 2 2h15c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 2v3H5V5h15zM15 19h-5V10h5v9zM5 10h3v9H5v-9zm12 9v-9h3v9h-3z"/></svg>`

const syntax = [
  { id: 'h1', label: '# 一级标题', icon: h1Icon, run: (ctx: Ctx) => heading(ctx, 1) },
  { id: 'h2', label: '## 二级标题', icon: h2Icon, run: (ctx: Ctx) => heading(ctx, 2) },
  { id: 'h3', label: '### 三级标题', icon: h3Icon, run: (ctx: Ctx) => heading(ctx, 3) },
  { id: 'bullet', label: '- 无序列表', icon: bulletListIcon, run: (ctx: Ctx) => wrap(ctx, bulletListSchema.type(ctx)) },
  { id: 'ordered', label: '1. 有序列表', icon: orderedListIcon, run: (ctx: Ctx) => wrap(ctx, orderedListSchema.type(ctx)) },
  { id: 'task', label: '- [ ] 任务', icon: todoListIcon, run: (ctx: Ctx) => wrap(ctx, listItemSchema.type(ctx), { checked: false }) },
  { id: 'quote', label: '> 引用', icon: quoteIcon, run: (ctx: Ctx) => wrap(ctx, blockquoteSchema.type(ctx)) },
  { id: 'code', label: '``` 代码块', icon: codeBlockIcon, run: (ctx: Ctx) => turn(ctx, codeBlockSchema.type(ctx)) },
  { id: 'hr', label: '--- 分隔线', icon: dividerIcon, run: (ctx: Ctx) => rule(ctx) },
  { id: 'table', label: '| 表格', icon: tableIcon, run: (ctx: Ctx) => table(ctx) },
]

export function markdownSlash(builder: SlashBuilder) {
  builder.clear()
  const group = builder.addGroup('md', 'Markdown')
  for (const item of syntax) {
    group.addItem(item.id, { label: item.label, icon: item.icon, onRun: item.run })
  }
}

function commandsOf(ctx: Ctx) {
  return ctx.get(commandsCtx)
}

function heading(ctx: Ctx, level: number) {
  const commands = commandsOf(ctx)
  commands.call(clearTextInCurrentBlockCommand.key)
  commands.call(setBlockTypeCommand.key, { nodeType: headingSchema.type(ctx), attrs: { level } })
}

function turn(ctx: Ctx, nodeType: ReturnType<typeof headingSchema.type>) {
  const commands = commandsOf(ctx)
  commands.call(clearTextInCurrentBlockCommand.key)
  commands.call(setBlockTypeCommand.key, { nodeType })
}

function wrap(ctx: Ctx, nodeType: ReturnType<typeof headingSchema.type>, attrs?: Record<string, unknown>) {
  const commands = commandsOf(ctx)
  commands.call(clearTextInCurrentBlockCommand.key)
  commands.call(wrapInBlockTypeCommand.key, { nodeType, attrs })
}

function rule(ctx: Ctx) {
  const commands = commandsOf(ctx)
  commands.call(clearTextInCurrentBlockCommand.key)
  commands.call(addBlockTypeCommand.key, { nodeType: hrSchema.type(ctx) })
}

function table(ctx: Ctx) {
  const commands = commandsOf(ctx)
  commands.call(clearTextInCurrentBlockCommand.key)
  commands.call(insertTableCommand.key, { row: 3, col: 3 })
}
