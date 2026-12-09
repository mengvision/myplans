import { useLayoutEffect, useRef, type RefObject } from 'react'

export function useAnchoredPanel<T extends HTMLElement>(anchorRef: RefObject<T | null>, active: boolean) {
  const panelRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!active) return
    const anchor = anchorRef.current
    const panel = panelRef.current
    if (!anchor || !panel) return

    function place() {
      if (!anchor || !panel) return
      const margin = 8
      const rect = anchor.getBoundingClientRect()
      const width = panel.offsetWidth
      const height = panel.offsetHeight
      let left = rect.left
      if (left + width > window.innerWidth - margin) left = window.innerWidth - margin - width
      if (left < margin) left = margin
      let top = rect.bottom + margin
      if (top + height > window.innerHeight - margin) {
        const above = rect.top - margin - height
        top = above >= margin ? above : margin
      }
      panel.style.left = `${left}px`
      panel.style.top = `${top}px`
      panel.style.visibility = 'visible'
    }

    panel.style.visibility = 'hidden'
    place()
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [active, anchorRef])

  return panelRef
}
