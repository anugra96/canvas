import { useCallback, useEffect, useRef, useState } from 'react'

export interface CanvasTrailEntry {
  id: string
  label: string
}

const CANVAS_PATH = /^\/canvas\/([^/]+)\/?$/

function canvasIdFromPath(pathname: string): string | null {
  const match = CANVAS_PATH.exec(pathname)
  if (!match?.[1]) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

function pathForTrail(trail: CanvasTrailEntry[]): string {
  const current = trail.at(-1)
  return current ? `/canvas/${encodeURIComponent(current.id)}` : '/'
}

function isTrail(value: unknown): value is CanvasTrailEntry[] {
  return Array.isArray(value) && value.every((entry) => (
    entry && typeof entry.id === 'string' && typeof entry.label === 'string'
  ))
}

/** History state keeps the full trail; a fresh deep link only knows the current canvas. */
function trailFromLocation(): CanvasTrailEntry[] {
  const state = window.history.state as { trail?: unknown } | null
  const id = canvasIdFromPath(window.location.pathname)
  if (isTrail(state?.trail) && state.trail.at(-1)?.id === (id ?? undefined)) return state.trail
  return id ? [{ id, label: '' }] : []
}

/**
 * Asked before the browser's Back/Forward leaves the open canvas. It returns true when it takes over:
 * the canvas URL is put back, and the guard calls `proceed` once leaving is allowed (saved, or the
 * user chose to leave without saving). It returns false when there is nothing to protect.
 */
export type NavigationGuard = (proceed: () => void) => boolean

let navigationGuard: NavigationGuard | null = null

export function setNavigationGuard(guard: NavigationGuard | null): void {
  navigationGuard = guard
}

/**
 * Runs an in-app navigation through the open editor's guard. The guard takes over by calling
 * `proceed` once leaving is allowed; without one, `proceed` runs immediately.
 */
export function navigateWithGuard(proceed: () => void): void {
  if (navigationGuard?.(proceed)) return
  proceed()
}

/** The open-canvas trail, mirrored to the URL so reload, links, and Back/Forward work. */
export function useCanvasTrail() {
  const [trail, setTrailState] = useState(trailFromLocation)
  const trailRef = useRef(trail)

  useEffect(() => {
    window.history.replaceState({ trail: trailRef.current }, '', pathForTrail(trailRef.current))
    const onPopState = () => {
      const next = trailFromLocation()
      const previous = trailRef.current
      const go = () => {
        trailRef.current = next
        setTrailState(next)
      }
      const proceed = () => {
        window.history.pushState({ trail: next }, '', pathForTrail(next))
        go()
      }
      if (navigationGuard?.(proceed)) {
        // Unsaved work: stay on the canvas URL until the editor lets the user leave.
        window.history.pushState({ trail: previous }, '', pathForTrail(previous))
        return
      }
      go()
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const setTrail = useCallback((update: (current: CanvasTrailEntry[]) => CanvasTrailEntry[]) => {
    const current = trailRef.current
    const next = update(current)
    if (next === current) return
    const path = pathForTrail(next)
    if (path === window.location.pathname) window.history.replaceState({ trail: next }, '', path)
    else window.history.pushState({ trail: next }, '', path)
    trailRef.current = next
    setTrailState(next)
  }, [])

  return [trail, setTrail] as const
}
