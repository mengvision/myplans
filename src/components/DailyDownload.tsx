import { useEffect, useMemo, useRef, useState } from 'react'
import { useAnchoredPanel } from '../anchoredPanel'
import {
  countDays,
  dailyDownloadName,
  dailyMonths,
  downloadTextFile,
  monthEnd,
  monthLabel,
  sliceDaily,
  wholeDaily,
} from '../dailyExport'
import { DownloadIcon } from '../icons'

export function DailyDownload({ source }: { source: string }) {
  const anchorRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [note, setNote] = useState('')
  const panelRef = useAnchoredPanel(anchorRef, open)
  const months = useMemo(() => dailyMonths(source), [source])
  const pickedMonth = months.find((month) => from === `${month}-01` && to === monthEnd(month)) ?? ''
  const days = from || to ? countDays(source, from, to) : 0

  useEffect(() => {
    if (open) panelRef.current?.focus()
  }, [open, panelRef])

  useEffect(() => {
    if (!open) return
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    function onPointer(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node) || panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [open, panelRef])

  function fillLatest() {
    const month = months[0]
    if (!month) return
    setFrom(`${month}-01`)
    setTo(monthEnd(month))
  }

  function downloadAll() {
    const text = wholeDaily(source)
    if (!text) {
      setNote('还没有内容')
      return
    }
    downloadTextFile('Daily', text)
    setNote('')
    setOpen(false)
  }

  function downloadRange() {
    const text = sliceDaily(source, from, to)
    if (!text) {
      setNote('这段没有日记')
      return
    }
    downloadTextFile(dailyDownloadName(from, to), text)
    setNote('')
    setOpen(false)
  }

  return (
    <div className="log-export-anchor" ref={anchorRef}>
      <button
        type="button"
        className="log-mode"
        aria-label="下载 Markdown"
        aria-expanded={open}
        title="下载 Markdown"
        onClick={() => {
          if (open) {
            setOpen(false)
            return
          }
          setNote('')
          if (!from && !to) fillLatest()
          setOpen(true)
        }}
      >
        <DownloadIcon />
      </button>
      {open && (
        <div ref={panelRef} className="log-export" role="dialog" aria-label="下载 Markdown" tabIndex={-1}>
          <p className="log-export-title">下载 Markdown</p>
          <button type="button" className="log-export-btn" onClick={downloadAll}>
            全部
          </button>
          <label>
            <span>从</span>
            <input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setNote('') }} />
          </label>
          <label>
            <span>到</span>
            <input type="date" value={to} onChange={(event) => { setTo(event.target.value); setNote('') }} />
          </label>
          {months.length > 0 && (
            <label>
              <span>月份</span>
              <select
                value={pickedMonth}
                onChange={(event) => {
                  const month = event.target.value
                  setNote('')
                  if (!month) return
                  setFrom(`${month}-01`)
                  setTo(monthEnd(month))
                }}
              >
                <option value="">选择月份</option>
                {months.map((month) => (
                  <option key={month} value={month}>
                    {monthLabel(month)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="log-export-row">
            <span>{from || to ? (days === 0 ? '这段没有日记' : `${days} 天`) : ''}</span>
            <button type="button" className="log-export-btn primary" disabled={(!from && !to) || days === 0} onClick={downloadRange}>
              下载这段
            </button>
          </div>
          {note && <p className="log-export-note">{note}</p>}
        </div>
      )}
    </div>
  )
}
