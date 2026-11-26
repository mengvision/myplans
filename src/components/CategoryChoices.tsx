import { useEffect, useRef, useState } from 'react'
import { PencilIcon } from '../icons'

type Choice = { id: string; label: string }

type CategoryChoicesProps = {
  label: string
  value: string
  options: Choice[]
  onChange: (id: string) => void
  onRename?: (id: string, name: string) => void
  onDelete?: (id: string) => void
  onCreate?: (name: string) => void
}

export function CategoryChoices({ label, value, options, onChange, onRename, onDelete, onCreate }: CategoryChoicesProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const editable = Boolean(onRename)
  const kinds = options.filter((option) => option.id !== 'all')

  return (
    <div className="category-bar">
      <div className="choices" role="group" aria-label={label}>
        {options.map((option) => (
          <div className="choice" key={option.id}>
            <button type="button" aria-pressed={value === option.id} onClick={() => onChange(option.id)}>
              {option.label}
            </button>
            {editable && option.id !== 'all' && (
              <button
                type="button"
                className="choice-edit"
                aria-label={`编辑${option.label}`}
                aria-expanded={editingId === option.id}
                onClick={() => setEditingId((current) => (current === option.id ? null : option.id))}
              >
                <PencilIcon size={13} />
              </button>
            )}
            {editingId === option.id && onRename && (
              <CategoryEditor
                name={option.label === '未命名' ? '' : option.label}
                canDelete={kinds.length > 1}
                onRename={(name) => onRename(option.id, name)}
                onDelete={() => {
                  setEditingId(null)
                  onDelete?.(option.id)
                }}
                onClose={() => setEditingId(null)}
              />
            )}
          </div>
        ))}
      </div>
      {onCreate && <NewCategory onCreate={onCreate} />}
    </div>
  )
}

function CategoryEditor({
  name,
  canDelete,
  onRename,
  onDelete,
  onClose,
}: {
  name: string
  canDelete: boolean
  onRename: (name: string) => void
  onDelete: () => void
  onClose: () => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const closeRef = useRef(onClose)

  useEffect(() => {
    closeRef.current = onClose
  })

  useEffect(() => {
    nameRef.current?.focus()
    nameRef.current?.select()
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) closeRef.current()
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') closeRef.current()
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  return (
    <div className="badge-editor choice-editor" ref={rootRef} role="dialog" aria-label="编辑分类">
      <label className="field">
        <span>名字</span>
        <input
          ref={nameRef}
          value={name}
          maxLength={20}
          aria-label="分类名字"
          onChange={(event) => onRename(event.target.value.slice(0, 20))}
        />
      </label>
      {canDelete && (
        <button type="button" className="text-btn" onClick={onDelete}>
          删除分类
        </button>
      )}
    </div>
  )
}

function NewCategory({ onCreate }: { onCreate: (name: string) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    nameRef.current?.focus()
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function finish() {
    const trimmed = name.trim().slice(0, 20)
    if (!trimmed) return
    onCreate(trimmed)
    setName('')
    setOpen(false)
  }

  return (
    <div className="new-category" ref={rootRef}>
      <button type="button" className="new-group-btn" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        +新建分类
      </button>
      {open && (
        <form
          className="badge-editor"
          aria-label="新建分类"
          onSubmit={(event) => {
            event.preventDefault()
            finish()
          }}
        >
          <label className="field">
            <span>名字</span>
            <input
              ref={nameRef}
              value={name}
              maxLength={20}
              aria-label="分类名字"
              onChange={(event) => setName(event.target.value.slice(0, 20))}
            />
          </label>
          <button type="submit" className="confirm-btn" disabled={!name.trim()}>
            完成
          </button>
        </form>
      )}
    </div>
  )
}
