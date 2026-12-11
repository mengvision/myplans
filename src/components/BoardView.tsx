import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  displayTitle,
  groupColors,
  tint,
  type Group,
  type Status,
  type Task,
} from '../domain'
import { GroupBadge } from './GroupBadge'
import { PencilIcon, PlusIcon, TrashIcon } from '../icons'

type Slot = { columnId: Status; beforeId: string | null }

type BoardViewProps = {
  groups: Group[]
  tasks: Task[]
  onOpen: (id: string) => void
  onMove: (id: string, status: Status, beforeId: string | null) => void
  onAdd: (status: Status) => void
  onRename: (id: string, title: string) => void
  onDelete: (id: string) => void
  pendingTitleEdit: { id: string; token: number } | null
  onAddGroup: (name: string, color: string) => void
  onRenameGroup: (id: string, name: string) => void
  onRecolorGroup: (id: string, color: string) => void
  onDeleteGroup: (id: string) => void
}

const flipEase = 'cubic-bezier(.22, 1, .36, 1)'

function layoutTop(node: HTMLElement): number {
  const top = node.getBoundingClientRect().top
  const transform = getComputedStyle(node).transform
  if (!transform || transform === 'none') return top
  return top - new DOMMatrix(transform).m42
}

export function BoardView({
  groups,
  tasks,
  onOpen,
  onMove,
  onAdd,
  onRename,
  onDelete,
  pendingTitleEdit,
  onAddGroup,
  onRenameGroup,
  onRecolorGroup,
  onDeleteGroup,
}: BoardViewProps) {
  const dragId = useRef<string | null>(null)
  const skipClick = useRef(false)
  const slotRef = useRef<Slot | null>(null)
  const prevTops = useRef(new Map<string, number>())
  const boardRef = useRef<HTMLDivElement>(null)
  const [slot, setSlot] = useState<Slot | null>(null)
  const [settledId, setSettledId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [seenTitleToken, setSeenTitleToken] = useState(0)
  const cancelEdit = useRef(false)
  const titleToken = pendingTitleEdit?.token ?? 0
  if (titleToken !== seenTitleToken) {
    setSeenTitleToken(titleToken)
    if (pendingTitleEdit) setEditingId(pendingTitleEdit.id)
  }
  const columns = groups

  useLayoutEffect(() => {
    const root = boardRef.current
    if (!root) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const nodes = [...root.querySelectorAll<HTMLElement>('[data-flip]')]
    const seen = new Set<string>()
    for (const node of nodes) {
      const id = node.dataset.flip
      if (!id) continue
      seen.add(id)
      const top = layoutTop(node)
      const prev = prevTops.current.get(id)
      prevTops.current.set(id, top)
      if (reduce || prev === undefined) {
        if (!reduce && prev === undefined && id === settledId) {
          node.animate(
            [
              { transform: 'translateY(-8px)', opacity: 0.72 },
              { transform: 'translateY(0)', opacity: 1 },
            ],
            { duration: 260, easing: flipEase },
          )
        }
        continue
      }
      const dy = prev - top
      if (Math.abs(dy) < 2) continue
      node.getAnimations().forEach((animation) => animation.cancel())
      node.animate(
        [{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
        { duration: 260, easing: flipEase },
      )
    }
    for (const id of prevTops.current.keys()) {
      if (!seen.has(id)) prevTops.current.delete(id)
    }
  })

  function aim(next: Slot) {
    const prev = slotRef.current
    slotRef.current = next
    if (prev && prev.columnId === next.columnId && prev.beforeId === next.beforeId) return
    setSlot(next)
  }

  function clearSlot() {
    slotRef.current = null
    setSlot(null)
  }

  function releaseClick() {
    window.setTimeout(() => {
      skipClick.current = false
    }, 0)
  }

  useEffect(() => {
    if (!settledId) return
    const timer = window.setTimeout(() => setSettledId(null), 240)
    return () => window.clearTimeout(timer)
  }, [settledId])

  useEffect(() => {
    const clear = () => {
      dragId.current = null
      slotRef.current = null
      setSlot(null)
      boardRef.current?.querySelectorAll('.is-dragging').forEach((node) => node.classList.remove('is-dragging'))
      releaseClick()
    }
    window.addEventListener('dragend', clear)
    return () => window.removeEventListener('dragend', clear)
  }, [])

  return (
    <div className="board" ref={boardRef} role="region" aria-label="按状态分组">
      {columns.map((column) => {
        const items = tasks.filter((task) => task.status === column.id)
        const over = slot?.columnId === column.id
        return (
          <section
            key={column.id}
            className={over ? 'column is-over' : 'column'}
            style={{ background: tint(column.color, 0.16) }}
            aria-labelledby={`col-${column.id}`}
            data-group-id={column.id}
            onDragOver={(event) => {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              aim({ columnId: column.id, beforeId: null })
            }}
            onDrop={(event) => {
              event.preventDefault()
              const id = dragId.current || event.dataTransfer.getData('text/plain')
              const target = slotRef.current?.columnId === column.id ? slotRef.current : { columnId: column.id, beforeId: null }
              const index = items.findIndex((task) => task.id === id)
              const home = index >= 0 ? (items[index + 1]?.id ?? null) : undefined
              dragId.current = null
              clearSlot()
              releaseClick()
              if (id && home !== target.beforeId) setSettledId(id)
              if (id) onMove(id, target.columnId, target.beforeId)
            }}
          >
            <div className="column-head">
              <h2 id={`col-${column.id}`} className="sr-only">
                {column.name.trim() || '未命名'}
              </h2>
              <GroupBadge
                group={column}
                canDelete={groups.length > 1}
                onRename={(name) => onRenameGroup(column.id, name)}
                onRecolor={(color) => onRecolorGroup(column.id, color)}
                onDelete={() => onDeleteGroup(column.id)}
              />
              <span className="count-pill">{items.length}</span>
            </div>
            <div className="column-body">
              {items.length === 0 && <p className="empty-col">这一列是空的</p>}
              <div className="card-list" role="list">
                {items.map((task, index) => {
                  const title = displayTitle(task)
                  const editing = editingId === task.id
                  const insertBefore = over && slot?.beforeId === task.id
                  const insertAfter = over && slot?.beforeId === null && index === items.length - 1
                  const place = insertBefore ? ' is-insert-before' : insertAfter ? ' is-insert-after' : ''
                  return (
                    <div role="listitem" key={task.id} className="card-slot">
                      <div
                        className={`card${place}${editing ? ' is-editing' : ''}`}
                        role={editing ? undefined : 'button'}
                        tabIndex={editing ? undefined : 0}
                        draggable={!editing}
                        data-flip={task.id}
                        aria-label={editing ? undefined : title ? `${title}。打开后可编辑` : '打开后可编辑'}
                        onDragStart={(event) => {
                          dragId.current = task.id
                          skipClick.current = true
                          event.dataTransfer.effectAllowed = 'move'
                          event.dataTransfer.setData('text/plain', task.id)
                          event.currentTarget.classList.add('is-dragging')
                        }}
                        onDragEnd={(event) => {
                          event.currentTarget.classList.remove('is-dragging')
                          releaseClick()
                        }}
                        onDragOver={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          if (dragId.current === task.id) return
                          const rect = event.currentTarget.getBoundingClientRect()
                          const after = event.clientY >= rect.top + rect.height / 2
                          const next = after ? items[index + 1] : task
                          aim({ columnId: column.id, beforeId: next ? next.id : null })
                        }}
                        onClick={() => {
                          if (editing) return
                          if (skipClick.current) {
                            skipClick.current = false
                            return
                          }
                          onOpen(task.id)
                        }}
                        onKeyDown={(event) => {
                          if (editing) return
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            onOpen(task.id)
                          }
                        }}
                      >
                        {editing ? (
                          <input
                            className="card-title-input"
                            aria-label="任务标题"
                            defaultValue={task.title}
                            autoFocus
                            onFocus={(event) => event.currentTarget.select()}
                            onClick={(event) => event.stopPropagation()}
                            onKeyDown={(event) => {
                              event.stopPropagation()
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                event.currentTarget.blur()
                              }
                              if (event.key === 'Escape') {
                                event.preventDefault()
                                cancelEdit.current = true
                                setEditingId(null)
                              }
                            }}
                            onBlur={(event) => {
                              if (cancelEdit.current) {
                                cancelEdit.current = false
                                return
                              }
                              const next = event.currentTarget.value.trim()
                              setEditingId(null)
                              if (next !== task.title.trim()) onRename(task.id, next)
                            }}
                          />
                        ) : (
                          <h3 className="card-title">{title}</h3>
                        )}
                      </div>
                      {!editing && (
                        <div className="card-actions">
                          <button
                            type="button"
                            aria-label={`修改「${title}」的标题`}
                            onClick={() => setEditingId(task.id)}
                          >
                            <PencilIcon size={15} />
                          </button>
                          <button
                            type="button"
                            className="danger"
                            aria-label={`删除「${title}」`}
                            onClick={() => onDelete(task.id)}
                          >
                            <TrashIcon size={15} />
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              <button
                type="button"
                className={over && slot?.beforeId === null && items.length === 0 ? 'add-card is-insert-before' : 'add-card'}
                data-flip={`add-${column.id}`}
                aria-label={`在${column.name.trim() || '未命名'}新建`}
                onClick={() => onAdd(column.id)}
              >
                <PlusIcon />
              </button>
            </div>
          </section>
        )
      })}
      <NewGroup
        suggestedColor={groupColors[groups.length % groupColors.length] ?? groupColors[0]}
        onCreate={onAddGroup}
      />
    </div>
  )
}

function NewGroup({ suggestedColor, onCreate }: { suggestedColor: string; onCreate: (name: string, color: string) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [color, setColor] = useState(suggestedColor)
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

  function begin() {
    setName('')
    setColor(suggestedColor)
    setOpen(true)
  }

  function finish() {
    const trimmed = name.trim().slice(0, 20)
    if (!trimmed) return
    onCreate(trimmed, color)
    setName('')
    setOpen(false)
  }

  return (
    <div className="new-group" ref={rootRef}>
      <button type="button" className="new-group-btn" aria-expanded={open} onClick={() => (open ? setOpen(false) : begin())}>
        +新建群组
      </button>
      {open && (
        <form
          className="badge-editor"
          aria-label="新建群组"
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
              aria-label="分组名字"
              onChange={(event) => setName(event.target.value.slice(0, 20))}
            />
          </label>
          <div className="color-dots" role="group" aria-label="分组颜色">
            {groupColors.map((item) => (
              <button
                key={item}
                type="button"
                aria-label={item}
                aria-pressed={color === item}
                style={{ background: item }}
                onClick={() => setColor(item)}
              />
            ))}
          </div>
          <button type="submit" className="confirm-btn" disabled={!name.trim()}>
            完成
          </button>
        </form>
      )}
    </div>
  )
}
