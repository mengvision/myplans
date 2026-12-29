import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createMyplansMcp } from './server.ts'

const url = process.env.MYPLANS_URL ?? 'http://127.0.0.1:5173'
const token = process.env.MYPLANS_TOKEN ?? ''
if (!token) {
  console.error('请设置 MYPLANS_TOKEN')
  process.exit(1)
}

const server = createMyplansMcp({ url, token, client: 'mcp-stdio' })
const transport = new StdioServerTransport()
await server.connect(transport)
