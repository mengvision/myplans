import { ChevronIcon } from '../icons'
import {
  categoryName,
  displayTitle,
  dueInfo,
  groupName,
  tint,
  todayISO,
  type CategoryItem,
  type Group,
  type SortKey,
  type SortState,
  type Task,
} from '../domain'

type TableViewProps = {
  groups: Group[]
  categories: CategoryItem[]
  tasks: Task[]
  sort: SortState
  onSort: (key: SortKey) => void
  onOpen: (id: string) => void
  onPatch: (id: string, patch: Partial<Task>) => void
}

const columns: { key: SortKey; label: string }[] = [
  { key: 'title', label: '任务' },
  { key: 'status', label: '状态' },
  { key: 'category', label: '分类' },
  { key: 'due', label: '日期' },
]

function ariaSort(sort: SortState, key: SortKey): 'ascending' | 'descending' | 'none' {
  if (sort.key !== key) return 'none'
  return sort.dir === 'asc' ? 'ascending' : 'descending'
}

export function TableView({ groups, categories, tasks, sort, onSort, onOpen, onPatch }: TableViewProps) {
  const today = todayISO()

  return (
    <div className="table-wrap">
      <table className="grid">
        <caption className="sr-only">任务。状态和日期可以直接修改。</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" aria-sort={ariaSort(sort, column.key)}>
                <button type="button" className="sort-btn" onClick={() => onSort(column.key)}>
                  {column.label}
                  <span className={sort.key === column.key && sort.dir === 'desc' ? 'chevron desc' : 'chevron'} aria-hidden="true">
                    {sort.key === column.key ? <ChevronIcon size={16} /> : null}
                  </span>
                </button>
              </th>
            ))}
            <th scope="col">标签</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => {
            const title = displayTitle(task)
            const due = dueInfo(task.due, task.status, today)
            return (
              <tr key={task.id} data-task-id={task.id}>
                <th scope="row">
                  <button type="button" className="title-btn" onClick={() => onOpen(task.id)}>
                    {title}
                  </button>
                </th>
                <td>
                  <select
                    className="cell-select"
                    style={{ backgroundColor: tint(groups.find((group) => group.id === task.status)?.color ?? '#8a8478', 0.2) }}
                    aria-label={`${title} 的状态`}
                    value={task.status}
                    onChange={(event) => {
                      if (groups.some((group) => group.id === event.target.value)) {
                        onPatch(task.id, { status: event.target.value })
                      }
                    }}
                  >
                    {groups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {groupName(groups, group.id)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {categoryName(categories, task.category)}
                </td>
                <td>
                  <div className="date-cell">
                    <input
                      type="date"
                      aria-label={`${title} 的日期`}
                      value={task.due}
                      onChange={(event) => onPatch(task.id, { due: event.target.value })}
                    />
                    {due.tone !== 'later' && due.tone !== 'done' && (
                      <span className={`due tone-${due.tone}`}>{due.text}</span>
                    )}
                  </div>
                </td>
                <td>
                  {task.tags.length > 0 ? task.tags.join('、') : <span className="tone-none">无</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
