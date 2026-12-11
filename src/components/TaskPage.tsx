import { useEffect, useRef, useState } from 'react'
import { BackIcon, CollapseIcon, DownloadIcon, ExpandIcon, ShareIcon, TrashIcon } from '../icons'
import { SharePanel } from './SharePanel'
import { CategoryChoices } from './CategoryChoices'
import { PageEditor } from './PageEditor'
import { PageLinks, type RefItem } from './PageLinks'
import {
  categoryName,
  dueInfo,
  groupName,
  tint,
  type CategoryItem,
  type Group,
  type Task,
} from '../domain'

type TaskPageProps = {
  task: Task
  groups: Group[]
  categories: CategoryItem[]
  parentTitle: string
  variant?: 'task' | 'note' | 'draft'
  links?: {
    categories: { id: string; label: string }[]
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
  } | null
  autoFocusTitle: boolean
  expanded: boolean
  onToggleExpand: () => void
  onChange: (patch: Partial<Task>) => void
  onBack: () => void
  onDelete: () => void
}

export function TaskPage({ task, groups, categories, parentTitle, variant = 'task', links = null, autoFocusTitle, expanded, onToggleExpand, onChange, onBack, onDelete }: TaskPageProps) {
  const [tagDraft, setTagDraft] = useState('')
  const [shareOpen, setShareOpen] = useState(false)
  const shareAnchorRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef(task.body)
  const due = dueInfo(task.due, task.status)
  const writing = variant === 'note' || variant === 'draft'
  const sheetName = variant === 'draft' ? '草稿' : variant === 'note' ? '感想' : '任务'

  useEffect(() => {
    if (!autoFocusTitle) return
    document.getElementById('task-title')?.focus()
  }, [autoFocusTitle, task.id])

  function addTag(raw: string) {
    const tag = raw.trim().slice(0, 20)
    if (!tag || task.tags.includes(tag)) return
    onChange({ tags: [...task.tags, tag] })
    setTagDraft('')
  }

  return (
    <article className={expanded ? 'page full' : 'page peek'} aria-label={parentTitle}>
      <div className="page-bar">
        <button type="button" className="icon-btn" aria-label="返回" onClick={onBack}>
          <BackIcon />
        </button>
        <button type="button" className="icon-btn" aria-pressed={expanded} aria-label={expanded ? '半屏' : '全屏'} onClick={onToggleExpand}>
          {expanded ? <CollapseIcon /> : <ExpandIcon />}
        </button>
        <button type="button" className="icon-btn" aria-label="导出 Markdown" onClick={() => downloadMarkdown(task.title, bodyRef.current, sheetName)}>
          <DownloadIcon />
        </button>
        <div className="share-anchor" ref={shareAnchorRef}>
          <button
            type="button"
            className="icon-btn"
            aria-label="分享"
            aria-expanded={shareOpen}
            onClick={() => setShareOpen((open) => !open)}
          >
            <ShareIcon />
          </button>
          {shareOpen && <SharePanel taskId={task.id} anchorRef={shareAnchorRef} onClose={() => setShareOpen(false)} />}
        </div>
        <button type="button" className="icon-btn danger page-delete" aria-label="删除" onClick={onDelete}>
          <TrashIcon />
        </button>
      </div>
      <div className="page-scroll">
        <div className="page-inner">
          <label className="sr-only" htmlFor="task-title">
            标题
          </label>
          <input
            id="task-title"
            className="page-title"
            value={task.title}
            placeholder=""
            autoComplete="off"
            onChange={(event) => onChange({ title: event.target.value })}
          />
          {writing ? (
            <label className="note-when">
              <span className="sr-only">日期</span>
              <input type="date" value={task.due} onChange={(event) => onChange({ due: event.target.value })} />
            </label>
          ) : (
          <div className="page-props">
            <label className="field">
              <span>状态</span>
              <select
                value={task.status}
                style={{ backgroundColor: tint(groups.find((group) => group.id === task.status)?.color ?? '#8a8478', 0.2) }}
                onChange={(event) => {
                  if (groups.some((group) => group.id === event.target.value)) onChange({ status: event.target.value })
                }}
              >
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {groupName(groups, group.id)}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <span>分类</span>
              <CategoryChoices
                label="分类"
                value={task.category}
                options={categories.map((item) => ({ id: item.id, label: categoryName(categories, item.id) }))}
                onChange={(id) => {
                  if (categories.some((item) => item.id === id)) onChange({ category: id })
                }}
              />
            </div>
            <label className="field">
              <span>日期</span>
              <input type="date" value={task.due} onChange={(event) => onChange({ due: event.target.value })} />
              {due.tone !== 'later' && due.tone !== 'done' && <span className={`due tone-${due.tone}`}>{due.text}</span>}
            </label>
            <div className="field page-tags">
              <span id="tag-label">标签</span>
              <div className="tag-list">
                {task.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="tag tag-btn"
                    onClick={() => onChange({ tags: task.tags.filter((item) => item !== tag) })}
                  >
                    {tag}
                    <span className="sr-only">，移除</span>
                  </button>
                ))}
                <form
                  className="tag-add"
                  onSubmit={(event) => {
                    event.preventDefault()
                    addTag(tagDraft)
                  }}
                >
                  <input
                    aria-labelledby="tag-label"
                    value={tagDraft}
                    placeholder="添加标签"
                    autoComplete="off"
                    onChange={(event) => setTagDraft(event.target.value)}
                  />
                </form>
              </div>
            </div>
            </div>
          )}
          {links && (variant === 'draft' || variant === 'task') && (
            <PageLinks
              variant={variant}
              categories={links.categories}
              outgoing={links.outgoing}
              incoming={links.incoming}
              outgoingChoices={links.outgoingChoices}
              incomingChoices={links.incomingChoices}
              onOpen={links.onOpen}
              onAddOutgoing={links.onAddOutgoing}
              onRemoveOutgoing={links.onRemoveOutgoing}
              onAddIncoming={links.onAddIncoming}
              onRemoveIncoming={links.onRemoveIncoming}
              onPromote={links.onPromote}
            />
          )}
          <PageEditor
            key={task.id}
            initial={task.body}
            placeholder={writing ? '想到什么就写。输入 / 补上 Markdown 符号' : undefined}
            onMarkdown={(body) => {
              bodyRef.current = body
              onChange({ body })
            }}
          />
        </div>
      </div>
    </article>
  )
}

function downloadMarkdown(title: string, body: string, fallback: string) {
  const name = title.trim().replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || fallback
  const heading = title.trim()
  const text = heading ? `# ${heading}\n\n${body.trim()}\n` : `${body.trim()}\n`
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${name}.md`
  link.click()
  URL.revokeObjectURL(url)
}
