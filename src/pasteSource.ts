import { apiFetch } from './session'

const MAX_BYTES = 20 * 1024 * 1024
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'])
const TEXT_EXT = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'json',
  'log',
  'yaml',
  'yml',
  'xml',
  'html',
  'css',
  'js',
  'ts',
  'tsx',
  'jsx',
  'py',
  'sql',
  'sh',
  'toml',
])

export type CapturedFile = { name: string; type: string; size: number; bytes: Promise<ArrayBuffer> }
export type Capture = { files: CapturedFile[]; uris: string[]; plain: string; html: string }
type Stored = { path: string; name: string; kind: 'image' | 'text' }
type PendingImage = { token: string; name: string; type: string; bytes: Uint8Array }

export function captureClipboard(data: DataTransfer): Capture {
  return {
    files: listedFiles(data).map((file) => ({
      name: file.name || 'file',
      type: file.type,
      size: file.size,
      bytes: file.arrayBuffer(),
    })),
    uris: parseUriList(readType(data, 'text/uri-list'), readType(data, 'text/x-moz-url')),
    plain: readType(data, 'text/plain'),
    html: readType(data, 'text/html'),
  }
}

export async function pastedText(capture: Capture): Promise<string> {
  if (capture.files.length > 0) {
    const lines = (await linesFromFiles(capture)).filter(Boolean)
    if (lines.length > 0) return lines.join('\n')
  }
  if (urisAreThePaste(capture.plain, capture.uris)) return (await linesFromUris(capture.uris)).filter(Boolean).join('\n')
  const plain = cleanPlain(capture.plain)
  const trimmed = plain.trim()
  const source = capture.html && (hasImage(capture.html) || !trimmed || looksLikeHtml(trimmed)) ? await htmlText(capture.html) : plain
  const text = looksLikeHtml(source) ? await htmlText(source) : source
  return finishText(text)
}

export function cleanPlain(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/\u200b|\u200c|\u200d|\ufeff/g, '').replace(/\r\n?/g, '\n')
}

function tidyHtml(text: string): string {
  return cleanPlain(text)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function listedFiles(data: DataTransfer): File[] {
  if (data.files.length > 0) return [...data.files]
  const files: File[] = []
  for (const item of data.items) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (file) files.push(file)
  }
  return files
}

function readType(data: DataTransfer, type: string): string {
  try {
    return data.getData(type) || ''
  } catch {
    return ''
  }
}

function parseUriList(uriList: string, moz: string): string[] {
  const fromList = uriList
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
  if (fromList.length > 0) return fromList
  return moz
    .split(/\r\n?|\n/)
    .filter((_, index) => index % 2 === 0)
    .map((line) => line.trim())
    .filter(Boolean)
}

function urisAreThePaste(plain: string, uris: string[]): boolean {
  if (uris.length === 0) return false
  const cleaned = cleanPlain(plain).trim()
  if (!cleaned) return true
  const decoded = uris.map((uri) => localPath(uri) || uri)
  return cleaned === uris.join('\n') || cleaned === decoded.join('\n') || cleaned === decoded.join(' ')
}

async function linesFromFiles(capture: Capture): Promise<string[]> {
  const paths = capture.uris.map((uri) => localPath(uri)).filter(Boolean)
  const lines: string[] = []
  for (const file of capture.files) {
    const kind = fileKind(file.name, file.type)
    if (kind && file.size <= MAX_BYTES) {
      const saved = await uploadFile(file)
      if (saved) {
        lines.push(markdownFor(saved))
        continue
      }
    }
    const match = paths.find((path) => path.endsWith(`/${file.name}`) || path.endsWith(`\\${file.name}`))
    lines.push(match || (kind ? '' : file.name))
  }
  return lines
}

async function linesFromUris(uris: string[]): Promise<string[]> {
  const lines: string[] = []
  for (const uri of uris) {
    if (/^https?:\/\//.test(uri)) {
      lines.push(presentRemote(uri))
      continue
    }
    const local = localPath(uri)
    if (!local) {
      lines.push(uri)
      continue
    }
    if (isLocalFilePath(local)) {
      const saved = await importPath(local)
      lines.push(saved ? markdownFor(saved) : local)
      continue
    }
    lines.push(local)
  }
  return lines
}

