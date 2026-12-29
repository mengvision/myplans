import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { storeCodeStyle, useCodeStyle, type CodeStyle } from '../codeStyle.ts'
import { apiFetch, changePassword, currentUsername, logout } from '../session.ts'

type Panel = 'account' | 'editor' | 'tokens' | 'audit' | 'history' | 'docs'

const nav: Array<{ id: Panel; label: string; hint: string }> = [
  { id: 'account', label: '账号', hint: '密码与退出' },
  { id: 'editor', label: '编辑器', hint: '代码块与快捷键' },
  { id: 'tokens', label: '访问令牌', hint: '给 CLI 和 MCP' },
  { id: 'audit', label: '审计日志', hint: '谁在何时做了什么' },
  { id: 'history', label: '历史版本', hint: '回看与恢复' },
  { id: 'docs', label: 'MCP 与 CLI', hint: '接入说明' },
]

export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [panel, setPanel] = useState<Panel>('account')
  const codeStyle = useCodeStyle()

  useEffect(() => {
    if (!open) return
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  useEffect(() => {
    document.querySelector('.settings-main')?.scrollTo(0, 0)
  }, [panel])

  if (!open) return null

  return createPortal(
    <div className="settings-scrim" onClick={onClose}>
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onClick={(event) => event.stopPropagation()}
      >
        <aside className="settings-nav">
          <div className="settings-nav-head">
            <p className="settings-kicker">设置</p>
            <strong>{currentUsername() || '账号'}</strong>
          </div>
          <nav aria-label="设置分类">
            {nav.map((item) => (
              <button
                key={item.id}
                type="button"
                className={panel === item.id ? 'settings-nav-item active' : 'settings-nav-item'}
                onClick={() => setPanel(item.id)}
              >
                <span>{item.label}</span>
                <small>{item.hint}</small>
              </button>
            ))}
          </nav>
          <button type="button" className="settings-nav-item logout" onClick={() => void logout()}>
            <span>退出登录</span>
          </button>
        </aside>
        <button type="button" className="settings-close" onClick={onClose} aria-label="关闭设置">
          关闭
        </button>
        <section className="settings-main">
          {panel === 'account' && <AccountPanel />}
          {panel === 'editor' && <EditorSettings style={codeStyle} />}
          {panel === 'tokens' && <TokenPanel onOpenDocs={() => setPanel('docs')} />}
          {panel === 'audit' && <AuditPanel />}
          {panel === 'history' && <HistoryPanel />}
          {panel === 'docs' && <DocsPanel />}
        </section>
      </div>
    </div>,
    document.body,
  )
}

function AccountPanel() {
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const currentPassword = String(form.get('current') ?? '')
    const newPassword = String(form.get('next') ?? '')
    const confirm = String(form.get('confirm') ?? '')
    if (newPassword !== confirm) {
      setError('两次密码不一致')
      return
    }
    setBusy(true)
    setError('')
    try {
      await changePassword(currentPassword, newPassword)
      setDone(true)
      event.currentTarget.reset()
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : '没能修改密码')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="settings-page">
      <header className="settings-hero">
        <h2>账号</h2>
        <p>这个账号用来打开网页。CLI 和 Cursor 请另外创建访问令牌。</p>
      </header>
      {done && <p className="settings-banner">密码已更新。</p>}
      <form className="settings-card" onSubmit={(event) => void submit(event)}>
        <h3>修改密码</h3>
        <label>
          当前密码
          <input name="current" type="password" autoComplete="current-password" required />
        </label>
        <label>
          新密码
          <input name="next" type="password" autoComplete="new-password" required minLength={8} />
        </label>
        <label>
          再输入一次
          <input name="confirm" type="password" autoComplete="new-password" required minLength={8} />
        </label>
        {error && <p className="account-error">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}>
          保存密码
        </button>
      </form>
    </div>
  )
}

