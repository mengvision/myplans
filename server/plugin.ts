import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { handleAuth, requireAccess } from './auth.ts'
import { handleMedia } from './media.ts'
import { handleShare } from './shares.ts'

type Next = (error?: unknown) => void
type StoreModule = typeof import('./store.ts')

export function tasksApi(): Plugin {
  let loading: Promise<StoreModule> | null = null
  const loadStore = () => (loading ??= import('./store.ts'))

  return {
    name: 'anye-tasks',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void handle(req, res, next)
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        void handle(req, res, next)
      })
    },
  }

  async function handle(req: IncomingMessage, res: ServerResponse, next: Next) {
    if (await handleAuth(req, res)) return
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    if (pathname === '/api/media' || pathname === '/api/media/import') {
      if (!requireAccess(req, res)) return
      await handleMedia(req, res)
      return
    }
    if (pathname.startsWith('/media/')) {
      await handleMedia(req, res)
      return
    }
    const ownerApi =
      pathname === '/api/tasks' ||
      pathname === '/api/groups' ||
      pathname === '/api/categories' ||
      pathname.startsWith('/api/shares')
    if (ownerApi && !requireAccess(req, res)) return
    if (await handleShare(req, res)) return
    if (pathname !== '/api/tasks' && pathname !== '/api/groups' && pathname !== '/api/categories') {
      next()
      return
    }
    const { openTaskStore, parseCategories, parseGroups, parseTasks, RejectedTasks } = await loadStore()
    const store = openTaskStore()
    try {
      if (pathname === '/api/categories') {
        if (req.method !== 'PUT') {
          res.statusCode = 405
          res.setHeader('allow', 'PUT')
          res.end()
          return
        }
        const raw = await readBody(req, (message) => new RejectedTasks(message))
        let parsed: unknown
        try {
          parsed = JSON.parse(raw)
        } catch {
          throw new RejectedTasks('数据格式不正确')
        }
        store.replaceCategories(parseCategories(parsed))
        send(res, 200, { ok: true })
        return
      }
      if (pathname === '/api/groups') {
        if (req.method !== 'PUT') {
          res.statusCode = 405
          res.setHeader('allow', 'PUT')
          res.end()
          return
        }
        const raw = await readBody(req, (message) => new RejectedTasks(message))
        let parsed: unknown
        try {
          parsed = JSON.parse(raw)
        } catch {
          throw new RejectedTasks('数据格式不正确')
        }
        store.replaceGroups(parseGroups(parsed))
        send(res, 200, { ok: true })
        return
      }
      if (req.method === 'GET') {
        send(res, 200, store.read())
        return
      }
      if (req.method === 'PUT') {
        const raw = await readBody(req, (message) => new RejectedTasks(message))
        let parsed: unknown
        try {
          parsed = JSON.parse(raw)
        } catch {
          throw new RejectedTasks('数据格式不正确')
        }
        store.replaceAll(parseTasks(parsed))
        send(res, 200, { ok: true })
        return
      }
      res.statusCode = 405
      res.setHeader('allow', 'GET, PUT')
      res.end()
    } catch (error) {
      if (res.headersSent) {
        next(error)
        return
      }
      const rejected = error instanceof RejectedTasks
      send(res, rejected ? 400 : 500, {
        error: rejected ? error.message : '没能完成数据库操作',
      })
    }
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function readBody(req: IncomingMessage, rejectWith: (message: string) => Error): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 2_000_000) {
        reject(rejectWith('内容过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}