async function finishText(text: string): Promise<string> {
  const cleaned = cleanPlain(text)
  const trimmed = cleaned.trim()
  if (!trimmed) return ''
  if (!trimmed.includes('\n') && isStandaloneRef(trimmed)) return presentLine(trimmed)
  return replaceLocalImages(cleaned)
}

async function presentLine(text: string): Promise<string> {
  if (/^https?:\/\/\S+$/.test(text)) return presentRemote(text)
  const local = text.startsWith('file://') ? localPath(text) : text
  if (!local) return text
  if (isLocalFilePath(local)) {
    const saved = await importPath(local)
    return saved ? markdownFor(saved) : local
  }
  if (text.startsWith('file://') || text.startsWith('/') || text.startsWith('~/')) return local
  return text
}

async function replaceLocalImages(text: string): Promise<string> {
  const matches = [...text.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)]
  let next = text
  for (const match of matches) {
    const src = match[2]
    if (!src || !isLocalFilePath(src)) continue
    const saved = await importPath(src)
    if (!saved) continue
    next = next.replace(match[0], markdownFor(saved))
  }
  return next
}

function presentRemote(url: string): string {
  const kind = fileKind(url, '')
  if (kind === 'image') return `![](${url})`
  if (kind === 'text') return `[${labelOf(url)}](${url})`
  return url
}

function isStandaloneRef(text: string): boolean {
  if (text.includes('\n')) return false
  if (/^https?:\/\/\S+$/.test(text)) return true
  if (text.startsWith('file://')) return true
  return text.startsWith('~/') || (text.startsWith('/') && text !== '/')
}

function isLocalFilePath(value: string): boolean {
  const path = value.startsWith('file://') ? localPath(value) : value
  if (!path || path.startsWith('/media/')) return false
  if (path.startsWith('~/') || path.startsWith('/')) return fileKind(path, '') != null
  return false
}

function localPath(uri: string): string {
  if (uri.startsWith('file://')) {
    try {
      return decodeURIComponent(new URL(uri).pathname)
    } catch {
      return ''
    }
  }
  if (uri.startsWith('~/') || uri.startsWith('/')) return uri
  return ''
}

function fileKind(name: string, mime: string): 'image' | 'text' | null {
  const ext = extension(name)
  if (mime.startsWith('image/') || IMAGE_EXT.has(ext)) return 'image'
  if (mime.startsWith('text/') || mime === 'application/json' || TEXT_EXT.has(ext)) return 'text'
  return null
}

function extension(name: string): string {
  const clean = name.split(/[?#]/)[0] ?? ''
  const base = clean.split(/[/\\]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '')
}

function labelOf(name: string): string {
  const raw = name.split(/[?#]/)[0]?.split(/[/\\]/).pop() || 'file'
  let base = raw
  try {
    base = decodeURIComponent(raw)
  } catch {
    base = raw
  }
  return base.replaceAll('[', '').replaceAll(']', '').trim().slice(0, 120) || 'file'
}

function markdownFor(stored: Stored): string {
  const label = stored.name.replaceAll('[', '').replaceAll(']', '').trim() || (stored.kind === 'image' ? 'image' : 'file')
  return stored.kind === 'image' ? `![${label}](${stored.path})` : `[${label}](${stored.path})`
}

function hasImage(html: string): boolean {
  return /<img\b/i.test(html)
}

function looksLikeHtml(text: string): boolean {
  return /<\/?[a-z][^>]*>/i.test(text)
}

async function htmlText(html: string): Promise<string> {
  const built = fromHtml(html)
  let text = built.text
  for (const image of built.images) {
    if (image.bytes.byteLength === 0 || image.bytes.byteLength > MAX_BYTES) {
      text = text.replaceAll(image.token, '')
      continue
    }
    const saved = await uploadFile({
      name: image.name,
      type: image.type,
      size: image.bytes.byteLength,
      bytes: Promise.resolve(toArrayBuffer(image.bytes)),
    })
    text = text.replaceAll(image.token, saved ? markdownFor(saved) : '')
  }
  return tidyHtml(text)
}

function fromHtml(html: string): { text: string; images: PendingImage[] } {
  if (typeof DOMParser === 'undefined') return { text: stripTags(html), images: [] }
  const images: PendingImage[] = []
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script,style,noscript,meta,link,title').forEach((node) => node.remove())
  return { text: walk(doc.body, false, images), images }
}

const BLOCK = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TR',
  'UL',
])

function walk(node: Node, pre: boolean, images: PendingImage[]): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? ''
    return pre ? text : text.replace(/\s+/g, ' ')
  }
  if (!(node instanceof Element)) return [...node.childNodes].map((child) => walk(child, pre, images)).join('')
  const tag = node.tagName
  if (tag === 'IMG') return imageToken(node.getAttribute('src') ?? '', node.getAttribute('alt') ?? '', images)
  if (tag === 'BR' || tag === 'HR') return '\n'
  const inner = [...node.childNodes].map((child) => walk(child, pre || tag === 'PRE', images)).join('')
  if (tag === 'TD' || tag === 'TH') return `${inner}\t`
  if (BLOCK.has(tag)) return `\n${inner}\n`
  return inner
}