const shortcuts = [
  ['N', '新建当前页的一条'],
  ['Ctrl/⌘ Shift =', '打开或关闭计算器'],
  ['Esc', '离开输入；全屏先收回，再返回'],
  ['/', '在正文里补 Markdown'],
  ['Ctrl/⌘ S', '不用按，改动会自动保存'],
  ['Ctrl/⌘ Z', '在 Daily 里撤销'],
] as const

const sourceShortcuts = [
  ['Alt ↑/↓', '上移/下移行'],
  ['Shift Alt ↑/↓', '向上/向下复制行'],
  ['Ctrl Shift K', '删除当前行'],
  ['Ctrl Enter', '下方插入空行'],
  ['Ctrl Shift Enter', '上方插入空行'],
  ['Ctrl [ / ]', '减少/增加缩进'],
  ['Alt Z', '切换自动换行'],
  ['Ctrl Alt ↑/↓', '向上/向下加光标'],
  ['Alt 点击', '在点击处加光标'],
  ['Ctrl D', '选中下一处相同词'],
  ['Ctrl Shift L', '选中全部相同词'],
  ['Shift Alt I', '每行末尾加光标'],
  ['Ctrl U', '撤销上一次加光标'],
  ['Ctrl F / H', '当前笔记查找/替换'],
  ['Ctrl Shift F / H', '全部笔记查找/替换'],
  ['Alt Enter', '选中所有匹配'],
  ['Shift Alt F', '去掉行尾空格'],
  ['Ctrl /', '切换行注释'],
] as const

