import { displayTitle, formatDue, type Task } from '../domain'

type NoteListProps = {
  notes: Task[]
  onOpen: (id: string) => void
  onCreate: () => void
}

export function NoteList({ notes, onOpen, onCreate }: NoteListProps) {
  if (notes.length === 0) {
    return (
      <div className="empty">
        <h2>还没有感想</h2>
        <p>记一条，像随口说给自己听。</p>
        <button type="button" className="btn primary" onClick={onCreate}>
          记一条
        </button>
      </div>
    )
  }

  return (
    <div className="note-scroll">
      <div className="note-list">
        {notes.map((note) => {
          const title = displayTitle(note) || '未命名'
          const preview = excerpt(note.body)
          return (
            <button key={note.id} type="button" className="note-row" onClick={() => onOpen(note.id)}>
              <span className="note-date">{note.due ? formatDue(note.due) : '未标日期'}</span>
              <span className="note-title">{title}</span>
              {preview && <span className="note-excerpt">{preview}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function excerpt(body: string): string {
  const text = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return ''
  return text.length > 72 ? `${text.slice(0, 72)}…` : text
}
