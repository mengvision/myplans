import { useEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { apiFetch } from '../session.ts'
import { useAnchoredPanel } from '../anchoredPanel.ts'

type ShareOn = { enabled: true; code: string; path: string; links: string[] }
type ShareOff = { enabled: false }
type ShareInfo = ShareOn | ShareOff

type SharePanelProps = {
  taskId: string
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
}

export function SharePanel({ taskId, anchorRef, onClose }: SharePanelProps) {
  const panelRef = useAnchoredPanel(anchorRef, true)
  const [info, setInfo] = useState<ShareInfo | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const [confirmRotate, setConfirmRotate] = useState(false)

  useEffect(() => {
    let ignore = false
    readShare(taskId)
      .then((next) => {
        if (!ignore) setInfo(next)
      })
      .catch((reason: unknown) => {
        if (!ignore) setError(reason instanceof Error ? reason.message : '没能读取分享状态')
      })
    return () => {
      ignore = true
    }
  }, [taskId])

  useEffect(() => {
    panelRef.current?.focus()
  }, [panelRef])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    function onPointer(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node) || panelRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('.share-anchor')) return
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [onClose, panelRef])

  async function setEnabled(enabled: boolean) {
    setBusy(true)
    setError('')
    setConfirmRotate(false)
    try {
      setInfo(await writeShare(taskId, enabled))
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : '没能更新分享')
    } finally {
      setBusy(false)
    }
  }

  async function rotate() {
    setBusy(true)
    setError('')
    try {
      setInfo(await rotateShare(taskId))
      setConfirmRotate(false)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : '没能更换认证码')
    } finally {
      setBusy(false)
    }
  }

  async function copy(label: string, value: string) {
    const ok = await copyText(value)
    setCopied(ok ? label : '')
    if (!ok) setError('没能复制，请手动选中')
  }

  const local = isLoopback(window.location.hostname)
  const pageLinks = info?.enabled ? shareLinks(info, local) : []

  return createPortal(
    <div ref={panelRef} className="share-panel" role="dialog" aria-label="分享这一页" tabIndex={-1}>
      <div className="share-panel-head">
        <strong>分享这一页</strong>
        <button type="button" className="share-text" onClick={onClose}>
          关闭
        </button>
      </div>
      <p className="share-note">对方只能看这一页，不能从这里进入其他页面。看板本身要登录，这一页只要认证码。</p>
      {error && <p className="share-error">{error}</p>}
      {!info && !error && <p className="share-note">正在读取…</p>}
      {info && (
        <button
          type="button"
          className={info.enabled ? 'share-switch on' : 'share-switch'}
          aria-pressed={info.enabled}
          disabled={busy}
          onClick={() => void setEnabled(!info.enabled)}
        >
          <span>{info.enabled ? '已开放访问' : '开放访问'}</span>
          <span className="share-knob" aria-hidden="true" />
        </button>
      )}
      {info?.enabled && (
        <div className="share-secrets">
          <p className="share-note">关掉后链接立刻打不开。再次打开会沿用原来的链接和认证码。</p>
          {local && info.links.length > 0 && (
            <p className="share-note">你现在打开的是本机地址。把下面的局域网链接发给别人；如果打不开，先用局域网模式启动。</p>
          )}
          {pageLinks.map((link) => (
            <label key={link} className="share-field">
              <span>链接 · {linkLabel(link)}</span>
              <span className="share-row">
                <input readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
                <button type="button" className="share-text" onClick={() => void copy(link, link)}>
                  {copied === link ? '已复制' : '复制'}
                </button>
              </span>
            </label>
          ))}
          <label className="share-field">
            <span>认证码</span>
            <span className="share-row">
              <input className="share-code" readOnly value={info.code} onFocus={(event) => event.currentTarget.select()} />
              <button type="button" className="share-text" onClick={() => void copy('code', info.code)}>
                {copied === 'code' ? '已复制' : '复制'}
              </button>
            </span>
          </label>
          {confirmRotate ? (
            <div className="share-confirm">
              <p>更换后链接不变，旧认证码立刻失效。</p>
              <button type="button" className="btn" disabled={busy} onClick={() => void rotate()}>
                确认更换
              </button>
              <button type="button" className="share-text" disabled={busy} onClick={() => setConfirmRotate(false)}>
                取消
              </button>
            </div>
          ) : (
            <button type="button" className="share-text" disabled={busy} onClick={() => setConfirmRotate(true)}>
              更换认证码
            </button>
          )}
        </div>
      )}
    </div>,
    document.body,
  )
}

function linkLabel(link: string): string {
  try {
    return new URL(link).host
  } catch {
    return '链接'
  }
}

function shareLinks(info: ShareOn, local: boolean): string[] {
  if (local && info.links.length > 0) return info.links
  return [`${window.location.origin}${info.path}`]
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1'
}

async function readShare(taskId: string): Promise<ShareInfo> {
  const response = await apiFetch(`/api/shares/${encodeURIComponent(taskId)}`)
  return parseShare(response)
}

async function writeShare(taskId: string, enabled: boolean): Promise<ShareInfo> {
  const response = await apiFetch(`/api/shares/${encodeURIComponent(taskId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ enabled }),
  })
  return parseShare(response)
}

async function rotateShare(taskId: string): Promise<ShareInfo> {
  const response = await apiFetch(`/api/shares/${encodeURIComponent(taskId)}/code`, { method: 'POST' })
  return parseShare(response)
}

async function parseShare(response: Response): Promise<ShareInfo> {
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(messageFrom(payload) ?? '没能更新分享')
  }
  if (!isRecord(payload) || typeof payload.enabled !== 'boolean') throw new Error('分享状态无法识别')
  if (!payload.enabled) return { enabled: false }
  if (typeof payload.code !== 'string' || typeof payload.path !== 'string' || !Array.isArray(payload.links)) {
    throw new Error('分享状态无法识别')
  }
  const links = payload.links.filter((item): item is string => typeof item === 'string')
  return { enabled: true, code: payload.code, path: payload.path, links }
}

function messageFrom(payload: unknown): string | null {
  return isRecord(payload) && typeof payload.error === 'string' ? payload.error : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = value
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.left = '-9999px'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}
