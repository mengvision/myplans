import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { createCalcSession, evalCalcLine, type CalcSession } from '../calc.ts'
import { CloseIcon } from '../icons.tsx'

type Line =
  | { kind: 'in'; text: string }
  | { kind: 'out'; text: string }
  | { kind: 'err'; text: string }
  | { kind: 'help'; text: string }

const BANNER = 'Python 风格计算器。输入表达式后回车。help 看说明，Esc 关闭。'

export function CalcPad({
  open,
  onOpen,
  onClose,
}: {
  open: boolean
  onOpen: () => void
  onClose: () => void
}) {
  const session = useRef<CalcSession>(createCalcSession())
  const inputRef = useRef<HTMLInputElement>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef<HTMLElement | null>(null)
  const history = useRef<string[]>([])
  const historyAt = useRef(-1)
  const draft = useRef('')
  const [lines, setLines] = useState<Line[]>([])
  const [draftText, setDraftText] = useState('')

  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      const command = event.ctrlKey || event.metaKey
      if (command && event.shiftKey && !event.altKey && event.code === 'Equal') {
        event.preventDefault()
        event.stopPropagation()
        if (open) onClose()
        else onOpen()
        return
      }
      if (!open) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose, onOpen])

  useEffect(() => {
    if (!open) {
      const previous = restoreFocus.current
      restoreFocus.current = null
      previous?.focus()
      return
    }
    restoreFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    inputRef.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    logRef.current?.scrollTo(0, logRef.current.scrollHeight)
  }, [lines, open, draftText])

  function submit(event?: FormEvent) {
    event?.preventDefault()
    const source = draftText
    const outcome = evalCalcLine(source, session.current)
    if (source.trim()) {
      history.current.push(source)
      historyAt.current = -1
      draft.current = ''
    }
    setDraftText('')
    if (outcome.kind === 'empty') return
    if (outcome.kind === 'clear') {
      setLines([])
      return
    }
    const next: Line[] = [{ kind: 'in', text: source }]
    if (outcome.kind === 'help') next.push({ kind: 'help', text: outcome.text })
    else if (outcome.kind === 'value') next.push({ kind: 'out', text: outcome.text })
    else if (outcome.kind === 'error') next.push({ kind: 'err', text: outcome.text })
    setLines((current) => [...current, ...next])
  }

  function onInputKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'l' && (event.ctrlKey || event.metaKey) && !event.altKey) {
      event.preventDefault()
      setLines([])
      return
    }
    if (event.key === 'ArrowUp') {
      if (history.current.length === 0) return
      event.preventDefault()
      if (historyAt.current === -1) draft.current = draftText
      const next = historyAt.current === -1 ? history.current.length - 1 : Math.max(0, historyAt.current - 1)
      historyAt.current = next
      setDraftText(history.current[next] ?? '')
      return
    }
    if (event.key === 'ArrowDown') {
      if (historyAt.current === -1) return
      event.preventDefault()
      const next = historyAt.current + 1
      if (next >= history.current.length) {
        historyAt.current = -1
        setDraftText(draft.current)
        return
      }
      historyAt.current = next
      setDraftText(history.current[next] ?? '')
    }
  }

  if (!open) return null

  return createPortal(
    <div className="calc-root">
      <button type="button" className="calc-scrim" aria-label="关闭计算器" onClick={onClose} />
      <div className="calc-pad" role="dialog" aria-modal="true" aria-label="计算器">
        <div className="calc-bar">
          <p>计算器</p>
          <span className="calc-hint">Ctrl/⌘ Shift =</span>
          <button type="button" className="icon-btn" aria-label="关闭计算器" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div className="calc-log" ref={logRef}>
          <p className="calc-banner">{BANNER}</p>
          {lines.map((line, index) => (
            <CalcLineView key={`${index}-${line.kind}`} line={line} />
          ))}
          <form className="calc-prompt" onSubmit={submit}>
            <span aria-hidden="true">&gt;&gt;&gt;</span>
            <input
              ref={inputRef}
              value={draftText}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              aria-label="计算表达式"
              onChange={(event) => {
                historyAt.current = -1
                setDraftText(event.target.value)
              }}
              onKeyDown={onInputKey}
            />
          </form>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function CalcLineView({ line }: { line: Line }) {
  if (line.kind === 'in') {
    return (
      <p className="calc-in">
        <span aria-hidden="true">&gt;&gt;&gt;</span>
        <span>{line.text}</span>
      </p>
    )
  }
  if (line.kind === 'help') return <pre className="calc-help">{line.text}</pre>
  return <p className={line.kind === 'err' ? 'calc-err' : 'calc-out'}>{line.text}</p>
}
