import { useEffect, useState, type FormEvent } from 'react'
import App from '../App.tsx'
import { bootAuth, login, onLoggedOut, setupAccount } from '../session.ts'

type Phase = 'loading' | 'setup' | 'login' | 'ready'

export function AuthScreen() {
  const [phase, setPhase] = useState<Phase>('loading')
  const [error, setError] = useState('')

  useEffect(() => {
    let ignore = false
    bootAuth()
      .then((next) => {
        if (!ignore) setPhase(next)
      })
      .catch((reason: unknown) => {
        if (!ignore) setError(reason instanceof Error ? reason.message : '没能读取登录状态')
      })
    return () => {
      ignore = true
    }
  }, [])

  useEffect(() => onLoggedOut(() => setPhase('login')), [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const username = String(form.get('username') ?? '')
    const password = String(form.get('password') ?? '')
    const confirm = String(form.get('confirm') ?? '')
    if (phase === 'setup' && password !== confirm) {
      setError('两次密码不一致')
      return
    }
    setError('')
    try {
      if (phase === 'setup') await setupAccount(username, password)
      else await login(username, password)
      setPhase('ready')
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : '没能登录')
    }
  }

  if (phase === 'ready') return <App />
  return (
    <div className="share-shell">
      <form className="share-gate" onSubmit={(event) => void submit(event)}>
        {phase === 'loading' && !error && <p>正在确认登录…</p>}
        {phase === 'setup' && (
          <>
            <h1>设置账号</h1>
            <p>只有这个账号能打开这里的计划。密码至少 8 位。</p>
          </>
        )}
        {phase === 'login' && (
          <>
            <h1>登录</h1>
            <p>输入你的用户名和密码。</p>
          </>
        )}
        {phase !== 'loading' && (
          <>
            <label>
              <span className="sr-only">用户名</span>
              <input name="username" autoFocus autoComplete="username" spellCheck={false} placeholder="用户名" required />
            </label>
            <label>
              <span className="sr-only">密码</span>
              <input
                name="password"
                type="password"
                autoComplete={phase === 'setup' ? 'new-password' : 'current-password'}
                placeholder="密码"
                required
                minLength={8}
              />
            </label>
            {phase === 'setup' && (
              <label>
                <span className="sr-only">再输入一次密码</span>
                <input name="confirm" type="password" autoComplete="new-password" placeholder="再输入一次密码" required minLength={8} />
              </label>
            )}
            {error && <p className="share-error">{error}</p>}
            <button type="submit" className="btn primary">
              {phase === 'setup' ? '设置并进入' : '进入'}
            </button>
            {phase === 'login' && <p className="share-note">密码忘了，在这台电脑上运行 npm run reset-auth。任务不会删。</p>}
          </>
        )}
        {phase === 'loading' && error && <p className="share-error">{error}</p>}
      </form>
    </div>
  )
}
