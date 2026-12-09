import { useEffect, useState, type FormEvent, type MouseEvent } from 'react'
import { PageEditor } from './PageEditor'

type SharedPage = {
  title: string
  body: string
  due: string
  tags: string[]
  kind: 'note' | 'plan' | 'draft'
}

type Gate =
  | { phase: 'loading' }
  | { phase: 'closed' }
  | { phase: 'locked'; error: string }
  | { phase: 'open'; page: SharedPage }

export function ShareView({ token }: { token: string }) {
  const [gate, setGate] = useState<Gate>({ phase: 'loading' })
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const referrer = document.createElement('meta')
    referrer.name = 'referrer'
    referrer.content = 'no-referrer'
    const robots = document.createElement('meta')
    robots.name = 'robots'
    robots.content = 'noindex'
    document.head.append(referrer, robots)
    return () => {
      referrer.remove()
      robots.remove()
    }
  }, [])

  useEffect(() => {
    let ignore = false
    fetch(`/api/s/${encodeURIComponent(token)}`, { credentials: 'same-origin' })
      .then(async (response) => {
        if (ignore) return
        if (response.status === 401) {
          setGate({ phase: 'locked', error: '' })
          return
        }
        if (!response.ok) {
          setGate({ phase: 'closed' })
          return
        }
        const page = parsePage(await response.json())
        setGate(page ? { phase: 'open', page } : { phase: 'closed' })
      })
      .catch(() => {
        if (!ignore) setGate({ phase: 'closed' })
      })
    return () => {
      ignore = true
    }
  }, [token])

  useEffect(() => {
    const page = gate.phase === 'open' ? gate.page : null
    const title = page?.title.trim()
    document.title = gate.phase === 'locked' ? '输入认证码' : gate.phase === 'closed' ? '页面没有开放' : title || '分享'
  }, [gate])

  async function unlock(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const response = await fetch(`/api/s/${encodeURIComponent(token)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      })
      const payload: unknown = await response.json().catch(() => null)
      if (response.status === 401 || response.status === 429) {
        setGate({ phase: 'locked', error: messageFrom(payload) ?? '认证码不正确' })
        return
      }
      if (!response.ok) {
        setGate({ phase: 'closed' })
        return
      }
      const page = parsePage(payload)
      setGate(page ? { phase: 'open', page } : { phase: 'closed' })
    } catch {
      setGate({ phase: 'locked', error: '没能核对认证码' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="share-shell">
      {gate.phase === 'open' ? (
        <article className="page share-page" aria-label={gate.page.title || '分享'} onClickCapture={keepOnThisPage} onAuxClickCapture={keepOnThisPage}>
          <p className="share-banner">只能查看这一页</p>
          <div className="page-scroll">
            <div className="page-inner">
              <p className="share-kicker">{gate.page.kind === 'note' ? '感想' : gate.page.kind === 'draft' ? '草稿' : '项目计划'}</p>
              <h1 className="page-title">{gate.page.title.trim() || '未命名'}</h1>
              <ShareMeta page={gate.page} />
              <PageEditor key={token} initial={gate.page.body} readOnly />
            </div>
          </div>
        </article>
      ) : (
        <form className="share-gate" onSubmit={(event) => void unlock(event)}>
          {gate.phase === 'loading' && <p>正在打开…</p>}
          {gate.phase === 'closed' && (
            <>
              <h1>这个页面没有开放</h1>
              <p>链接已经关闭，或者地址不对。</p>
            </>
          )}
          {gate.phase === 'locked' && (
            <>
              <h1>输入认证码</h1>
              <p>打开这一页需要认证码。通过之后也只能看这一页。</p>
              <label>
                <span className="sr-only">认证码</span>
                <input
                  value={code}
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  placeholder="认证码"
                  onChange={(event) => setCode(event.target.value)}
                />
              </label>
              {gate.error && <p className="share-error">{gate.error}</p>}
              <button type="submit" className="btn primary" disabled={busy || code.trim() === ''}>
                打开
              </button>
            </>
          )}
        </form>
      )}
    </div>
  )
}

function ShareMeta({ page }: { page: SharedPage }) {
  const due = /^\d{4}-\d{2}-\d{2}$/.test(page.due) ? page.due : ''
  if (!due && page.tags.length === 0) return null
  return (
    <p className="share-meta">
      {due && <span>{due}</span>}
      {page.tags.map((tag, index) => (
        <span key={`${tag}-${index}`} className="tag">
          {tag}
        </span>
      ))}
    </p>
  )
}

function keepOnThisPage(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Element)) return
  const anchor = target.closest('a')
  if (!(anchor instanceof HTMLAnchorElement)) return
  const raw = anchor.getAttribute('href') ?? ''
  if (raw.startsWith('#')) return
  let url: URL
  try {
    url = new URL(anchor.href)
  } catch {
    event.preventDefault()
    return
  }
  if (url.origin === window.location.origin) {
    const here = url.pathname === window.location.pathname && url.search === window.location.search
    if (!here) event.preventDefault()
    return
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    anchor.target = '_blank'
    anchor.rel = 'noreferrer noopener'
    return
  }
  event.preventDefault()
}

function parsePage(payload: unknown): SharedPage | null {
  if (!isRecord(payload)) return null
  if (typeof payload.title !== 'string' || typeof payload.body !== 'string' || typeof payload.due !== 'string') return null
  if (payload.kind !== 'note' && payload.kind !== 'plan' && payload.kind !== 'draft') return null
  if (!Array.isArray(payload.tags) || payload.tags.some((tag) => typeof tag !== 'string')) return null
  return { title: payload.title, body: payload.body, due: payload.due, tags: payload.tags, kind: payload.kind }
}

function messageFrom(payload: unknown): string | null {
  return isRecord(payload) && typeof payload.error === 'string' ? payload.error : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
