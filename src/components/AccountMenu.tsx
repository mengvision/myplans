import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPanel } from '../anchoredPanel.ts'
import { changePassword, currentUsername, logout } from '../session.ts'

export function AccountMenu({ tone }: { tone: 'light' | 'ink' }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const panelRef = useAnchoredPanel(rootRef, open)
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    function onPointer(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node) || rootRef.current?.contains(target) || panelRef.current?.contains(target)) return
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [open, panelRef])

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
      setChanging(false)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : '没能修改密码')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={rootRef} className={tone === 'light' ? 'account light' : 'account'}>
      <button
        type="button"
        className="account-btn"
        aria-expanded={open}
        aria-label="账号"
        onClick={() => {
          setOpen((current) => !current)
          setChanging(false)
          setError('')
          setDone(false)
        }}
      >
        {currentUsername() || '账号'}
      </button>
      {open &&
        createPortal(
          <div ref={panelRef} className="account-panel" role="dialog" aria-label="账号" tabIndex={-1}>
            {done && <p className="account-note">密码已更新。</p>}
            {changing ? (
              <form onSubmit={(event) => void submit(event)}>
                <label>
                  <span className="sr-only">当前密码</span>
                  <input name="current" type="password" autoComplete="current-password" placeholder="当前密码" required />
                </label>
                <label>
                  <span className="sr-only">新密码</span>
                  <input name="next" type="password" autoComplete="new-password" placeholder="新密码" required minLength={8} />
                </label>
                <label>
                  <span className="sr-only">再输入一次新密码</span>
                  <input name="confirm" type="password" autoComplete="new-password" placeholder="再输入一次" required minLength={8} />
                </label>
                {error && <p className="account-error">{error}</p>}
                <div className="account-actions">
                  <button type="submit" className="btn" disabled={busy}>
                    保存
                  </button>
                  <button type="button" className="btn" disabled={busy} onClick={() => setChanging(false)}>
                    取消
                  </button>
                </div>
              </form>
            ) : (
              <>
                <button type="button" className="account-item" onClick={() => setChanging(true)}>
                  修改密码
                </button>
                <button type="button" className="account-item" onClick={() => void logout()}>
                  退出
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
