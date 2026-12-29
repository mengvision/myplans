import { useState } from 'react'
import { currentUsername } from '../session.ts'
import { SettingsDialog } from './SettingsDialog.tsx'

export function AccountMenu({ tone }: { tone: 'light' | 'ink' }) {
  const [open, setOpen] = useState(false)

  return (
    <div className={tone === 'light' ? 'account light' : 'account'}>
      <button type="button" className="account-btn" aria-expanded={open} aria-label="设置" onClick={() => setOpen(true)}>
        {currentUsername() || '账号'}
      </button>
      <SettingsDialog open={open} onClose={() => setOpen(false)} />
    </div>
  )
}
