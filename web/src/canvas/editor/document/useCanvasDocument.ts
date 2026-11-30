import { useCallback, useEffect, useRef, useState } from 'react'

import {
  canvasDatabaseTarget,
  canvasDistrictsEnabled,
  canvasPlatform,
  canvasReviewMode,
  mergeCanvas,
  withCanvasDatabaseTarget,
  withCanvasDistricts,
  withCanvasPlatform,
  withCanvasReviewMode,
  type CanvasDocument,
  type DatabaseTarget,
  type JsonCanvas,
  type MergeConflict,
  type Ontology,
  type Platform,
  type ReviewMode,
} from '@canvas/contract'

import type { CanvasClient } from '../../../api/client'
import { CanvasConflictError } from '../../../api/errors'
import { fromFlowCanvas, toFlowCanvas, type CanvasFlowEdge, type CanvasFlowNode } from '../../model/adapter'
import { setNavigationGuard } from '../../../navigation'
import { autosaveDelay, isNetworkFailure, useLeaveGuard } from '../saveSafety'
import type { SaveStatus } from '../CanvasToolbar'
import { readValidationSuppressions, withValidationSuppressions, type ValidationSuppression } from '../validationSuppressions'

interface UseCanvasDocumentInput {
  client: CanvasClient
  document: CanvasDocument
  ontology: Ontology
  nodes: CanvasFlowNode[]
  edges: CanvasFlowEdge[]
  suppressions: ValidationSuppression[]
  reviewModesEnabled: boolean
  setNodes: (update: (current: CanvasFlowNode[]) => CanvasFlowNode[]) => void
  setEdges: (update: (current: CanvasFlowEdge[]) => CanvasFlowEdge[]) => void
  setSuppressions: (update: (current: ValidationSuppression[]) => ValidationSuppression[]) => void
  resetHistory: (snapshot: {
    nodes: CanvasFlowNode[]
    edges: CanvasFlowEdge[]
    databaseTarget?: DatabaseTarget
  }) => void
  onBack: () => void
  onReloaded?: () => void
}

type SaveOutcome =
  | { kind: 'saved'; document: CanvasDocument }
  | { kind: 'conflict' }
  | { kind: 'failed'; reason: string }

interface LocalCanvasState {
  nodes: CanvasFlowNode[]
  edges: CanvasFlowEdge[]
  suppressions: ValidationSuppression[]
  reviewMode: ReviewMode
  districtsEnabled: boolean
  databaseTarget?: DatabaseTarget
  platform?: Platform
}

function withLocalItem<T extends { id: string }>(items: T[], id: string, item: T | undefined): T[] {
  const index = items.findIndex((candidate) => candidate.id === id)
  if (item) {
    return index >= 0
      ? items.map((candidate, itemIndex) => (itemIndex === index ? item : candidate))
      : [...items, item]
  }
  return index >= 0 ? items.filter((candidate) => candidate.id !== id) : items
}

function withLocalConflictVersions(
  current: JsonCanvas,
  local: JsonCanvas,
  conflicts: MergeConflict[],
): JsonCanvas {
  let nodes = [...(current.nodes ?? [])]
  let edges = [...(current.edges ?? [])]
  const app = { ...((current.app ?? {}) as Record<string, unknown>) }
  for (const conflict of conflicts) {
    if (conflict.kind === 'setting') {
      const localApp = (local.app ?? {}) as Record<string, unknown>
      if (Object.prototype.hasOwnProperty.call(localApp, conflict.id)) {
        app[conflict.id] = localApp[conflict.id]
      } else {
        delete app[conflict.id]
      }
      continue
    }
    if (conflict.kind === 'node') {
      const localItem = (local.nodes ?? []).find((item) => item.id === conflict.id)
      nodes = withLocalItem(nodes, conflict.id, localItem)
    } else {
      const localItem = (local.edges ?? []).find((item) => item.id === conflict.id)
      edges = withLocalItem(edges, conflict.id, localItem)
    }
  }
  const result: JsonCanvas = { ...current, nodes, edges }
  if (Object.keys(app).length > 0) result.app = app as JsonCanvas['app']
  else delete result.app
  return result
}

