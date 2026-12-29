import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

type ClientKind = 'mcp-stdio' | 'mcp-http'

export function createMyplansMcp(options: { url: string; token: string; client: ClientKind }) {
  const server = new McpServer({ name: 'myplans', version: '0.1.0' })
  const at = z.string().optional().describe('版本号或时间，用于回看过去某一版')

  const get = (path: string, action: string) => call(options, 'GET', path, action)
  const send = (method: string, path: string, action: string, body?: unknown) => call(options, method, path, action, body)

  server.registerTool('daily_get_week', {
    description: '读取 Daily 的某一周。不传 week 时取当前 ISO 周（周一到周日）。可用于写周报。',
    inputSchema: { week: z.string().optional().describe('YYYY-Www、current 或 last'), at },
  }, async ({ week, at: when }) => text(await get(`/api/daily/weeks/${encodeURIComponent(week || 'current')}${qs({ at: when })}`, 'daily_get_week')))

  server.registerTool('daily_get_month', {
    description: '读取 Daily 的某一月。不传 month 时取当前月。可用于写月报。',
    inputSchema: { month: z.string().optional().describe('YYYY-MM、current 或 last'), at },
  }, async ({ month, at: when }) => text(await get(`/api/daily/months/${encodeURIComponent(month || 'current')}${qs({ at: when })}`, 'daily_get_month')))

  server.registerTool('daily_get_year', {
    description: '读取 Daily 的某一年。不传 year 时取今年。可用于写年报或个人分析。',
    inputSchema: { year: z.string().optional().describe('YYYY、current 或 last'), at },
  }, async ({ year, at: when }) => text(await get(`/api/daily/years/${encodeURIComponent(year || 'current')}${qs({ at: when })}`, 'daily_get_year')))

  server.registerTool('daily_get_range', {
    description: '按起止日期读取 Daily。',
    inputSchema: { from: z.string(), to: z.string(), at },
  }, async ({ from, to, at: when }) => text(await get(`/api/daily/range${qs({ from, to, at: when })}`, 'daily_get_range')))

  server.registerTool('daily_search', {
    description: '在 Daily 中搜索关键词，可限定周、月、年或日期区间。',
    inputSchema: {
      q: z.string(),
      week: z.string().optional(),
      month: z.string().optional(),
      year: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      at,
    },
  }, async (args) => text(await get(`/api/daily/search${qs(args)}`, 'daily_search')))

  server.registerTool('daily_get_day', {
    description: '读取 Daily 某一天。',
    inputSchema: { date: z.string(), at },
  }, async ({ date, at: when }) => text(await get(`/api/daily/days/${encodeURIComponent(date)}${qs({ at: when })}`, 'daily_get_day')))

  server.registerTool('daily_append', {
    description: '向 Daily 某一天追加内容。不传 date 时追加到今天。',
    inputSchema: { text: z.string(), date: z.string().optional() },
  }, async ({ text: body, date }) => text(await send('POST', '/api/daily/append', 'daily_append', { text: body, date })))

  server.registerTool('daily_replace_day', {
    description: '替换 Daily 某一天的正文。',
    inputSchema: { date: z.string(), body: z.string() },
  }, async ({ date, body }) => text(await send('PATCH', `/api/daily/days/${encodeURIComponent(date)}`, 'daily_replace_day', { body })))

  server.registerTool('daily_get', {
    description: '读取整篇 Daily。写报告时优先用按周、按月、按年的工具。',
    inputSchema: { at },
  }, async ({ at: when }) => text(await get(`/api/daily${qs({ at: when })}`, 'daily_get')))

  addCrud(server, options, 'plans', '计划', at)
  addCrud(server, options, 'notes', '感想', at)
  addCrud(server, options, 'drafts', '草稿', at)

  server.registerTool('groups_list', {
    description: '列出状态分组。',
    inputSchema: { at },
  }, async ({ at: when }) => text(await get(`/api/groups${qs({ at: when })}`, 'groups_list')))

  server.registerTool('groups_replace', {
    description: '整表替换状态分组。',
    inputSchema: { groups: z.array(z.object({ id: z.string(), name: z.string(), color: z.string() })) },
  }, async ({ groups }) => text(await send('PUT', '/api/groups', 'groups_replace', groups)))

  server.registerTool('categories_list', {
    description: '列出分类。',
    inputSchema: { at },
  }, async ({ at: when }) => text(await get(`/api/categories${qs({ at: when })}`, 'categories_list')))

  server.registerTool('categories_replace', {
    description: '整表替换分类。',
    inputSchema: { categories: z.array(z.object({ id: z.string(), name: z.string() })) },
  }, async ({ categories }) => text(await send('PUT', '/api/categories', 'categories_replace', categories)))

  server.registerTool('shares_get', {
    description: '查看某一页的分享状态。',
    inputSchema: { id: z.string() },
  }, async ({ id }) => text(await get(`/api/shares/${encodeURIComponent(id)}`, 'shares_get')))

  server.registerTool('shares_enable', {
    description: '打开某一页的分享。',
    inputSchema: { id: z.string() },
  }, async ({ id }) => text(await send('PUT', `/api/shares/${encodeURIComponent(id)}`, 'shares_enable', { enabled: true })))

  server.registerTool('shares_disable', {
    description: '关闭某一页的分享。',
    inputSchema: { id: z.string() },
  }, async ({ id }) => text(await send('PUT', `/api/shares/${encodeURIComponent(id)}`, 'shares_disable', { enabled: false })))

  server.registerTool('shares_rotate', {
    description: '更换某一页的分享认证码。',
    inputSchema: { id: z.string() },
  }, async ({ id }) => text(await send('POST', `/api/shares/${encodeURIComponent(id)}/code`, 'shares_rotate')))

  server.registerTool('history_list', {
    description: '列出历史版本。',
    inputSchema: { limit: z.number().optional(), before: z.number().optional() },
  }, async ({ limit, before }) => text(await get(`/api/history${qs({ limit, before })}`, 'history_list')))

  server.registerTool('history_get', {
    description: '查看某一个历史版本的内容。',
    inputSchema: { rev: z.number() },
  }, async ({ rev }) => text(await get(`/api/history/${rev}`, 'history_get')))

  server.registerTool('history_restore', {
    description: '恢复到某一历史版本。可只恢复一条记录或整篇 Daily。恢复会生成新版本。',
    inputSchema: { rev: z.number(), resource: z.string().optional(), id: z.string().optional() },
  }, async ({ rev, resource, id }) => text(await send('POST', `/api/history/${rev}/restore`, 'history_restore', { resource, id })))

  server.registerTool('audit_list', {
    description: '查看审计日志。',
    inputSchema: { limit: z.number().optional(), source: z.string().optional(), patId: z.string().optional() },
  }, async ({ limit, source, patId }) => text(await get(`/api/audit${qs({ limit, client: source, patId })}`, 'audit_list')))

  return server
}

