import type { IncomingMessage, ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createMyplansMcp } from '../mcp/server.ts'
import { authenticate } from './auth.ts'
import { send } from './http.ts'

export async function handleMcpHttp(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
  if (pathname !== '/mcp') return false
  const actor = authenticate(req)
  const header = req.headers.authorization
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!actor || actor.kind !== 'pat' || !token) {
    send(res, 401, { error: '需要有效的访问令牌' })
    return true
  }
  const host = req.headers.host ?? '127.0.0.1:5173'
  const proto = req.headers['x-forwarded-proto']
  const protocol = (Array.isArray(proto) ? proto[0] : proto)?.split(',')[0]?.trim() || 'http'
  const server = createMyplansMcp({
    url: `${protocol}://${host}`,
    token,
    client: 'mcp-http',
  })
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
  await server.connect(transport)
  await transport.handleRequest(req, res)
  return true
}
