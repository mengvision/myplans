import { useEffect, useRef, useState } from 'react'
import { groupColors, type Group } from '../domain'

type GroupBadgeProps = {
  group: Group
  canDelete: boolean
  onRename: (name: string) => void
  onRecolor: (color: string) => void
  onDelete: () => void
}

export function GroupBadge({ group, canDelete, onRename, onRecolor, onDelete }: GroupBadgeProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    nameRef.current?.focus()
    nameRef.current?.select()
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

  const label = group.name.trim() || '未命名'

  return (
    <div className="badge-wrap" ref={rootRef}>
      <button
        type="button"
        className="status-badge"
        style={{ background: group.color }}
        aria-expanded={open}
        aria-label={`${label}，编辑分组`}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{label}</span>
      </button>
      {open && (
        <div className="badge-editor" role="dialog" aria-label={`编辑${label}`}>
          <label className="field">
            <span>名字</span>
            <input
              ref={nameRef}
              value={group.name}
              maxLength={20}
              aria-label="分组名字"
              onChange={(event) => onRename(event.target.value.slice(0, 20))}
            />
          </label>
          <div className="color-dots" role="group" aria-label="分组颜色">
            {groupColors.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={color}
                aria-pressed={group.color === color}
                style={{ background: color }}
                onClick={() => onRecolor(color)}
              />
            ))}
          </div>
          {canDelete && (
            <button type="button" className="text-btn" onClick={onDelete}>
              删除分组
            </button>
          )}
        </div>
      )}
    </div>
  )
}
