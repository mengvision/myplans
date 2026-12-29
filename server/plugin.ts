import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { authenticate, handleAuth, requireAccess } from './auth.ts'
import { writeAudit } from './audit.ts'
import { ensureHistory, commitNow, currentRev } from './history.ts'
import { handleMedia } from './media.ts'
import { handleMcpHttp } from './mcpHttp.ts'
import { handlePat } from './pat.ts'
import { handleResources } from './resources.ts'
import { handleShare } from './shares.ts'
import { HttpError, readBody, send } from './http.ts'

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
    if (await handleMcpHttp(req, res)) return
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    const actor = authenticate(req)

    if (pathname.startsWith('/api/pats')) {
      await handlePat(req, res, actor)
      return
    }
    if (pathname === '/api/media' || pathname === '/api/media/import') {
      if (!requireAccess(req, res)) return
      await handleMedia(req, res)
      return
    }
    if (pathname.startsWith('/media/')) {
      await handleMedia(req, res)
      return
    }

    if (actor && (await handleResources(req, res, actor))) return
    if (pathname.startsWith('/api/') && pathname !== '/api/tasks' && !pathname.startsWith('/api/shares') && pathname !== '/api/groups' && pathname !== '/api/categories') {
      if (!actor && (pathname.startsWith('/api/daily') || pathname.startsWith('/api/plans') || pathname.startsWith('/api/notes') || pathname.startsWith('/api/drafts') || pathname.startsWith('/api/history') || pathname.startsWith('/api/audit') || pathname === '/api/sync' || pathname === '/api/order')) {
        send(res, 401, { error: '需要登录' })
        writeAudit({ req, actor: null, status: 401 })
        return
      }
    }

    const ownerApi =
      pathname === '/api/tasks' ||
      pathname === '/api/groups' ||
      pathname === '/api/categories' ||
      pathname.startsWith('/api/shares')
    if (ownerApi) {
      const needed =
        pathname === '/api/groups' || pathname === '/api/categories'
          ? req.method === 'GET'
            ? 'meta:read'
            : 'meta:write'
          : pathname.startsWith('/api/shares')
            ? req.method === 'GET'
              ? 'shares:read'
              : 'shares:write'
            : undefined
      const allowed = requireAccess(req, res, needed)
      if (!allowed) {
        writeAudit({ req, actor, status: actor ? 403 : 401 })
        return
      }
    }
    if (pathname.startsWith('/api/shares/') && req.method !== 'GET') {
      const handled = await handleShare(req, res)
      if (handled && actor && (res.statusCode || 200) < 400) {
        const taskId = pathname.split('/')[3] ?? ''
        const rev = commitNow({ actor, source: clientOf(req) }, [`share:${taskId}`], '更新分享')
        writeAudit({ req, actor, status: res.statusCode || 200, action: '更新分享', resource: 'share', resourceId: taskId, rev })
      }
      if (handled) return
    } else if (await handleShare(req, res)) {
      return
    }

    if (pathname !== '/api/tasks' && pathname !== '/api/groups' && pathname !== '/api/categories') {
      next()
      return
    }
    const { openTaskStore, parseCategories, parseGroups, parseTasks, RejectedTasks } = await loadStore()
    const store = openTaskStore()
    try {
      ensureHistory()
      if (pathname === '/api/categories' || pathname === '/api/groups') {
        // GET 已由 resources 处理；这里保留旧的 PUT 给尚未迁移的客户端
        if (req.method !== 'PUT') {
          res.statusCode = 405
          res.setHeader('allow', 'GET, PUT')
          res.end()
          return
        }
        const raw = await readBody(req)
        let parsed: unknown
        try {
          parsed = JSON.parse(raw)
        } catch {
          throw new RejectedTasks('数据格式不正确')
        }
        if (pathname === '/api/categories') store.replaceCategories(parseCategories(parsed))
        else store.replaceGroups(parseGroups(parsed))
        const rev = actor ? commitNow({ actor, source: clientOf(req) }, [`${pathname === '/api/groups' ? 'groups:groups' : 'categories:categories'}`], '更新元数据') : currentRev()
        send(res, 200, { ok: true, rev })
        if (actor) writeAudit({ req, actor, status: 200, rev })
        return
      }
      if (req.method === 'GET') {
        const payload = store.read()
        send(res, 200, { ...payload, rev: currentRev() })
        if (actor) writeAudit({ req, actor, status: 200, action: '读取工作区', resource: 'workspace' })
        return
      }
      if (req.method === 'PUT') {
        const raw = await readBody(req)
        let parsed: unknown
        try {
          parsed = JSON.parse(raw)
        } catch {
          throw new RejectedTasks('数据格式不正确')
        }
        store.replaceAll(parseTasks(parsed))
        const rev = actor
          ? commitNow(
              { actor, source: clientOf(req) },
              store.read().tasks.map((task) => `${task.category === 'log' ? 'daily' : 'task'}:${task.id}`),
              '整表写入',
            )
          : currentRev()
        send(res, 200, { ok: true, rev })
        if (actor) writeAudit({ req, actor, status: 200, rev })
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
      const rejected = error instanceof RejectedTasks || error instanceof HttpError
      send(res, rejected ? 400 : 500, {
        error: rejected ? error.message : '没能完成数据库操作',
      })
    }
  }
}

function clientOf(req: IncomingMessage): string {
  const value = req.headers['x-myplans-client']
  return (Array.isArray(value) ? value[0] : value ?? 'api').trim() || 'api'
}
