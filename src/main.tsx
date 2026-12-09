import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { bootCodeStyle } from './codeStyle.ts'

bootCodeStyle()
import { AuthScreen } from './components/AuthScreen.tsx'
import { ShareView } from './components/ShareView.tsx'

const shareToken = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]{16,64})$/)?.[1] ?? null

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {shareToken ? <ShareView token={shareToken} /> : <AuthScreen />}
  </StrictMode>,
)
