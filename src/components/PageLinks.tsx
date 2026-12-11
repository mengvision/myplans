import { useEffect, useRef, useState } from 'react'

export type RefItem = { id: string; title: string; kind: 'draft' | 'plan' }
type Choice = { id: string; label: string; hint?: string }

type PageLinksProps = {
  variant: 'draft' | 'task'
  categories: Choice[]
  outgoing: RefItem[]
  incoming: RefItem[]
  outgoingChoices: RefItem[]
  incomingChoices: RefItem[]
  onOpen: (id: string) => void
  onAddOutgoing: (id: string) => void
  onRemoveOutgoing: (id: string) => void
  onAddIncoming: (id: string) => void
  onRemoveIncoming: (id: string) => void
  onPromote: (categoryId: string) => void
}

export function PageLinks({
  variant,
  categories,
  outgoing,
  incoming,
  outgoingChoices,
  incomingChoices,
  onOpen,
  onAddOutgoing,
  onRemoveOutgoing,
  onAddIncoming,
  onRemoveIncoming,
  onPromote,
}: PageLinksProps) {
  return (
    <div className="page-refs">
      {variant === 'draft' && (
        <PickMenu label="转入项目计划" choices={categories} empty="还没有分类" onPick={onPromote} />
      )}
      {variant === 'task' && (
        <RefRow
          label="引用页面"
          items={outgoing}
          addLabel="添加引用"
          choices={toChoices(outgoingChoices)}
          empty="没有可引用的页面"
          onOpen={onOpen}
          onAdd={onAddOutgoing}
          onRemove={onRemoveOutgoing}
        />
      )}
      <RefRow
        label="被这些任务引用"
        items={incoming}
        addLabel="添加到任务"
        choices={toChoices(incomingChoices)}
        empty="没有可添加的任务"
        onOpen={onOpen}
        onAdd={onAddIncoming}
        onRemove={onRemoveIncoming}
      />
    </div>
  )
}

function RefRow({
  label,
  items,
  addLabel,
  choices,
  empty,
  onOpen,
  onAdd,
  onRemove,
}: {
  label: string
  items: RefItem[]
  addLabel: string
  choices: Choice[]
  empty: string
  onOpen: (id: string) => void
  onAdd: (id: string) => void
  onRemove: (id: string) => void
}) {
  return (
    <div className="page-ref-row">
      <span className="page-ref-label">{label}</span>
      {items.length > 0 && (
        <ul className="page-ref-list">
          {items.map((item) => (
            <li key={item.id} className="page-ref">
              <button type="button" className="page-ref-open" onClick={() => onOpen(item.id)}>
                <span className="page-ref-kind">{item.kind === 'draft' ? '草稿' : '任务'}</span>
                <span>{item.title}</span>
              </button>
              <button type="button" className="page-ref-remove" aria-label={`移除${item.title}`} onClick={() => onRemove(item.id)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <PickMenu label={addLabel} choices={choices} empty={empty} searchable onPick={onAdd} />
    </div>
  )
}

function PickMenu({
  label,
  choices,
  empty,
  searchable = false,
  onPick,
}: {
  label: string
  choices: Choice[]
  empty: string
  searchable?: boolean
  onPick: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const needle = query.trim().toLowerCase()
  const shown = needle === '' ? choices : choices.filter((choice) => choice.label.toLowerCase().includes(needle))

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
        className="btn"
        aria-expanded={open}
        onClick={() => {
          setQuery('')
          setOpen((current) => !current)
        }}
      >
        {label}
      </button>
      {open && (
        <div className="page-pick-menu" role="group" aria-label={label}>
          {searchable && (
            <input
              value={query}
              autoFocus
              placeholder="搜索"
              autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
          {shown.length === 0 ? (
            <p>{needle === '' ? empty : '没有匹配的页面'}</p>
          ) : (
            <ul>
              {shown.map((choice) => (
                <li key={choice.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onPick(choice.id)
                      setQuery('')
                      setOpen(false)
                    }}
                  >
                    {choice.hint && <span className="page-ref-kind">{choice.hint}</span>}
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

function toChoices(items: RefItem[]): Choice[] {
  return items
    .slice()
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'draft' ? -1 : 1
      return a.title.localeCompare(b.title, 'zh-CN')
    })
    .map((item) => ({ id: item.id, label: item.title, hint: item.kind === 'draft' ? '草稿' : '任务' }))
}
