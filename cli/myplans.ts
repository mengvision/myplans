#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

type Config = { url: string; token: string }

const args = process.argv.slice(2)
const json = takeFlag('--json')
const at = takeOption('--at')

try {
  await main(args)
} catch (error) {
  console.error(error instanceof Error ? error.message : '命令失败')
  process.exit(1)
}

async function main(argv: string[]) {
  const [cmd, sub, ...rest] = argv
  if (!cmd || cmd === 'help' || cmd === '--help') {
    printHelp()
    return
  }
  if (cmd === 'login') {
    const url = takeOption('--url', rest) ?? 'http://127.0.0.1:5173'
    const token = takeOption('--token', rest)
    if (!token) throw new Error('请提供 --token')
    saveConfig({ url, token })
    console.log('已保存登录信息')
    return
  }
  if (cmd === 'daily') return daily(sub, rest)
  if (cmd === 'plans' || cmd === 'notes' || cmd === 'drafts') return collection(cmd, sub, rest)
  if (cmd === 'groups' && sub === 'list') return show(await api('GET', withAt('/api/groups')))
  if (cmd === 'categories' && sub === 'list') return show(await api('GET', withAt('/api/categories')))
  if (cmd === 'shares') return shares(sub, rest)
  if (cmd === 'history') return history(sub, rest)
  if (cmd === 'audit' && sub === 'list') return show(await api('GET', `/api/audit${query({ limit: rest[0] })}`))
  throw new Error('未知命令，使用 myplans help 查看用法')
}

async function daily(sub: string | undefined, rest: string[]) {
  if (sub === 'week') return show(await api('GET', withAt(`/api/daily/weeks/${encodeURIComponent(rest[0] || 'current')}`)))
  if (sub === 'month') return show(await api('GET', withAt(`/api/daily/months/${encodeURIComponent(rest[0] || 'current')}`)))
  if (sub === 'year') return show(await api('GET', withAt(`/api/daily/years/${encodeURIComponent(rest[0] || 'current')}`)))
  if (sub === 'range') return show(await api('GET', withAt(`/api/daily/range${query({ from: rest[0], to: rest[1] })}`)))
  if (sub === 'search') return show(await api('GET', withAt(`/api/daily/search${query({ q: rest.join(' ') })}`)))
  if (sub === 'day') return show(await api('GET', withAt(`/api/daily/days/${encodeURIComponent(rest[0] ?? '')}`)))
  if (sub === 'append') return show(await api('POST', '/api/daily/append', { text: rest.join(' ') }))
  if (sub === 'get') return show(await api('GET', withAt('/api/daily')))
  throw new Error('用法：myplans daily week|month|year|range|search|day|append')
}

async function collection(kind: string, sub: string | undefined, rest: string[]) {
  if (sub === 'list') return show(await api('GET', withAt(`/api/${kind}`)))
  if (sub === 'get') return show(await api('GET', withAt(`/api/${kind}/${encodeURIComponent(rest[0] ?? '')}`)))
  if (sub === 'create') return show(await api('POST', `/api/${kind}`, { title: rest.join(' ') }))
  if (sub === 'update') {
    const id = rest[0]
    const patch = parsePatch(rest.slice(1))
    return show(await api('PATCH', `/api/${kind}/${encodeURIComponent(id ?? '')}`, patch))
  }
  if (sub === 'delete') return show(await api('DELETE', `/api/${kind}/${encodeURIComponent(rest[0] ?? '')}`))
  throw new Error(`用法：myplans ${kind} list|get|create|update|delete`)
}

async function shares(sub: string | undefined, rest: string[]) {
  const id = rest[0] ?? ''
  if (sub === 'get') return show(await api('GET', `/api/shares/${encodeURIComponent(id)}`))
  if (sub === 'enable') return show(await api('PUT', `/api/shares/${encodeURIComponent(id)}`, { enabled: true }))
  if (sub === 'disable') return show(await api('PUT', `/api/shares/${encodeURIComponent(id)}`, { enabled: false }))
  if (sub === 'rotate') return show(await api('POST', `/api/shares/${encodeURIComponent(id)}/code`))
  throw new Error('用法：myplans shares get|enable|disable|rotate <id>')
}

async function history(sub: string | undefined, rest: string[]) {
  if (sub === 'list') return show(await api('GET', '/api/history'))
  if (sub === 'show') return show(await api('GET', `/api/history/${encodeURIComponent(rest[0] ?? '')}`))
  if (sub === 'restore') return show(await api('POST', `/api/history/${encodeURIComponent(rest[0] ?? '')}/restore`, {}))
  throw new Error('用法：myplans history list|show|restore')
}

async function api(method: string, path: string, body?: unknown) {
  const config = loadConfig()
  const response = await fetch(new URL(path, config.url), {
    method,
    headers: {
      authorization: `Bearer ${config.token}`,
      'content-type': 'application/json',
      'x-myplans-client': 'cli',
      'x-myplans-action': process.argv.slice(2).join(' '),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = payload && typeof payload === 'object' && payload && 'error' in payload ? String((payload as { error: unknown }).error) : `请求失败 ${response.status}`
    throw new Error(message)
  }
  return payload
}

function show(payload: unknown) {
  if (json) {
    console.log(JSON.stringify(payload, null, 2))
    return
  }
  console.log(typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2))
}

function withAt(path: string) {
  if (!at) return path
  return `${path}${path.includes('?') ? '&' : '?'}at=${encodeURIComponent(at)}`
}

function query(values: Record<string, string | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value) params.set(key, value)
  }
  if (at) params.set('at', at)
  const text = params.toString()
  return text ? `?${text}` : ''
}

function parsePatch(parts: string[]) {
  const patch: Record<string, string> = {}
  for (const part of parts) {
    const index = part.indexOf('=')
    if (index === -1) continue
    patch[part.slice(0, index)] = part.slice(index + 1)
  }
  return patch
}

function takeFlag(name: string) {
  const index = args.indexOf(name)
  if (index === -1) return false
  args.splice(index, 1)
  return true
}

function takeOption(name: string, list = args) {
  const index = list.indexOf(name)
  if (index === -1) return undefined
  const value = list[index + 1]
  list.splice(index, 2)
  return value
}

function configPath() {
  return join(homedir(), '.config', 'myplans', 'config.json')
}

function loadConfig(): Config {
  const url = process.env.MYPLANS_URL
  const token = process.env.MYPLANS_TOKEN
  if (url && token) return { url, token }
  try {
    const parsed = JSON.parse(readFileSync(configPath(), 'utf8')) as Config
    if (parsed.url && parsed.token) return { url: url ?? parsed.url, token: token ?? parsed.token }
  } catch {
    // ignore
  }
  throw new Error('请先运行 myplans login，或设置 MYPLANS_URL 与 MYPLANS_TOKEN')
}

function saveConfig(config: Config) {
  mkdirSync(join(homedir(), '.config', 'myplans'), { recursive: true })
  writeFileSync(configPath(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
}

function printHelp() {
  console.log(`myplans login --url <地址> --token mpat_...
myplans daily week|month|year [current]
myplans daily range <from> <to>
myplans daily search <词>
myplans daily append <文字>
myplans plans list|get|create|update|delete
myplans notes ...
myplans drafts ...
myplans history list|show|restore
myplans audit list
读取命令可加 --at <版本或时间>，输出可加 --json`)
}
