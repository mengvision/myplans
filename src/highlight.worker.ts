import { createHighlighter } from 'shiki'

type Request = { id: number; source: string; theme?: 'light-plus' | 'dark-plus' }
type Token = { start: number; end: number; color: string; style: number }

let highlighter: ReturnType<typeof createHighlighter> | null = null

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, source, theme } = event.data
  void color(source, theme === 'dark-plus' ? 'dark-plus' : 'light-plus').then((tokens) => {
    self.postMessage({ id, tokens })
  })
}

async function color(source: string, theme: 'light-plus' | 'dark-plus'): Promise<Token[][]> {
  highlighter ??= createHighlighter({
    themes: ['light-plus', 'dark-plus'],
    langs: ['markdown', 'python', 'bash', 'json', 'sql', 'javascript', 'typescript', 'html', 'css', 'yaml'],
  })
  const engine = await highlighter
  const { tokens } = engine.codeToTokens(source, { lang: 'markdown', theme })
  const starts: number[] = []
  let at = 0
  for (const line of source.split('\n')) {
    starts.push(at)
    at += line.length + 1
  }
  return tokens.map((line, index) => {
    const base = starts[index] ?? 0
    const painted: Token[] = []
    for (const token of line) {
      if (!token.content) continue
      const start = token.offset - base
      painted.push({
        start,
        end: start + token.content.length,
        color: token.color ?? '',
        style: token.fontStyle ?? 0,
      })
    }
    return painted
  })
}
