import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPanel } from '../anchoredPanel.ts'
import { storeCodeStyle, useCodeStyle, type CodeStyle } from '../codeStyle.ts'
import { changePassword, currentUsername, logout } from '../session.ts'

export function AccountMenu({ tone }: { tone: 'light' | 'ink' }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const panelRef = useAnchoredPanel(rootRef, open)
  const [panel, setPanel] = useState<'home' | 'password' | 'settings'>('home')
  const codeStyle = useCodeStyle()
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
      setPanel('home')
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
          setPanel('home')
          setError('')
          setDone(false)
        }}
      >
        {currentUsername() || '账号'}
      </button>
      {open &&
        createPortal(
          <div ref={panelRef} className="account-panel" role="dialog" aria-label={panel === 'settings' ? '编辑设置' : '账号'} tabIndex={-1}>
            {done && <p className="account-note">密码已更新。</p>}
            {panel === 'password' ? (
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
                  <button type="button" className="btn" disabled={busy} onClick={() => setPanel('home')}>
                    取消
                  </button>
                </div>
              </form>
            ) : panel === 'settings' ? (
              <EditorSettings style={codeStyle} onBack={() => setPanel('home')} />
            ) : (
              <>
                <button type="button" className="account-item" onClick={() => setPanel('settings')}>
                  编辑设置
                </button>
                <button type="button" className="account-item" onClick={() => setPanel('password')}>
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

function EditorSettings({ style, onBack }: { style: CodeStyle; onBack: () => void }) {
  return (
    <div className="editor-settings">
      <fieldset className="code-style">
        <legend>代码块样式</legend>
        <StyleChoice
          value="vscode-light"
          current={style}
          name="浅色"
          detail="深字浅底，接近 VS Code Light+"
          swatch="light"
        />
        <StyleChoice
          value="vscode-dark"
          current={style}
          name="深色"
          detail="浅字深底，接近 VS Code Dark+"
          swatch="dark"
        />
      </fieldset>
      <h2>快捷键</h2>
      <ul className="shortcut-list">
        {shortcuts.map(([keys, label]) => (
          <li key={keys}>
            <kbd>{keys}</kbd>
            <span>{label}</span>
          </li>
        ))}
      </ul>
      <h2>Daily 源码</h2>
      <ul className="shortcut-list">
        {sourceShortcuts.map(([keys, label]) => (
          <li key={keys}>
            <kbd>{keys}</kbd>
            <span>{label}</span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn editor-settings-back" onClick={onBack}>
        返回
      </button>
    </div>
  )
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
