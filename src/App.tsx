import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AccountMenu } from './components/AccountMenu'
import { CalcPad } from './components/CalcPad'
import { BoardView } from './components/BoardView'
import { CategoryChoices } from './components/CategoryChoices'
import { LogPage } from './components/LogPage'
import { DraftBoard } from './components/DraftBoard'
import { type PageChoice } from './components/PageLinks'
import { NoteList } from './components/NoteList'
import { TableView } from './components/TableView'
import { TaskPage } from './components/TaskPage'
import {
  categoryName,
  cleanRefs,
  createTask,
  defaultCategories,
  defaultGroups,
  displayTitle,
  filterTasks,
  groupName,
  insertTask,
  draftCategory,
  isDraft,
  isLinkable,
  isLog,
  isNote,
  isPlan,
  sanitizeTaskRefs,
  logCategory,
  noteCategory,
  placeTask,
  sortNotes,
  sortTasks,
  todayISO,
  uid,
  type Category,
  type CategoryItem,
  type Group,
  type SortKey,
  type SortState,
  type Status,
  type Task,
} from './domain'
import { pageIdsIn, stripPageLink } from './pageRef'
import { loadTasks, pollSync, reloadTasks, saveCategories, saveGroups, saveTasks, sealHistory } from './persistence'
import { BoardIcon, PlusIcon, SearchIcon, TableIcon } from './icons'

type Toast = { message: string; undo?: () => void }
type ViewMode = 'board' | 'table'
type Surface = 'plans' | 'notes' | 'logs' | 'drafts'
type DraftFlow = 'row' | 'column'
type PageFrame = { id: string; expanded: boolean }

function readDraftFlow(): DraftFlow {
  try {
    return localStorage.getItem('anye.draft.flow') === 'column' ? 'column' : 'row'
  } catch {
    return 'row'
  }
}

function storeDraftFlow(flow: DraftFlow) {
  try {
    localStorage.setItem('anye.draft.flow', flow)
  } catch {
    return
  }
}

function readSurface(): Surface {
  if (window.location.hash === '#notes') return 'notes'
  if (window.location.hash === '#log') return 'logs'
  if (window.location.hash === '#drafts') return 'drafts'
  return 'plans'
}

function pageChoice(task: Task): PageChoice {
  const title = displayTitle(task)
  return {
    id: task.id,
    label: title || (isDraft(task) ? '未命名草稿' : '未命名任务'),
    hint: isDraft(task) ? '草稿' : '任务',
  }
}

