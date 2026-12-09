export type LineToken = { start: number; end: number; color: string; style: number }

let worker: Worker | null = null
let nextId = 0

export function highlightLog(source: string, theme: 'light-plus' | 'dark-plus' = 'light-plus'): Promise<LineToken[][]> {
  worker ??= new Worker(new URL('./highlight.worker.ts', import.meta.url), { type: 'module' })
  const id = ++nextId
  const current = worker
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<{ id: number; tokens: LineToken[][] }>) => {
      if (event.data.id !== id) return
      current.removeEventListener('message', onMessage)
      current.removeEventListener('error', onError)
      resolve(event.data.tokens)
    }
    const onError = () => {
      current.removeEventListener('message', onMessage)
      current.removeEventListener('error', onError)
      reject(new Error('语法高亮失败'))
    }
    current.addEventListener('message', onMessage)
    current.addEventListener('error', onError)
    current.postMessage({ id, source, theme })
  })
}