export function useCanvasDocument({
  client,
  document,
  ontology,
  nodes,
  edges,
  suppressions,
  reviewModesEnabled,
  setNodes,
  setEdges,
  setSuppressions,
  resetHistory,
  onBack,
  onReloaded,
}: UseCanvasDocumentInput) {
  const [title, setTitle] = useState(document.title)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameBusy, setRenameBusy] = useState(false)
  const [baseCanvas, setBaseCanvas] = useState<JsonCanvas>(document.canvas)
  const baseCanvasRef = useRef(document.canvas)
  const [reviewMode, setReviewMode] = useState<ReviewMode>(() => canvasReviewMode(document.canvas))
  const effectiveReviewMode: ReviewMode = reviewModesEnabled ? reviewMode : 'design'
  const [districtsEnabled, setDistrictsEnabled] = useState(() => canvasDistrictsEnabled(document.canvas))
  const [databaseTarget, setDatabaseTarget] = useState<DatabaseTarget | undefined>(
    () => canvasDatabaseTarget(document.canvas),
  )
  const [platform, setPlatform] = useState<Platform | undefined>(
    () => canvasPlatform(document.canvas),
  )
  const etagRef = useRef(document.etag)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<SaveStatus>('saved')
  const [saveFailures, setSaveFailures] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [conflicts, setConflicts] = useState<MergeConflict[]>([])
  const [pendingLocal, setPendingLocal] = useState<JsonCanvas | null>(null)
  const [leavePrompt, setLeavePrompt] = useState<string | null>(null)
  const leaveActionRef = useRef<(() => void) | null>(null)
  const revisionRef = useRef(0)
  const inFlightRef = useRef<Promise<SaveOutcome> | null>(null)
  const localRef = useRef<LocalCanvasState>({
    nodes,
    edges,
    suppressions,
    reviewMode: effectiveReviewMode,
    districtsEnabled,
    databaseTarget,
    platform,
  })
  const conflictStateRef = useRef({ conflicts, pendingLocal })
  useEffect(() => {
    conflictStateRef.current = { conflicts, pendingLocal }
  }, [conflicts, pendingLocal])
  useEffect(() => {
    localRef.current = {
      nodes,
      edges,
      suppressions,
      reviewMode: effectiveReviewMode,
      districtsEnabled,
      databaseTarget,
      platform,
    }
  }, [databaseTarget, districtsEnabled, edges, effectiveReviewMode, nodes, platform, suppressions])

  const adoptBaseCanvas = useCallback((canvas: JsonCanvas) => {
    baseCanvasRef.current = canvas
    setBaseCanvas(canvas)
  }, [])

  const adoptEtag = useCallback((nextEtag: string) => {
    etagRef.current = nextEtag
  }, [])

  const markDirty = useCallback(() => {
    revisionRef.current += 1
    setDirty(true)
    setStatus('dirty')
    setNotice('')
  }, [])

  const buildCanvas = useCallback((base = baseCanvasRef.current) => {
    const current = localRef.current
    return withCanvasPlatform(
      withCanvasDatabaseTarget(
        withCanvasDistricts(
          withCanvasReviewMode(
            withValidationSuppressions(fromFlowCanvas(current.nodes, current.edges, base), current.suppressions),
            current.reviewMode,
          ),
          current.districtsEnabled,
        ),
        current.databaseTarget,
      ),
      current.platform,
    )
  }, [])

  const buildSaveCanvas = useCallback(() => {
    const current = buildCanvas()
    const snapshot = conflictStateRef.current
    return snapshot.pendingLocal && snapshot.conflicts.length > 0
      ? withLocalConflictVersions(current, snapshot.pendingLocal, snapshot.conflicts)
      : current
  }, [buildCanvas])

  const hasUnsavedWork = dirty || saving || conflicts.length > 0 || pendingLocal !== null
  const retryScheduled = status === 'offline'
    && dirty
    && !saving
    && conflicts.length === 0
    && leavePrompt === null

  const changeReviewMode = useCallback((mode: ReviewMode) => {
    if (!reviewModesEnabled && mode !== 'design') return
    setReviewMode(mode)
    markDirty()
  }, [markDirty, reviewModesEnabled])

  const changeDistrictsEnabled = useCallback((enabled: boolean) => {
    setDistrictsEnabled(enabled)
    markDirty()
  }, [markDirty])

  const changeDatabaseTarget = useCallback((target: DatabaseTarget | undefined) => {
    setDatabaseTarget(target)
    markDirty()
  }, [markDirty])

  const changePlatform = useCallback((next: Platform | undefined) => {
    setPlatform(next)
    markDirty()
  }, [markDirty])

  const applyConflict = useCallback((latest: CanvasDocument) => {
    leaveActionRef.current = null
    setLeavePrompt(null)
    const local = buildCanvas()
    const merged = mergeCanvas(baseCanvasRef.current, local, latest.canvas)
    const flow = toFlowCanvas(merged.canvas, ontology)
    setNodes(() => flow.nodes)
    setEdges(() => flow.edges)
    resetHistory({ ...flow, databaseTarget: canvasDatabaseTarget(merged.canvas) })
    adoptBaseCanvas(latest.canvas)
    adoptEtag(latest.etag)
    setReviewMode(canvasReviewMode(merged.canvas))
    setDistrictsEnabled(canvasDistrictsEnabled(merged.canvas))
    setDatabaseTarget(canvasDatabaseTarget(merged.canvas))
    setPlatform(canvasPlatform(merged.canvas))
    setSuppressions(() => readValidationSuppressions(merged.canvas))
    if (merged.conflicts.length > 0) {
      setPendingLocal(local)
      setConflicts(merged.conflicts)
      setDirty(false)
      setStatus('conflict')
      setNotice('Another editor changed the same content. Choose a resolution.')
    } else {
      setPendingLocal(null)
      setConflicts([])
      setDirty(true)
      setStatus('dirty')
      setNotice('Merged changes from another editor. Saving again.')
    }
  }, [
    adoptBaseCanvas,
    adoptEtag,
    buildCanvas,
    ontology,
    resetHistory,
    setEdges,
    setNodes,
    setSuppressions,
  ])

  const performSave = useCallback(async (
    canvasOverride?: JsonCanvas,
    etagOverride?: string,
  ): Promise<SaveOutcome> => {
    let canvas = canvasOverride ?? buildSaveCanvas()
    let requestEtag = etagOverride ?? etagRef.current
    setSaving(true)
    setStatus('saving')
    setError('')
    try {
      for (;;) {
        setStatus('saving')
        setError('')
        const revision = revisionRef.current
        try {
          const saved = await client.saveCanvas(document.id, requestEtag, canvas)
          adoptEtag(saved.etag)
          adoptBaseCanvas(saved.canvas)
          setSaveFailures(0)
          if (revisionRef.current === revision) {
            setReviewMode(canvasReviewMode(saved.canvas))
            setDistrictsEnabled(canvasDistrictsEnabled(saved.canvas))
            setDatabaseTarget(canvasDatabaseTarget(saved.canvas))
            setPlatform(canvasPlatform(saved.canvas))
            setSuppressions(() => readValidationSuppressions(saved.canvas))
            setDirty(false)
            setStatus('saved')
            setNotice('')
            setConflicts([])
            setPendingLocal(null)
            setLeavePrompt(null)
            const pendingLeave = leaveActionRef.current
            leaveActionRef.current = null
            pendingLeave?.()
            return { kind: 'saved', document: saved }
          }
          setDirty(true)
          setStatus('dirty')
          setNotice('')
          setConflicts([])
          setPendingLocal(null)
          canvas = buildSaveCanvas()
          requestEtag = saved.etag
        } catch (cause) {
          if (cause instanceof CanvasConflictError) {
            applyConflict(cause.latest)
            return { kind: 'conflict' }
          }
          const networkFailure = isNetworkFailure(cause)
          const reason = networkFailure
            ? 'Offline. The canvas was not saved.'
            : cause instanceof Error
              ? cause.message
              : 'Could not save the canvas.'
          setSaveFailures((count) => count + 1)
          if (networkFailure) {
            setStatus('offline')
          } else {
            setError(reason)
            setStatus('error')
          }
          return { kind: 'failed', reason }
        }
      }
    } finally {
      setSaving(false)
    }
  }, [
    adoptBaseCanvas,
    adoptEtag,
    applyConflict,
    buildSaveCanvas,
    client,
    document.id,
    setSuppressions,
  ])

  const runSave = useCallback((canvasOverride?: JsonCanvas, etagOverride?: string) => {
    const existing = inFlightRef.current
    if (existing) return existing
    const promise = performSave(canvasOverride, etagOverride)
    inFlightRef.current = promise
    void promise.finally(() => {
      if (inFlightRef.current === promise) inFlightRef.current = null
    })
    return promise
  }, [performSave])

  const save = useCallback((canvasOverride?: JsonCanvas, etagOverride?: string) => {
    if (conflicts.length > 0 && !canvasOverride) {
      setNotice('Choose Keep mine or Load latest first.')
      return Promise.resolve(null)
    }
    return runSave(canvasOverride, etagOverride).then((outcome) => (
      outcome.kind === 'saved' ? outcome.document : null
    ))
  }, [conflicts.length, runSave])

  useEffect(() => {
    if (!dirty || saving || conflicts.length > 0 || leavePrompt !== null) return
    const timer = window.setTimeout(() => {
      void save()
    }, autosaveDelay(saveFailures))
    return () => window.clearTimeout(timer)
  }, [baseCanvas, dirty, edges, leavePrompt, nodes, save, saveFailures, saving, conflicts.length])

  useLeaveGuard(hasUnsavedWork, () => {
    if (!saving && conflicts.length === 0 && leavePrompt === null) void save()
  })

  const requestLeave = useCallback(async (action: () => void) => {
    leaveActionRef.current = action
    setLeavePrompt(null)
    if (conflicts.length > 0) {
      leaveActionRef.current = null
      setNotice('Choose Keep mine or Load latest before leaving.')
      return
    }
    if (!hasUnsavedWork) {
      leaveActionRef.current = null
      action()
      return
    }
    const outcome = await runSave()
    if (outcome.kind === 'saved') {
      if (leaveActionRef.current) {
        leaveActionRef.current = null
        action()
      }
      return
    }
    if (outcome.kind === 'conflict') {
      leaveActionRef.current = null
      setLeavePrompt(null)
      setNotice('Choose Keep mine or Load latest before leaving.')
      return
    }
    setLeavePrompt(outcome.reason)
  }, [conflicts.length, hasUnsavedWork, runSave])

  // The browser's Back/Forward goes through the same leave flow as the All canvases button.
  const guardStateRef = useRef({ hasUnsavedWork, requestLeave })
  useEffect(() => {
    guardStateRef.current = { hasUnsavedWork, requestLeave }
  }, [hasUnsavedWork, requestLeave])
  useEffect(() => {
    setNavigationGuard((proceed) => {
      const { hasUnsavedWork: unsaved, requestLeave: leaveWith } = guardStateRef.current
      if (!unsaved) return false
      void leaveWith(proceed)
      return true
    })
    return () => setNavigationGuard(null)
  }, [])

  const retryLeave = useCallback(async () => {
    const action = leaveActionRef.current
    if (!action) {
      setLeavePrompt(null)
      return
    }
    await requestLeave(action)
  }, [requestLeave])

  const discardAndLeave = useCallback(() => {
    const action = leaveActionRef.current
    leaveActionRef.current = null
    setLeavePrompt(null)
    setDirty(false)
    setConflicts([])
    setPendingLocal(null)
    setNotice('')
    setStatus('saved')
    action?.()
  }, [])

  const stayOnCanvas = useCallback(() => {
    leaveActionRef.current = null
    setLeavePrompt(null)
  }, [])

  async function renameCanvas(nextTitle: string) {
    setRenameBusy(true)
    setError('')
    try {
      let currentEtag = etagRef.current
      if (hasUnsavedWork) {
        const saved = await save()
        if (!saved) return
        currentEtag = saved.etag
      }
      const renamed = await client.renameCanvas(document.id, nextTitle, currentEtag)
      setTitle(renamed.title)
      adoptEtag(renamed.etag)
      adoptBaseCanvas(renamed.canvas)
      setRenameOpen(false)
      setNotice('Canvas renamed.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not rename the canvas.')
    } finally {
      setRenameBusy(false)
    }
  }

  async function download() {
    setError('')
    try {
      // The download is the stored copy: save unsaved edits first so the file matches the screen.
      if (hasUnsavedWork) {
        const saved = await save()
        if (!saved) return
      }
      await client.downloadCanvas(document.id, title)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not download the canvas.')
    }
  }

  async function back() {
    await requestLeave(onBack)
  }

  async function reloadLatest() {
    setError('')
    try {
      const latest = await client.getCanvas(document.id)
      const flow = toFlowCanvas(latest.canvas, ontology)
      setNodes(() => flow.nodes)
      setEdges(() => flow.edges)
      resetHistory({ ...flow, databaseTarget: canvasDatabaseTarget(latest.canvas) })
      adoptBaseCanvas(latest.canvas)
      adoptEtag(latest.etag)
      setReviewMode(canvasReviewMode(latest.canvas))
      setDistrictsEnabled(canvasDistrictsEnabled(latest.canvas))
      setDatabaseTarget(canvasDatabaseTarget(latest.canvas))
      setPlatform(canvasPlatform(latest.canvas))
      setSuppressions(() => readValidationSuppressions(latest.canvas))
      setConflicts([])
      setPendingLocal(null)
      setLeavePrompt(null)
      leaveActionRef.current = null
      setDirty(false)
      setStatus('saved')
      setNotice('Loaded the latest saved canvas.')
      onReloaded?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reload the canvas.')
      setStatus('error')
    }
  }

  async function keepMine() {
    await save(buildSaveCanvas(), etagRef.current)
  }

  return {
    title,
    renameOpen,
    setRenameOpen,
    renameBusy,
    baseCanvas,
    reviewMode: effectiveReviewMode,
    changeReviewMode,
    districtsEnabled,
    changeDistrictsEnabled,
    databaseTarget,
    changeDatabaseTarget,
    platform,
    changePlatform,
    dirty,
    saving,
    hasUnsavedWork,
    status,
    retryScheduled,
    error,
    setError,
    notice,
    setNotice,
    conflicts,
    leavePrompt,
    markDirty,
    save,
    leave: requestLeave,
    retryLeave,
    discardAndLeave,
    stayOnCanvas,
    renameCanvas,
    download,
    back,
    reloadLatest,
    keepMine,
  }
}