export default function App() {
  const [tasks, setTasks] = useState<Task[]>([])
  const [groups, setGroups] = useState<Group[]>(defaultGroups)
  const [categories, setCategories] = useState<CategoryItem[]>(defaultCategories)
  const [ready, setReady] = useState(false)
  const [bootError, setBootError] = useState('')
  const [bootAttempt, setBootAttempt] = useState(0)
  const hydrated = useRef(false)
  const revRef = useRef(0)
  const dirtyRef = useRef(false)
  const applyingRemote = useRef(false)
  const saveTimer = useRef(0)
  const sealTimer = useRef(0)
  const [view, setView] = useState<ViewMode>('board')
  const [surface, setSurface] = useState<Surface>(readSurface)
  const [sort, setSort] = useState<SortState>({ key: null, dir: 'asc' })
  const [query, setQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<Category | 'all'>('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const [backStack, setBackStack] = useState<PageFrame[]>([])
  const [creatingId, setCreatingId] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const [draftFlow, setDraftFlow] = useState<DraftFlow>(readDraftFlow)
  const [calcOpen, setCalcOpen] = useState(false)
  const draftSnapshot = useRef<Task | null>(null)
  const holdOpen = useRef(false)

  useEffect(() => {
    let ignore = false
    loadTasks()
      .then((loaded) => {
        if (ignore) return
        hydrated.current = true
        revRef.current = loaded.rev
        setTasks(loaded.tasks)
        setGroups(loaded.groups)
        setCategories(loaded.categories)
        setReady(true)
      })
      .catch((error: unknown) => {
        if (ignore) return
        setBootError(error instanceof Error ? error.message : '读取本机数据库失败')
      })
    return () => {
      ignore = true
    }
  }, [bootAttempt])

  useEffect(() => {
    if (!hydrated.current || applyingRemote.current) return
    dirtyRef.current = true
    window.clearTimeout(saveTimer.current)
    window.clearTimeout(sealTimer.current)
    saveTimer.current = window.setTimeout(() => {
      saveTasks(sanitizeTaskRefs(tasks), true)
        .then((rev) => {
          revRef.current = rev
          dirtyRef.current = false
        })
        .catch(() => {
          setToast({ message: '没能写入本机数据库' })
        })
    }, 400)
    sealTimer.current = window.setTimeout(() => {
      sealHistory()
        .then((rev) => {
          revRef.current = rev
        })
        .catch(() => undefined)
    }, 3000)
    return () => {
      window.clearTimeout(saveTimer.current)
    }
  }, [tasks])

  useEffect(() => {
    if (!hydrated.current || applyingRemote.current) return
    saveGroups(groups, true).catch(() => {
      setToast({ message: '没能写入本机数据库' })
    })
  }, [groups])

  useEffect(() => {
    if (!hydrated.current || applyingRemote.current) return
    saveCategories(categories, true).catch(() => {
      setToast({ message: '没能写入本机数据库' })
    })
  }, [categories])

  useEffect(() => {
    if (!ready) return
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      pollSync(revRef.current)
        .then(async (sync) => {
          if (!sync.changed) return
          if (dirtyRef.current || openId || surface === 'logs') {
            setToast({
              message: '外部已修改',
              undo: () => {
                applyingRemote.current = true
                reloadTasks()
                  .then((loaded) => {
                    revRef.current = loaded.rev
                    setTasks(loaded.tasks)
                    setGroups(loaded.groups)
                    setCategories(loaded.categories)
                    dirtyRef.current = false
                  })
                  .finally(() => {
                    applyingRemote.current = false
                  })
              },
            })
            return
          }
          applyingRemote.current = true
          try {
            const loaded = await reloadTasks()
            revRef.current = loaded.rev
            setTasks(loaded.tasks)
            setGroups(loaded.groups)
            setCategories(loaded.categories)
          } finally {
            window.setTimeout(() => {
              applyingRemote.current = false
            }, 0)
          }
        })
        .catch(() => undefined)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [openId, ready, surface])

  useEffect(() => {
    function seal() {
      sealHistory().catch(() => undefined)
    }
    window.addEventListener('pagehide', seal)
    return () => window.removeEventListener('pagehide', seal)
  }, [])

  const openTaskRecord = tasks.find((task) => task.id === openId) ?? null

  useEffect(() => {
    const current = openTaskRecord ? displayTitle(openTaskRecord) : ''
    const home = surface === 'notes' ? '感想' : surface === 'logs' ? 'Daily' : surface === 'drafts' ? '草稿本' : '项目计划'
    document.title = current ? `${current} · ${home}` : home === '项目计划' ? '项目计划' : `${home} · 项目计划`
  }, [openTaskRecord, surface])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), toast.undo ? 6000 : 2800)
    return () => window.clearTimeout(timer)
  }, [toast])

  const dropUntouchedDraft = useCallback(() => {
    const snap = draftSnapshot.current
    if (!snap) return
    draftSnapshot.current = null
    setCreatingId(null)
    setTasks((current) =>
      current.filter((task) => task.id !== snap.id || task.title.trim() !== '' || task.body.trim() !== ''),
    )
  }, [])

  const closeDrawer = useCallback(() => {
    dropUntouchedDraft()
    setExpanded(false)
    setOpenId(null)
    setBackStack([])
  }, [dropUntouchedDraft])

  useEffect(() => {
    function onHash() {
      const hash = window.location.hash
      if (hash !== '#notes' && hash !== '#plans' && hash !== '#log' && hash !== '#drafts') return
      setSurface(readSurface())
      if (holdOpen.current) {
        holdOpen.current = false
        return
      }
      closeDrawer()
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [closeDrawer])

  const openTask = useCallback(
    (id: string) => {
      if (draftSnapshot.current?.id !== id) dropUntouchedDraft()
      setBackStack([])
      setExpanded(false)
      setOpenId(id)
    },
    [dropUntouchedDraft],
  )

  const addTask = useCallback(
    (partial?: Partial<Omit<Task, 'id'>>) => {
      dropUntouchedDraft()
      const task = createTask({
        status: groups[0]?.id ?? 'plan',
        category: categoryFilter === 'all' ? (categories[0]?.id ?? 'work') : categoryFilter,
        ...partial,
      })
      draftSnapshot.current = task
      setTasks((current) => insertTask(current, task))
      setCreatingId(task.id)
      setExpanded(false)
      setOpenId(task.id)
    },
    [categories, categoryFilter, dropUntouchedDraft, groups],
  )

  const addNote = useCallback(() => {
    dropUntouchedDraft()
    const task = createTask({ category: noteCategory, status: groups[0]?.id ?? 'plan', due: todayISO() })
    draftSnapshot.current = task
    setTasks((current) => insertTask(current, task))
    setCreatingId(task.id)
    setExpanded(true)
    setOpenId(task.id)
  }, [dropUntouchedDraft, groups])

  const addDraft = useCallback(() => {
    dropUntouchedDraft()
    const task = createTask({ category: draftCategory, status: groups[0]?.id ?? 'plan', due: todayISO() })
    draftSnapshot.current = task
    setTasks((current) => insertTask(current, task))
    setCreatingId(task.id)
    setExpanded(true)
    setOpenId(task.id)
  }, [dropUntouchedDraft, groups])

  const openNote = useCallback(
    (id: string) => {
      if (draftSnapshot.current?.id !== id) dropUntouchedDraft()
      setBackStack([])
      setExpanded(true)
      setOpenId(id)
    },
    [dropUntouchedDraft],
  )

  const openLinked = useCallback(
    (id: string) => {
      const target = tasks.find((task) => task.id === id)
      if (!target || !isLinkable(target) || target.id === openId) return
      if (draftSnapshot.current?.id !== id) dropUntouchedDraft()
      if (openId) setBackStack((stack) => [...stack, { id: openId, expanded }])
      if (isDraft(target)) setExpanded(true)
      setOpenId(id)
    },
    [dropUntouchedDraft, expanded, openId, tasks],
  )

  const goBack = useCallback(() => {
    const frame = backStack[backStack.length - 1]
    if (!frame || !tasks.some((task) => task.id === frame.id)) {
      closeDrawer()
      return
    }
    if (draftSnapshot.current?.id !== frame.id) dropUntouchedDraft()
    setBackStack(backStack.slice(0, -1))
    setExpanded(frame.expanded)
    setOpenId(frame.id)
  }, [backStack, closeDrawer, dropUntouchedDraft, tasks])

  const promoteDraft = useCallback(
    (categoryId: string) => {
      if (!openId || !categories.some((item) => item.id === categoryId)) return
      const current = tasks.find((task) => task.id === openId)
      if (!current || !isDraft(current)) return
      const status = groups[0]?.id ?? 'plan'
      const title = displayTitle(current)
      setTasks((items) => items.map((task) => (task.id === openId ? { ...task, category: categoryId, status } : task)))
      setCategoryFilter(categoryId)
      setToast({ message: title ? `「${title}」已转入项目计划` : '已转入项目计划' })
      if (window.location.hash !== '#plans') {
        holdOpen.current = true
        window.location.hash = '#plans'
      }
      setSurface('plans')
    },
    [categories, groups, openId, tasks],
  )

  const patchTask = useCallback((id: string, patch: Partial<Task>) => {
    setTasks((current) => {
      const next = current.map((task) => (task.id === id ? { ...task, ...patch } : task))
      if (patch.body === undefined) return next
      return next.map((task) => {
        if (task.id !== id || !isLinkable(task)) return task
        const refs = cleanRefs({ ...task, refs: pageIdsIn(task.body) }, next)
        if (refs.length === task.refs.length && refs.every((ref, index) => ref === task.refs[index])) return task
        return { ...task, refs }
      })
    })
  }, [])

  const moveTask = useCallback(
    (id: string, status: Status, beforeId: string | null) => {
      const task = tasks.find((item) => item.id === id)
      if (!task) return
      const placed = placeTask(tasks, id, status, beforeId)
      if (!placed) return
      setTasks(placed)
      if (task.status !== status) {
        const label = displayTitle(task)
        setToast({ message: label ? `已把「${label}」移到「${groupName(groups, status)}」` : `已移到「${groupName(groups, status)}」` })
      }
    },
    [groups, tasks],
  )

  const renameGroup = useCallback((id: string, name: string) => {
    setGroups((current) => current.map((group) => (group.id === id ? { ...group, name } : group)))
  }, [])

  const recolorGroup = useCallback((id: string, color: string) => {
    setGroups((current) => current.map((group) => (group.id === id ? { ...group, color } : group)))
  }, [])

  const addGroup = useCallback((name: string, color: string) => {
    const trimmed = name.trim().slice(0, 20)
    if (!trimmed || !/^#[0-9a-f]{6}$/i.test(color)) return
    setGroups((current) => [...current, { id: uid('group'), name: trimmed, color: color.toLowerCase() }])
  }, [])

  const removeGroup = useCallback(
    (id: string) => {
      const fallback = groups.find((group) => group.id !== id)?.id
      if (!fallback) return
      setGroups((current) => current.filter((group) => group.id !== id))
      setTasks((current) => current.map((task) => (task.status === id ? { ...task, status: fallback } : task)))
    },
    [groups],
  )

  const removeTask = useCallback(
    (id: string) => {
      const index = tasks.findIndex((task) => task.id === id)
      if (index < 0) return
      const task = tasks[index]
      if (draftSnapshot.current?.id === id) draftSnapshot.current = null
      const affected = tasks
        .filter((item) => item.id !== id && (item.refs.includes(id) || pageIdsIn(item.body).includes(id)))
        .map((item) => ({ id: item.id, refs: item.refs, body: item.body }))
      setTasks((current) => {
        const kept = current.filter((item) => item.id !== id)
        return kept.map((item) => {
          if (!affected.some((entry) => entry.id === item.id)) return item
          const body = stripPageLink(item.body, id)
          const refs = isLinkable(item) ? cleanRefs({ ...item, refs: pageIdsIn(body) }, kept) : []
          return { ...item, body, refs }
        })
      })
      setExpanded(false)
      setOpenId(null)
      setBackStack([])
      setCreatingId(null)
      setToast({
        message: displayTitle(task) ? `已删除「${displayTitle(task)}」` : '已删除这条任务',
        undo: () => {
          setTasks((current) => {
            const restored = current.map((item) => {
              const previous = affected.find((entry) => entry.id === item.id)
              return previous ? { ...item, refs: previous.refs, body: previous.body } : item
            })
            if (restored.some((item) => item.id === task.id)) return restored
            const next = restored.slice()
            next.splice(Math.min(index, next.length), 0, task)
            return next
          })
          setToast({ message: '已撤销删除' })
        },
      })
    },
    [tasks],
  )

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        const target = event.target
        if (target instanceof HTMLElement && target.closest('input, textarea, select')) {
          target.blur()
          return
        }
        if (openId && expanded) {
          setExpanded(false)
          return
        }
        if (openId) closeDrawer()
        return
      }
      if (event.key !== 'n' && event.key !== 'N') return
      if (event.metaKey || event.ctrlKey || event.altKey || openId) return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select')) return
      event.preventDefault()
      if (surface === 'logs') return
      if (surface === 'notes') addNote()
      else if (surface === 'drafts') addDraft()
      else addTask()
    }
    function blockSave(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', blockSave, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', blockSave, true)
    }
  }, [addDraft, addNote, addTask, closeDrawer, expanded, openId, surface])

  const planTasks = useMemo(() => tasks.filter(isPlan), [tasks])
  const notes = useMemo(() => sortNotes(tasks.filter(isNote)), [tasks])
  const drafts = useMemo(() => sortNotes(tasks.filter(isDraft)), [tasks])
  const citedIds = useMemo(() => {
    const ids = new Set<string>()
    for (const task of tasks) {
      if (!isLinkable(task)) continue
      for (const id of task.refs) ids.add(id)
    }
    return ids
  }, [tasks])
  const pageChoices = useMemo(() => {
    if (!openTaskRecord || isLog(openTaskRecord)) return []
    return tasks.filter((task) => isLinkable(task) && task.id !== openTaskRecord.id).map(pageChoice)
  }, [openTaskRecord, tasks])
  const log = tasks.find(isLog) ?? null

  useEffect(() => {
    if (!ready || surface !== 'logs') return
    setTasks((current) => {
      if (current.some(isLog)) return current
      return [
        ...current,
        {
          ...createTask({
            category: logCategory,
            title: 'Daily',
            status: groups[0]?.id ?? 'plan',
            due: '',
            body: `# ${todayISO()}\n\n`,
          }),
          id: 'log',
        },
      ]
    })
  }, [groups, ready, surface])
  const filtered = useMemo(
    () => filterTasks(planTasks, query, categoryFilter, groups, categories),
    [categories, categoryFilter, groups, planTasks, query],
  )
  const sorted = useMemo(() => sortTasks(filtered, sort, groups, categories), [categories, filtered, groups, sort])
  const filtersActive = query.trim() !== '' || categoryFilter !== 'all'
  const activeCategory = categoryFilter === 'all' ? '' : categoryName(categories, categoryFilter)

  const renameCategory = useCallback((id: string, name: string) => {
    setCategories((current) => current.map((item) => (item.id === id ? { ...item, name: name.slice(0, 20) } : item)))
  }, [])

  const addCategory = useCallback((name: string) => {
    const trimmed = name.trim().slice(0, 20)
    if (!trimmed) return
    setCategories((current) => [...current, { id: uid('cat'), name: trimmed }])
  }, [])

  const removeCategory = useCallback(
    (id: string) => {
      const fallback = categories.find((item) => item.id !== id)?.id
      if (!fallback) return
      setCategories((current) => current.filter((item) => item.id !== id))
      setTasks((current) => current.map((task) => (task.category === id ? { ...task, category: fallback } : task)))
      if (categoryFilter === id) setCategoryFilter('all')
    },
    [categories, categoryFilter],
  )
  function toggleSort(key: SortKey) {
    setSort((current) => {
      if (current.key !== key) return { key, dir: 'asc' }
      if (current.dir === 'asc') return { key, dir: 'desc' }
      return { key: null, dir: 'asc' }
    })
  }

  function clearFilters() {
    setQuery('')
    setCategoryFilter('all')
  }

  function addInColumn(status: Status) {
    if (groups.some((group) => group.id === status)) addTask({ status })
  }

  if (!ready) {
    return (
      <div className="app">
        <div className="boot">
          <p role="status">{bootError || '正在读取本机数据库…'}</p>
          {bootError && (
            <button type="button" className="btn" onClick={() => setBootAttempt((current) => current + 1)}>
              重试
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      <a className="skip" href="#main">
        跳到主要内容
      </a>
      <div className="app">
        <div className={openTaskRecord && !expanded ? 'workspace has-peek' : 'workspace'} id="main" tabIndex={-1}>
          <div
            className="home"
            inert={openTaskRecord && expanded ? true : undefined}
            onClick={(event) => {
              if (!openId || expanded) return
              const target = event.target
              if (!(target instanceof Element)) return
              if (target.closest('a, button, input, textarea, select, label, [role="button"]')) return
              closeDrawer()
            }}
          >
              <header className={surface === 'logs' ? 'top plain' : 'top'}>
                {surface === 'logs' ? (
                  <div className="plain-bar">
                    <h1>Daily</h1>
                    <nav className="plain-nav" aria-label="页面">
                      <a href="#plans">项目计划</a>
                      <a href="#notes">感想</a>
                      <a href="#drafts">草稿本</a>
                    </nav>
                    <div className="top-tools">
                      <button
                        type="button"
                        className="calc-open"
                        aria-keyshortcuts="Control+Shift+= Meta+Shift+="
                        aria-pressed={calcOpen}
                        onClick={() => setCalcOpen((current) => !current)}
                      >
                        计算
                      </button>
                      <AccountMenu tone="ink" />
                    </div>
                  </div>
                ) : (
                <div className="night-banner">
                  <StarryNight />
                  <h1>
                    <span className="night-emoji" aria-hidden="true">
                      {surface === 'notes' ? '🎙' : surface === 'drafts' ? '🗒' : '📝'}
                    </span>
                    {surface === 'notes' ? '感想' : surface === 'drafts' ? '草稿本' : '项目计划'}
                    <nav className="night-nav" aria-label="页面">
                      {surface !== 'plans' && (
                        <a className="night-link" href="#plans">
                          项目计划
                        </a>
                      )}
                      {surface !== 'notes' && (
                        <a className="night-link" href="#notes">
                          感想
                        </a>
                      )}
                      {surface !== 'drafts' && (
                        <a className="night-link" href="#drafts">
                          草稿本
                        </a>
                      )}
                      <a className="night-link" href="#log">
                        Daily
                      </a>
                    </nav>
                    <div className="top-tools">
                      <button
                        type="button"
                        className="calc-open light"
                        aria-keyshortcuts="Control+Shift+= Meta+Shift+="
                        aria-pressed={calcOpen}
                        onClick={() => setCalcOpen((current) => !current)}
                      >
                        计算
                      </button>
                      <AccountMenu tone="light" />
                    </div>
                  </h1>
                </div>
                )}
                {surface === 'notes' ? (
                <div className="toolbar note-bar">
                  <p className="lede">随手记一条，像说给自己听。</p>
                  <button type="button" className="btn primary" aria-keyshortcuts="N" onClick={addNote}>
                    <PlusIcon />
                    记一条
                    <kbd>N</kbd>
                  </button>
                </div>
                ) : surface === 'drafts' ? (
                <div className="toolbar note-bar">
                  <p className="lede">先摊在这儿，写到一半也没关系。</p>
                  <div className="cluster">
                    <fieldset className="segment">
                      <legend>排满</legend>
                      <label>
                        <input
                          type="radio"
                          name="draft-flow"
                          value="row"
                          checked={draftFlow === 'row'}
                          onChange={() => {
                            setDraftFlow('row')
                            storeDraftFlow('row')
                          }}
                        />
                        横向
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="draft-flow"
                          value="column"
                          checked={draftFlow === 'column'}
                          onChange={() => {
                            setDraftFlow('column')
                            storeDraftFlow('column')
                          }}
                        />
                        纵向
                      </label>
                    </fieldset>
                    <button type="button" className="btn primary" aria-keyshortcuts="N" onClick={addDraft}>
                      <PlusIcon />
                      新开一页
                      <kbd>N</kbd>
                    </button>
                  </div>
                </div>
                ) : surface === 'plans' ? (
                <div className="toolbar">
                  <CategoryChoices
                    label="分类"
                    value={categoryFilter}
                    options={[{ id: 'all', label: '全部' }, ...categories.map((item) => ({ id: item.id, label: categoryName(categories, item.id) }))]}
                    onChange={(id) => {
                      if (id === 'all' || categories.some((item) => item.id === id)) setCategoryFilter(id)
                    }}
                    onRename={renameCategory}
                    onDelete={removeCategory}
                    onCreate={addCategory}
                  />
                  <div className="cluster">
                    <fieldset className="segment">
                      <legend>视图</legend>
                      <label>
                        <input
                          type="radio"
                          name="plan-view"
                          value="board"
                          checked={view === 'board'}
                          onChange={() => setView('board')}
                        />
                        <BoardIcon />
                        看板
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="plan-view"
                          value="table"
                          checked={view === 'table'}
                          onChange={() => setView('table')}
                        />
                        <TableIcon />
                        表格
                      </label>
                    </fieldset>
                  </div>
                  <div className="cluster">
                    <label className="field search">
                      <span className="sr-only">搜索任务</span>
                      <SearchIcon />
                      <input
                        value={query}
                        placeholder="搜索标题、标签或正文"
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </label>
                    <button type="button" className="btn primary" aria-keyshortcuts="N" onClick={() => addTask()}>
                      <PlusIcon />
                      新建任务
                      <kbd>N</kbd>
                    </button>
                  </div>
                </div>
                ) : null}
              </header>
              <div className="view">
                {surface === 'notes' ? (
                  <NoteList notes={notes} onOpen={openNote} onCreate={addNote} />
                ) : surface === 'drafts' ? (
                  <DraftBoard drafts={drafts} flow={draftFlow} citedIds={citedIds} onOpen={openNote} onCreate={addDraft} />
                ) : surface === 'logs' ? (
                  log ? (
                    <LogPage
                      body={log.body}
                      onChange={(body) => patchTask(log.id, { body })}
                      library={tasks
                        .filter((task) => task.id !== log.id)
                        .map((task) => ({
                          id: task.id,
                          title: displayTitle(task) || (isDraft(task) ? '未命名草稿' : isNote(task) ? '未命名感想' : '未命名任务'),
                          body: task.body,
                        }))}
                      onOpenDoc={(id) => {
                        const task = tasks.find((item) => item.id === id)
                        if (!task) return
                        if (isNote(task) || isDraft(task)) openNote(id)
                        else openTask(id)
                      }}
                      onReplaceDoc={(id, body) => patchTask(id, { body })}
                    />
                  ) : null
                ) : view === 'board' && !(filtered.length === 0 && filtersActive) ? (
                  <BoardView
                    groups={groups}
                    tasks={filtered}
                    onOpen={openTask}
                    onMove={moveTask}
                    onAdd={addInColumn}
                    onRename={(id, title) => patchTask(id, { title })}
                    onDelete={removeTask}
                    pendingTitleEdit={null}
                    onAddGroup={addGroup}
                    onRenameGroup={renameGroup}
                    onRecolorGroup={recolorGroup}
                    onDeleteGroup={removeGroup}
                  />
                ) : filtered.length === 0 ? (
                  <div className="empty">
                    <h2>{query.trim() ? '没有匹配的任务' : activeCategory ? `「${activeCategory}」里还没有任务` : '还没有任务'}</h2>
                    <p>
                      {filtersActive
                        ? '换个分类，或把筛选清掉。'
                        : '新建一条任务，它会同时出现在看板和表格里。'}
                    </p>
                    <div className="cluster">
                      {filtersActive && (
                        <button type="button" className="btn" onClick={clearFilters}>
                          清除筛选
                        </button>
                      )}
                      <button type="button" className="btn primary" onClick={() => addTask()}>
                        新建任务
                      </button>
                    </div>
                  </div>
                ) : (
                  <TableView
                    groups={groups}
                    categories={categories}
                    tasks={sorted}
                    sort={sort}
                    onSort={toggleSort}
                    onOpen={openTask}
                    onPatch={patchTask}
                  />
                )}
              </div>
          </div>
          {openTaskRecord && (
            <TaskPage
              key={openTaskRecord.id}
              task={openTaskRecord}
              groups={groups}
              categories={categories}
              parentTitle={isDraft(openTaskRecord) ? '草稿本' : isNote(openTaskRecord) ? '感想' : '项目计划'}
              variant={isDraft(openTaskRecord) ? 'draft' : isNote(openTaskRecord) ? 'note' : 'task'}
              pages={pageChoices}
              promote={
                isDraft(openTaskRecord)
                  ? {
                      categories: categories.map((item) => ({ id: item.id, label: categoryName(categories, item.id) })),
                      onPromote: promoteDraft,
                    }
                  : null
              }
              onOpenPage={openLinked}
              autoFocusTitle={creatingId === openTaskRecord.id}
              expanded={expanded}
              onToggleExpand={() => setExpanded((current) => !current)}
              onChange={(patch) => patchTask(openTaskRecord.id, patch)}
              onBack={goBack}
              onDelete={() => removeTask(openTaskRecord.id)}
            />
          )}
        </div>
      </div>
      <CalcPad open={calcOpen} onOpen={() => setCalcOpen(true)} onClose={() => setCalcOpen(false)} />
      <div className="toast-region" aria-live="polite">
        {toast && (
          <div className="toast">
            <p>{toast.message}</p>
            {toast.undo && (
              <button type="button" onClick={toast.undo}>
                {toast.message === '外部已修改' ? '重新加载' : '撤销'}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}

function StarryNight() {
  const stars = [
    [250, 58, 5],
    [430, 108, 3.5],
    [590, 46, 6],
    [760, 96, 4],
    [940, 54, 5],
    [1088, 118, 3.5],
  ] as const
  return (
    <svg className="night-art" viewBox="0 0 1440 220" preserveAspectRatio="xMinYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="night-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0c2146" />
          <stop offset="48%" stopColor="#163e78" />
          <stop offset="100%" stopColor="#0e2c58" />
        </linearGradient>
        <radialGradient id="moon-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#f4e2a2" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#f4e2a2" stopOpacity="0" />
        </radialGradient>
        <filter id="night-brush" x="-4%" y="-25%" width="108%" height="150%">
          <feTurbulence type="turbulence" baseFrequency="0.008 0.02" numOctaves="2" seed="4" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="7" />
        </filter>
        <mask id="moon-cut">
          <rect width="1440" height="220" fill="black" />
          <circle cx="1268" cy="72" r="28" fill="white" />
          <circle cx="1284" cy="62" r="24" fill="black" />
        </mask>
      </defs>
      <rect width="1440" height="220" fill="url(#night-sky)" />
      <g filter="url(#night-brush)">
        <path d="M-20 36c180-48 250 78 460 28s250-92 470-18 280 70 500 6" fill="none" stroke="#1d4f92" strokeWidth="42" strokeLinecap="round" />
        <path d="M-30 92c160 62 300-70 520-6s300 100 500 16 280-90 450-8" fill="none" stroke="#3f7ec4" strokeWidth="22" strokeLinecap="round" />
        <path d="M0 150c190-30 280 55 500 8s300-70 500-4 250 48 450 10" fill="none" stroke="#16386e" strokeWidth="30" strokeLinecap="round" />
        <path d="M40 70c140-36 220 40 360 6s180-52 340-8 200 46 360 4 180-40 320-6" fill="none" stroke="#d7e6f6" strokeWidth="7" strokeLinecap="round" opacity="0.85" />
        <path d="M80 128c150 28 240-48 400-6s220 54 390 4 210-40 340-4 160 24 250 8" fill="none" stroke="#e6c86a" strokeWidth="6" strokeLinecap="round" opacity="0.8" />
        <path d="M1188 28c48-22 108-8 112 36 4 40-40 62-78 48-28-10-40-46-16-66 16-14 48-12 70-2" fill="none" stroke="#8eb7e4" strokeWidth="10" strokeLinecap="round" />
        <path d="M1210 48c28-8 52 8 50 28-2 16-18 26-34 20" fill="none" stroke="#f3e6b4" strokeWidth="5" strokeLinecap="round" />
      </g>
      <circle cx="1268" cy="72" r="58" fill="url(#moon-glow)" />
      <circle cx="1268" cy="72" r="28" fill="#f6e7aa" mask="url(#moon-cut)" />
      <g>
        {stars.map(([cx, cy, r]) => (
          <g key={`${cx}-${cy}`}>
            <circle cx={cx} cy={cy} r={r * 4.4} fill="none" stroke="#f3e4ae" strokeWidth="2.4" opacity="0.28" />
            <circle cx={cx} cy={cy} r={r * 2.5} fill="none" stroke="#f8efcf" strokeWidth="2" opacity="0.55" />
            <circle cx={cx} cy={cy} r={r} fill="#fff6d4" />
            <circle cx={cx} cy={cy} r={r * 0.38} fill="#fff" />
          </g>
        ))}
      </g>
      <path fill="#0c2418" d="M18 220c-8-70 4-120 28-188 6 62 34 28 22-8 18 48 8 96 34 132 16-28 10-70 26-108 4 58 28 96 16 172H18z" />
      <path fill="#143222" opacity="0.85" d="M46 220c2-80 16-120 8-170 14 54 8 110 20 170H46z" />
    </svg>
  )
}