function addCrud(
  server: McpServer,
  options: { url: string; token: string; client: ClientKind },
  kind: 'plans' | 'notes' | 'drafts',
  label: string,
  at: z.ZodOptional<z.ZodString>,
) {
  const get = (path: string, action: string) => call(options, 'GET', path, action)
  const send = (method: string, path: string, action: string, body?: unknown) => call(options, method, path, action, body)
  server.registerTool(`${kind}_list`, {
    description: `列出${label}。`,
    inputSchema: { at },
  }, async ({ at: when }) => text(await get(`/api/${kind}${qs({ at: when })}`, `${kind}_list`)))
  server.registerTool(`${kind}_get`, {
    description: `读取一条${label}。`,
    inputSchema: { id: z.string(), at },
  }, async ({ id, at: when }) => text(await get(`/api/${kind}/${encodeURIComponent(id)}${qs({ at: when })}`, `${kind}_get`)))
  server.registerTool(`${kind}_create`, {
    description: `新建一条${label}。`,
    inputSchema: {
      title: z.string().optional(),
      body: z.string().optional(),
      status: z.string().optional(),
      category: z.string().optional(),
      due: z.string().optional(),
      tags: z.array(z.string()).optional(),
    },
  }, async (args) => text(await send('POST', `/api/${kind}`, `${kind}_create`, args)))
  server.registerTool(`${kind}_update`, {
    description: `更新一条${label}。`,
    inputSchema: {
      id: z.string(),
      title: z.string().optional(),
      body: z.string().optional(),
      status: z.string().optional(),
      category: z.string().optional(),
      due: z.string().optional(),
      tags: z.array(z.string()).optional(),
    },
  }, async ({ id, ...patch }) => text(await send('PATCH', `/api/${kind}/${encodeURIComponent(id)}`, `${kind}_update`, patch)))
  server.registerTool(`${kind}_delete`, {
    description: `删除一条${label}。`,
    inputSchema: { id: z.string() },
  }, async ({ id }) => text(await send('DELETE', `/api/${kind}/${encodeURIComponent(id)}`, `${kind}_delete`)))
  server.registerTool(`${kind}_search`, {
    description: `按关键词搜索${label}。`,
    inputSchema: { q: z.string(), at },
  }, async ({ q, at: when }) => {
    const payload = await get(`/api/${kind}${qs({ at: when })}`, `${kind}_search`)
    const tasks = Array.isArray((payload as { tasks?: unknown }).tasks) ? (payload as { tasks: Array<Record<string, unknown>> }).tasks : []
    const needle = q.trim().toLowerCase()
    return text({ tasks: tasks.filter((task) => JSON.stringify(task).toLowerCase().includes(needle)) })
  })
}

async function call(
  options: { url: string; token: string; client: ClientKind },
  method: string,
  path: string,
  action: string,
  body?: unknown,
) {
  const response = await fetch(new URL(path, options.url), {
    method,
    headers: {
      authorization: `Bearer ${options.token}`,
      'content-type': 'application/json',
      'x-myplans-client': options.client,
      'x-myplans-action': action,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload: unknown = await response.json().catch(() => ({ error: '返回无法识别' }))
  if (!response.ok) {
    const message = payload && typeof payload === 'object' && 'error' in payload ? String((payload as { error: unknown }).error) : `请求失败 ${response.status}`
    throw new Error(message)
  }
  return payload
}

function text(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] }
}

function qs(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === '') continue
    params.set(key, String(value))
  }
  const textValue = params.toString()
  return textValue ? `?${textValue}` : ''
}
