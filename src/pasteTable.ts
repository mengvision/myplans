import { cleanPlain, type Capture } from './pasteSource'

export function tableMarkdownFromCapture(capture: Capture): string | null {
  if (capture.files.length > 0) return null
  if (capture.html && /<table[\s>]/i.test(capture.html)) {
    const fromHtml = markdownFromHtml(capture.html)
    if (fromHtml) return fromHtml
  }
  return markdownFromTsv(capture.plain)
}

function markdownFromHtml(html: string): string | null {
  if (typeof DOMParser === 'undefined') return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script,style,noscript,meta,link,title').forEach((node) => node.remove())
  const comments: Comment[] = []
  const commentWalk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT)
  while (commentWalk.nextNode()) comments.push(commentWalk.currentNode as Comment)
  comments.forEach((node) => node.remove())
  const tables = [...doc.querySelectorAll('table')].filter((table) => !table.parentElement?.closest('table'))
  if (tables.length === 0) return null
  const parts: string[] = []
  const body = doc.body
  const walk = (node: Node) => {
    if (node instanceof HTMLTableElement) {
      if (tables.includes(node)) {
        const markdown = markdownFromGrid(gridFromTable(node))
        if (markdown) parts.push(markdown)
      }
      return
    }
    if (node.nodeType === Node.COMMENT_NODE) return
    if (node instanceof Element) {
      if (node.tagName === 'BR') {
        parts.push('')
        return
      }
      if (node.childNodes.length === 0) {
        const text = cleanCell(node.textContent ?? '')
        if (text) parts.push(text)
        return
      }
      const block = BLOCK.has(node.tagName)
      const before = parts.length
      for (const child of node.childNodes) walk(child)
      if (block && parts.length > before && parts[parts.length - 1] !== '') parts.push('')
      return
    }
    if (node.nodeType !== Node.TEXT_NODE) return
    const text = cleanCell(node.textContent ?? '')
    if (text) parts.push(text)
  }
  for (const child of body.childNodes) walk(child)
  if (!parts.some((part) => part.startsWith('|'))) return null
  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER'])

function gridFromTable(table: HTMLTableElement): string[][] {
  const rows = [...table.querySelectorAll('tr')].filter((row) => row.closest('table') === table)
  const grid: string[][] = []
  const taken: boolean[][] = []
  rows.forEach((row, rowIndex) => {
    grid[rowIndex] ??= []
    taken[rowIndex] ??= []
    let col = 0
    for (const cell of row.querySelectorAll('th,td')) {
      if (cell.closest('table') !== table) continue
      while (taken[rowIndex]?.[col]) col += 1
      const width = Math.max(1, spanOf(cell, 'colspan'))
      const height = Math.max(1, spanOf(cell, 'rowspan'))
      const text = cellText(cell)
      for (let down = 0; down < height; down += 1) {
        const target = rowIndex + down
        grid[target] ??= []
        taken[target] ??= []
        for (let across = 0; across < width; across += 1) {
          const at = col + across
          grid[target][at] = down === 0 && across === 0 ? text : (grid[target][at] ?? '')
          taken[target][at] = true
        }
      }
      col += width
    }
  })
  return normalizeGrid(grid)
}

function spanOf(cell: Element, name: 'colspan' | 'rowspan'): number {
  const raw = Number(cell.getAttribute(name) ?? '1')
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 50) : 1
}

function cellText(cell: Element): string {
  const clone = cell.cloneNode(true)
  if (!(clone instanceof Element)) return cleanCell(cell.textContent ?? '')
  clone.querySelectorAll('br').forEach((node) => node.replaceWith(' '))
  clone.querySelectorAll('table').forEach((node) => node.remove())
  return cleanCell(clone.textContent ?? '')
}

function markdownFromTsv(plain: string): string | null {
  const text = cleanPlain(plain).replace(/\n+$/g, '')
  if (!text.includes('\t')) return null
  if (looksLikeMarkdownTable(text)) return null
  const rows = parseTsv(text).filter((row) => row.some((cell) => cleanCell(cell) !== '') || row.length > 1)
  if (rows.length < 2 || !sameWidth(rows)) return null
  return markdownFromGrid(rows)
}

function parseTsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? ''
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"'
          index += 1
        } else {
          quoted = false
        }
        continue
      }
      cell += char === '\n' ? ' ' : char
      continue
    }
    if (char === '"' && cell === '') {
      quoted = true
      continue
    }
    if (char === '\t') {
      row.push(cell)
      cell = ''
      continue
    }
    if (char === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      continue
    }
    cell += char
  }
  row.push(cell)
  rows.push(row)
  return rows
}

function looksLikeMarkdownTable(text: string): boolean {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines.length < 2) return false
  return lines[0]?.includes('|') === true && /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[1] ?? '')
}

function normalizeGrid(rows: string[][]): string[][] {
  const trimmed = rows.map((row) => row.map((cell) => cleanCell(cell)))
  while (trimmed.length > 0 && trimmed[0]?.every((cell) => cell === '')) trimmed.shift()
  while (trimmed.length > 0 && trimmed[trimmed.length - 1]?.every((cell) => cell === '')) trimmed.pop()
  const width = trimmed.reduce((max, row) => Math.max(max, row.length), 0)
  return trimmed.map((row) => {
    const next = row.slice()
    while (next.length < width) next.push('')
    return next
  })
}

function sameWidth(rows: string[][]): boolean {
  if (rows.length === 0) return false
  const width = rows[0]?.length ?? 0
  if (width < 2) return false
  return rows.every((row) => row.length === width)
}

function isGrid(rows: string[][]): boolean {
  if (rows.length === 0) return false
  const width = rows[0]?.length ?? 0
  if (width >= 2) return rows.every((row) => row.length === width)
  return width === 1 && rows.length >= 2
}

function markdownFromGrid(rows: string[][]): string | null {
  const grid = normalizeGrid(rows)
  if (!isGrid(grid)) return null
  const width = grid[0]?.length ?? 0
  if (width === 0) return null
  const filled = grid.length === 1 ? [...grid, Array.from({ length: width }, () => '')] : grid
  const header = filled[0] ?? []
  const body = filled.slice(1)
  const line = (cells: string[]) => `| ${cells.map(escapeCell).join(' | ')} |`
  return [line(header), line(header.map(() => '---')), ...body.map(line)].join('\n')
}

function escapeCell(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('|', '\\|')
}

function cleanCell(text: string): string {
  return cleanPlain(text).replace(/\s+/g, ' ').trim()
}
