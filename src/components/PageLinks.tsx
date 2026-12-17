import { useEffect, useRef, useState } from 'react'
import { matchPageChoices } from '../pageRef'

export type PageChoice = { id: string; label: string; hint?: string }

export function PromoteButton({
  categories,
  onPromote,
}: {
  categories: { id: string; label: string }[]
  onPromote: (categoryId: string) => void
}) {
  return <PickMenu label="转入项目计划" choices={categories} empty="还没有分类" onPick={onPromote} />
}

export function PageSlashMenu({
  query,
  choices,
  active,
  top,
  left,
  onHover,
  onPick,
}: {
  query: string
  choices: PageChoice[]
  active: number
  top: number
  left: number
  onHover: (index: number) => void
  onPick: (id: string) => void
}) {
  const shown = matchPageChoices(query, choices)
  const current = Math.min(active, Math.max(0, shown.length - 1))
  return (
    <div
      className="page-slash"
      role="listbox"
      aria-label="插入页面"
      style={{ top, left }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {shown.length === 0 ? (
        <p>{query.trim() === '' ? '没有可插入的页面' : '没有匹配的页面'}</p>
      ) : (
        <ul>
          {shown.map((choice, index) => (
            <li key={choice.id}>
              <button
                type="button"
                role="option"
                aria-selected={index === current}
                className={index === current ? 'is-active' : undefined}
                onMouseEnter={() => onHover(index)}
                onClick={() => onPick(choice.id)}
              >
                {choice.hint && <span className="page-ref-kind">{choice.hint}</span>}
                <span>{choice.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function PickMenu({
  label,
  choices,
  empty,
  onPick,
}: {
  label: string
  choices: { id: string; label: string }[]
  empty: string
  onPick: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return (
    <div className="page-pick" ref={rootRef}>
      <button
        type="button"
        className="page-promote"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {label}
      </button>
      {open && (
        <div className="page-pick-menu" role="group" aria-label={label}>
          {choices.length === 0 ? (
            <p>{empty}</p>
          ) : (
            <ul>
              {choices.map((choice) => (
                <li key={choice.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onPick(choice.id)
                      setOpen(false)
                    }}
                  >
                    <span>{choice.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