function imageToken(src: string, alt: string, images: PendingImage[]): string {
  const clean = src.trim()
  if (!clean) return ''
  if (clean.startsWith('data:image/')) {
    const parsed = dataImage(clean)
    if (!parsed) return ''
    const token = `\u0000${images.length}\u0000`
    images.push({ token, name: `image.${extensionForMime(parsed.type)}`, type: parsed.type, bytes: parsed.bytes })
    return `\n${token}\n`
  }
  if (!usableSrc(clean)) return ''
  const label = alt.replaceAll('[', '').replaceAll(']', '').trim()
  return `\n![${label}](${clean})\n`
}

function usableSrc(src: string): boolean {
  if (src.startsWith('javascript:') || src.startsWith('data:')) return false
  if (src.startsWith('/') && !src.startsWith('//')) return true
  if (src.startsWith('file://') || src.startsWith('~/')) return true
  try {
    const url = new URL(src)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function dataImage(src: string): { type: string; bytes: Uint8Array } | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\r\n]+)$/i.exec(src.trim())
  if (!match) return null
  try {
    const binary = atob(match[2].replace(/\s/g, ''))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return { type: match[1].toLowerCase(), bytes }
  } catch {
    return null
  }
}

function extensionForMime(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/svg+xml') return 'svg'
  const subtype = mime.split('/')[1] ?? 'png'
  return IMAGE_EXT.has(subtype) ? subtype : 'png'
}

function stripTags(html: string): string {
  return tidyHtml(
    html
      .replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<img\b([^>]*)>/gi, (_match, attrs: string) => {
        const src = /src\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.trim() ?? ''
        const alt = (/alt\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1] ?? '').replaceAll('[', '').replaceAll(']', '')
        return usableSrc(src) ? `\n![${alt}](${src})\n` : ''
      })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|h[1-6]|li|tr|blockquote|pre)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"'),
  )
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

async function uploadFile(file: CapturedFile): Promise<Stored | null> {
  if (file.size > MAX_BYTES) return null
  try {
    const bytes = await file.bytes
    const response = await apiFetch('/api/media', {
      method: 'POST',
      headers: {
        'content-type': file.type || 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name || 'file'),
      },
      body: bytes,
    })
    if (!response.ok) return null
    return readStored(await response.json())
  } catch {
    return null
  }
}

async function importPath(path: string): Promise<Stored | null> {
  try {
    const response = await apiFetch('/api/media/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path }),
    })
    if (!response.ok) return null
    return readStored(await response.json())
  } catch {
    return null
  }
}

function readStored(value: unknown): Stored | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as { path?: unknown; name?: unknown; kind?: unknown }
  if (typeof record.path !== 'string' || !/^\/media\/[A-Za-z0-9_-]{8,32}\.[A-Za-z0-9]{1,8}$/.test(record.path)) return null
  if (typeof record.name !== 'string') return null
  if (record.kind !== 'image' && record.kind !== 'text') return null
  return { path: record.path, name: record.name, kind: record.kind }
}