function EditorSettings({ style }: { style: CodeStyle }) {
  return (
    <div className="settings-page">
      <header className="settings-hero">
        <h2>编辑器</h2>
        <p>代码块外观和常用快捷键。改动会立刻生效。</p>
      </header>
      <fieldset className="code-style">
        <legend>代码块样式</legend>
        <StyleChoice value="vscode-light" current={style} name="浅色" detail="深字浅底，接近 VS Code Light+" swatch="light" />
        <StyleChoice value="vscode-dark" current={style} name="深色" detail="浅字深底，接近 VS Code Dark+" swatch="dark" />
      </fieldset>
      <div className="settings-card">
        <h3>快捷键</h3>
        <ul className="shortcut-list">
          {shortcuts.map(([keys, label]) => (
            <li key={keys}>
              <kbd>{keys}</kbd>
              <span>{label}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="settings-card">
        <h3>Daily 源码</h3>
        <ul className="shortcut-list">
          {sourceShortcuts.map(([keys, label]) => (
            <li key={keys}>
              <kbd>{keys}</kbd>
              <span>{label}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

const scopeGroups = [
  { id: 'daily', label: 'Daily', read: 'daily:read', write: 'daily:write' },
  { id: 'plans', label: '计划', read: 'plans:read', write: 'plans:write' },
  { id: 'notes', label: '感想', read: 'notes:read', write: 'notes:write' },
  { id: 'drafts', label: '草稿', read: 'drafts:read', write: 'drafts:write' },
  { id: 'meta', label: '分组与分类', read: 'meta:read', write: 'meta:write' },
  { id: 'shares', label: '分享', read: 'shares:read', write: 'shares:write' },
  { id: 'audit', label: '审计日志', read: 'audit:read' },
  { id: 'history-read', label: '历史回看', read: 'history:read' },
  { id: 'history-restore', label: '历史恢复', write: 'history:restore' },
] as const

function TokenPanel({ onOpenDocs }: { onOpenDocs: () => void }) {
  const [name, setName] = useState('Cursor')
  const [scopes, setScopes] = useState<string[]>(allScopes())
  const [created, setCreated] = useState<{ token: string; name: string } | null>(null)
  const [pats, setPats] = useState<Array<{ id: string; name: string; scopes: string[]; createdAt: number; lastUsedAt: number | null; revokedAt: number | null }>>([])
  const [error, setError] = useState('')
  const origin = window.location.origin
  const createdRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void refresh()
  }, [])

  useEffect(() => {
    if (created) createdRef.current?.scrollIntoView({ block: 'start' })
  }, [created])

  async function refresh() {
    const response = await apiFetch('/api/pats')
    const payload: unknown = await response.json().catch(() => null)
    if (!response.ok || !isRecord(payload) || !Array.isArray(payload.pats)) {
      setError('没能读取访问令牌')
      return
    }
    setPats(payload.pats.filter(isPat))
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const response = await apiFetch('/api/pats', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-myplans-action': 'create-pat' },
      body: JSON.stringify({ name, scopes }),
    })
    const payload: unknown = await response.json().catch(() => null)
    if (!response.ok || !isRecord(payload) || typeof payload.token !== 'string') {
      setError(isRecord(payload) && typeof payload.error === 'string' ? payload.error : '没能创建访问令牌')
      return
    }
    setCreated({ token: payload.token, name })
    await refresh()
  }

  async function revoke(id: string) {
    const response = await apiFetch(`/api/pats/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!response.ok) {
      setError('没能吊销访问令牌')
      return
    }
    await refresh()
  }

  function toggle(scope: string) {
    setScopes((current) => (current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope]))
  }

  const mcpConfig = created
    ? JSON.stringify(
        {
          mcpServers: {
            myplans: {
              url: `${origin}/mcp`,
              headers: { Authorization: `Bearer ${created.token}` },
            },
          },
        },
        null,
        2,
      )
    : ''
  const cliLogin = created ? `npm run myplans -- login --url ${origin} --token ${created.token}` : ''

  return (
    <div className="settings-page">
      <header className="settings-hero">
        <h2>访问令牌</h2>
        <p>给 Cursor、CLI 或脚本用。网页登录不会用到这些令牌。明文只在创建时显示一次。</p>
      </header>

      {created && (
        <div className="settings-card token-created" ref={createdRef}>
          <p className="settings-kicker">刚创建的令牌</p>
          <h3>{created.name}</h3>
          <p>请立即复制。离开这一页后无法再看到完整令牌。</p>
          <CopyBlock label="Personal Access Token" value={created.token} wrap />
          <CopyBlock label="Cursor MCP 配置" value={mcpConfig} hint="写到 ~/.cursor/mcp.json，或项目里的 .cursor/mcp.json，然后在 Cursor 里重载 MCP。地址用的是当前网站。" />
          <CopyBlock label="CLI 登录" value={cliLogin} wrap />
          <p>本机开发如果不用 HTTP，也可以改用 stdio。完整步骤在说明页。</p>
          <button type="button" className="btn" onClick={onOpenDocs}>
            查看 MCP 与 CLI 说明
          </button>
        </div>
      )}

      <form className="settings-card" onSubmit={(event) => void create(event)}>
        <h3>创建令牌</h3>
        <label>
          名称
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如 Cursor" required />
        </label>
        <div className="scope-table" role="group" aria-label="权限">
          <div className="scope-table-head">
            <span>资源</span>
            <span>读取</span>
            <span>写入</span>
          </div>
          {scopeGroups.map((group) => (
            <div key={group.id} className="scope-table-row">
              <span>{group.label}</span>
              {'read' in group && group.read ? (
                <label>
                  <input type="checkbox" checked={scopes.includes(group.read)} onChange={() => toggle(group.read)} />
                  <span className="sr-only">{group.label} 读取</span>
                </label>
              ) : (
                <span />
              )}
              {'write' in group && group.write ? (
                <label>
                  <input type="checkbox" checked={scopes.includes(group.write)} onChange={() => toggle(group.write)} />
                  <span className="sr-only">{group.label} 写入</span>
                </label>
              ) : (
                <span />
              )}
            </div>
          ))}
        </div>
        {error && <p className="account-error">{error}</p>}
        <button type="submit" className="btn primary">
          创建令牌
        </button>
      </form>

      <div className="settings-card">
        <h3>已有令牌</h3>
        {pats.length === 0 ? (
          <p className="settings-empty">还没有令牌。</p>
        ) : (
          <ul className="token-list">
            {pats.map((pat) => (
              <li key={pat.id}>
                <div>
                  <strong>{pat.name}</strong>
                  <small>
                    {pat.revokedAt ? '已吊销' : '有效'} · {new Date(pat.createdAt).toLocaleString()}
                    {pat.lastUsedAt ? ` · 最近使用 ${new Date(pat.lastUsedAt).toLocaleString()}` : ''}
                  </small>
                </div>
                {!pat.revokedAt && (
                  <button type="button" className="btn danger" onClick={() => void revoke(pat.id)}>
                    吊销
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function AuditPanel() {
  const [entries, setEntries] = useState<Array<{ id: number; createdAt: number; source: string; actorName: string; action: string; status: number; rev: number | null }>>([])
  const [error, setError] = useState('')
  useEffect(() => {
    apiFetch('/api/audit?limit=50')
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null)
        if (!response.ok || !isRecord(payload) || !Array.isArray(payload.entries)) throw new Error('没能读取审计日志')
        setEntries(payload.entries.filter(isAudit))
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '没能读取审计日志'))
  }, [])
  return (
    <div className="settings-page">
      <header className="settings-hero">
        <h2>审计日志</h2>
        <p>浏览器、CLI 和 MCP 的访问记录。不含令牌明文，也不含正文。</p>
      </header>
      {error && <p className="account-error">{error}</p>}
      <div className="settings-card">
        {entries.length === 0 ? (
          <p className="settings-empty">还没有记录。</p>
        ) : (
          <ul className="audit-list">
            {entries.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.action}</strong>
                <small>
                  {new Date(entry.createdAt).toLocaleString()} · {entry.source} · {entry.actorName || '未知'} · {entry.status}
                  {entry.rev ? ` · rev ${entry.rev}` : ''}
                </small>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function HistoryPanel() {
  const [revisions, setRevisions] = useState<Array<{ rev: number; createdAt: number; actorName: string; source: string; summary: string }>>([])
  const [detail, setDetail] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    apiFetch('/api/history?limit=50')
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null)
        if (!response.ok || !isRecord(payload) || !Array.isArray(payload.revisions)) throw new Error('没能读取历史版本')
        setRevisions(payload.revisions.filter(isRevision))
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '没能读取历史版本'))
  }, [])

  async function show(rev: number) {
    const response = await apiFetch(`/api/history/${rev}`)
    const payload: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      setError('没能读取这一版')
      return
    }
    setDetail(JSON.stringify(payload, null, 2).slice(0, 4000))
  }

  async function restore(rev: number) {
    if (!window.confirm(`恢复到 rev ${rev}？当前内容会写成一个新版本。`)) return
    const response = await apiFetch(`/api/history/${rev}/restore`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-myplans-action': 'restore-history' },
      body: '{}',
    })
    if (!response.ok) {
      setError('没能恢复这一版')
      return
    }
    window.location.reload()
  }

  return (
    <div className="settings-page">
      <header className="settings-hero">
        <h2>历史版本</h2>
        <p>每次写入都会留下版本。恢复会生成新版本，旧记录还在。</p>
      </header>
      {error && <p className="account-error">{error}</p>}
      <div className="settings-card">
        <ul className="audit-list">
          {revisions.map((revision) => (
            <li key={revision.rev}>
              <div className="history-row">
                <div>
                  <strong>rev {revision.rev}</strong>
                  <small>
                    {new Date(revision.createdAt).toLocaleString()} · {revision.source} · {revision.summary}
                  </small>
                </div>
                <span className="account-actions">
                  <button type="button" className="btn" onClick={() => void show(revision.rev)}>
                    查看
                  </button>
                  <button type="button" className="btn" onClick={() => void restore(revision.rev)}>
                    恢复
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
        {detail && <pre className="account-detail">{detail}</pre>}
      </div>
    </div>
  )
}

function DocsPanel() {
  const origin = typeof window === 'undefined' ? 'http://127.0.0.1:5173' : window.location.origin
  return (
    <div className="settings-page docs-page">
      <header className="settings-hero">
        <h2>MCP 与 CLI</h2>
        <p>不用打开网页，也能让 Cursor 或命令行读写 Daily、计划和历史。</p>
      </header>
      <DocSection title="先创建令牌">
        <p>在「访问令牌」里新建一个 PAT。给 Cursor 用时，至少勾选需要的读取权限；要让 Agent 改内容，再勾选对应写入。</p>
      </DocSection>
      <DocSection title="配置 Cursor MCP">
        <p>部署在 Docker 或服务器上时，用 HTTP 方式。把下面内容写入 `~/.cursor/mcp.json`，把令牌换成你刚创建的那一个，然后在 Cursor 里重载 MCP。</p>
        <CopyBlock
          label="mcp.json"
          value={JSON.stringify(
            {
              mcpServers: {
                myplans: {
                  url: `${origin}/mcp`,
                  headers: { Authorization: 'Bearer mpat_你的令牌' },
                },
              },
            },
            null,
            2,
          )}
        />
        <p>如果是在这台电脑上开发，也可以用本地 stdio：命令 `npm run mcp`，环境变量 `MYPLANS_URL` 和 `MYPLANS_TOKEN`。</p>
      </DocSection>
      <DocSection title="使用 CLI">
        <CopyBlock label="登录" value={`npm run myplans -- login --url ${origin} --token mpat_你的令牌`} wrap />
        <CopyBlock
          label="常用命令"
          value={`npm run myplans -- daily week
npm run myplans -- daily month
npm run myplans -- daily year
npm run myplans -- plans list
npm run myplans -- history list`}
        />
        <p>不写周、月、年时，分别取当前周、当前月和今年。读命令可加 `--at` 回看过去某一版，加 `--json` 方便脚本处理。</p>
      </DocSection>
      <DocSection title="Agent 可以做什么">
        <p>读取当前周、月、年的 Daily 来写周报、月报、年报；列出或更新计划、感想、草稿；查看审计和历史。缺权限时会返回没有这项权限。</p>
      </DocSection>
    </div>
  )
}

function DocSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-card">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

function CopyBlock({ label, value, hint, wrap }: { label: string; value: string; hint?: string; wrap?: boolean }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className={wrap ? 'copy-block wrap' : 'copy-block'}>
      <div className="copy-block-head">
        <span>{label}</span>
        <button type="button" className="btn" onClick={() => void copy()}>
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      {hint && <p>{hint}</p>}
      <pre>{value}</pre>
    </div>
  )
}

function allScopes(): string[] {
  const scopes: string[] = []
  for (const group of scopeGroups) {
    if ('read' in group && group.read) scopes.push(group.read)
    if ('write' in group && group.write) scopes.push(group.write)
  }
  return scopes
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isPat(
  value: unknown,
): value is { id: string; name: string; scopes: string[]; createdAt: number; lastUsedAt: number | null; revokedAt: number | null } {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' && Array.isArray(value.scopes)
}

function isAudit(value: unknown): value is { id: number; createdAt: number; source: string; actorName: string; action: string; status: number; rev: number | null } {
  return isRecord(value) && typeof value.id === 'number' && typeof value.action === 'string'
}

function isRevision(value: unknown): value is { rev: number; createdAt: number; actorName: string; source: string; summary: string } {
  return isRecord(value) && typeof value.rev === 'number' && typeof value.summary === 'string'
}

function StyleChoice({
  value,
  current,
  name,
  detail,
  swatch,
}: {
  value: CodeStyle
  current: CodeStyle
  name: string
  detail: string
  swatch: 'light' | 'dark'
}) {
  return (
    <label>
      <input type="radio" name="code-style" value={value} checked={current === value} onChange={() => storeCodeStyle(value)} />
      <span className={swatch === 'dark' ? 'code-swatch dark' : 'code-swatch light'} aria-hidden="true">
        <span className="tok-keyword">const</span> <span className="tok-var">n</span> <span className="tok-string">"hi"</span>
      </span>
      <span>
        <span className="code-style-name">{name}</span>
        <span className="code-style-detail">{detail}</span>
      </span>
    </label>
  )
}
