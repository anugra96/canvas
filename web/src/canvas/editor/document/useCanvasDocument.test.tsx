// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_ONTOLOGY,
  type CanvasDocument,
  type JsonCanvas,
} from '@canvas/contract'

import { CanvasConflictError } from '../../../api/errors'
import { toFlowCanvas, type CanvasFlowEdge, type CanvasFlowNode } from '../../model/adapter'
import { useCanvasDocument } from './useCanvasDocument'

function documentWith(canvas: JsonCanvas, etag = 'etag-base'): CanvasDocument {
  return {
    id: 'canvas-1',
    title: 'Test canvas',
    schemaVersion: 4,
    etag,
    updatedAt: '2026-11-30T00:00:00.000Z',
    updatedBy: 'Test',
    nodeCount: canvas.nodes?.length ?? 0,
    edgeCount: canvas.edges?.length ?? 0,
    canvas,
  }
}

function emptyProfiled(): JsonCanvas {
  return { nodes: [], edges: [], app: { profile: 'systems', profileVersion: 5 } }
}

function node(id: string, text: string): NonNullable<JsonCanvas['nodes']> {
  return [{ id, type: 'text', x: 0, y: 0, width: 120, height: 60, text }]
}

function nodesWith(...items: NonNullable<JsonCanvas['nodes']>[]): NonNullable<JsonCanvas['nodes']> {
  return items.flat()
}

interface HarnessInput {
  document: CanvasDocument
  nodes: CanvasFlowNode[]
  edges: CanvasFlowEdge[]
  client: {
    saveCanvas: (...args: unknown[]) => Promise<CanvasDocument>
  }
  onBack: () => void
}

function createHarness(input: {
  document: CanvasDocument
  nodes?: CanvasFlowNode[]
  edges?: CanvasFlowEdge[]
  saveCanvas: (...args: unknown[]) => Promise<CanvasDocument>
  client?: Record<string, unknown>
}) {
  const setNodes = vi.fn()
  const setEdges = vi.fn()
  const setSuppressions = vi.fn()
  const resetHistory = vi.fn()
  const onBack = vi.fn()
  const base: Omit<HarnessInput, 'nodes' | 'edges'> = {
    document: input.document,
    client: { saveCanvas: input.saveCanvas, ...input.client } as never,
    onBack,
  }
  const hookInput = (props: HarnessInput) => ({
    client: props.client as never,
    document: props.document,
    ontology: DEFAULT_ONTOLOGY,
    nodes: props.nodes,
    edges: props.edges,
    suppressions: [],
    reviewModesEnabled: true,
    setNodes,
    setEdges,
    setSuppressions,
    resetHistory,
    onBack: props.onBack,
  })
  const rendered = renderHook(
    (props: HarnessInput) => useCanvasDocument(hookInput(props)),
    { initialProps: { ...base, nodes: input.nodes ?? [], edges: input.edges ?? [] } },
  )
  return { ...rendered, base, hookInput, setNodes, setEdges, setSuppressions, resetHistory, onBack }
}

describe('useCanvasDocument save revisions', () => {
  it('saves an edit made during an in-flight save with one more request and the new etag', async () => {
    let finishFirst: (saved: CanvasDocument) => void = () => undefined
    const first = new Promise<CanvasDocument>((resolve) => {
      finishFirst = resolve
    })
    const saveCanvas = vi.fn()
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(async (_id, _etag, canvas) => documentWith(canvas as JsonCanvas, 'etag-second'))
    const initial = emptyProfiled()
    const harness = createHarness({
      document: documentWith(initial),
      saveCanvas,
    })

    let inFlight: Promise<CanvasDocument | null> | null = null
    act(() => {
      inFlight = harness.result.current.save()
    })
    expect(saveCanvas).toHaveBeenCalledTimes(1)

    const edited = toFlowCanvas({ ...initial, nodes: node('a', 'typed while saving') }, DEFAULT_ONTOLOGY)
    harness.rerender({ ...harness.base, nodes: edited.nodes, edges: edited.edges })
    act(() => harness.result.current.markDirty())

    await act(async () => {
      finishFirst(documentWith(initial, 'etag-first'))
      await inFlight
    })

    expect(saveCanvas).toHaveBeenCalledTimes(2)
    const secondCall = saveCanvas.mock.calls[1]!
    const secondEtag = secondCall[1]
    const secondCanvas = secondCall[2] as JsonCanvas
    expect(secondEtag).toBe('etag-first')
    expect(secondCanvas.nodes?.map((item) => item.type === 'text' ? item.text : '')).toEqual(['typed while saving'])
    expect(harness.result.current.dirty).toBe(false)
    expect(harness.result.current.status).toBe('saved')
  })

  it('reports saving while the follow-up save after a stale response is in flight', async () => {
    let finishFirst: (saved: CanvasDocument) => void = () => undefined
    let finishSecond: (saved: CanvasDocument) => void = () => undefined
    const first = new Promise<CanvasDocument>((resolve) => {
      finishFirst = resolve
    })
    const second = new Promise<CanvasDocument>((resolve) => {
      finishSecond = resolve
    })
    const saveCanvas = vi.fn()
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => second)
    const initial = emptyProfiled()
    const harness = createHarness({
      document: documentWith(initial),
      saveCanvas,
    })

    act(() => harness.result.current.markDirty())
    let inFlight: Promise<CanvasDocument | null> | null = null
    act(() => {
      inFlight = harness.result.current.save()
    })
    act(() => harness.result.current.markDirty())

    await act(async () => {
      finishFirst(documentWith(initial, 'etag-first'))
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(saveCanvas).toHaveBeenCalledTimes(2)
    expect(harness.result.current.saving).toBe(true)
    expect(harness.result.current.status).toBe('saving')

    await act(async () => {
      finishSecond(documentWith(initial, 'etag-second'))
      await inFlight
    })
    expect(harness.result.current.saving).toBe(false)
    expect(harness.result.current.status).toBe('saved')
  })

  it('keeps a canvas flag changed during the flight and sends it on the next save', async () => {
    let finishFirst: (saved: CanvasDocument) => void = () => undefined
    const first = new Promise<CanvasDocument>((resolve) => {
      finishFirst = resolve
    })
    const saveCanvas = vi.fn()
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(async (_id, _etag, canvas) => documentWith(canvas as JsonCanvas, 'etag-second'))
    const initial = emptyProfiled()
    const harness = createHarness({
      document: documentWith(initial),
      saveCanvas,
    })

    let inFlight: Promise<CanvasDocument | null> | null = null
    act(() => {
      inFlight = harness.result.current.save()
    })
    act(() => harness.result.current.changeReviewMode('publish'))

    await act(async () => {
      finishFirst(documentWith(initial, 'etag-first'))
      await inFlight
    })

    expect(saveCanvas).toHaveBeenCalledTimes(2)
    const secondCanvas = saveCanvas.mock.calls[1]![2] as JsonCanvas
    expect(secondCanvas.app?.reviewMode).toBe('publish')
    expect(harness.result.current.reviewMode).toBe('publish')
    expect(harness.result.current.dirty).toBe(false)
  })

  it('does not start a parallel request for a save requested during the flight', async () => {
    let finishFirst: (saved: CanvasDocument) => void = () => undefined
    const first = new Promise<CanvasDocument>((resolve) => {
      finishFirst = resolve
    })
    const saveCanvas = vi.fn()
      .mockImplementationOnce(() => first)
      .mockResolvedValue(documentWith(emptyProfiled(), 'etag-unexpected'))
    const harness = createHarness({
      document: documentWith(emptyProfiled()),
      saveCanvas,
    })

    let firstSave: Promise<CanvasDocument | null> | null = null
    let secondSave: Promise<CanvasDocument | null> | null = null
    act(() => {
      firstSave = harness.result.current.save()
      secondSave = harness.result.current.save()
    })
    expect(saveCanvas).toHaveBeenCalledTimes(1)

    await act(async () => {
      finishFirst(documentWith(emptyProfiled(), 'etag-first'))
      await Promise.all([firstSave, secondSave])
    })

    expect(saveCanvas).toHaveBeenCalledTimes(1)
    expect(harness.result.current.dirty).toBe(false)
    expect(harness.result.current.status).toBe('saved')
  })

  it('reports an offline retry only while a retry is scheduled for dirty work', async () => {
    const saveCanvas = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    const harness = createHarness({
      document: documentWith(emptyProfiled()),
      saveCanvas,
    })

    act(() => harness.result.current.markDirty())
    await act(async () => {
      await harness.result.current.save()
    })

    expect(harness.result.current.status).toBe('offline')
    expect(harness.result.current.dirty).toBe(true)
    expect(harness.result.current.retryScheduled).toBe(true)
  })

  it('merges the current local canvas when a save conflicts after an edit during the flight', async () => {
    let failFirst: (error: Error) => void = () => undefined
    const first = new Promise<CanvasDocument>((_resolve, reject) => {
      failFirst = reject
    })
    const saveCanvas = vi.fn(() => first)
    const initial = { ...emptyProfiled(), nodes: node('a', 'base') }
    const harness = createHarness({
      document: documentWith(initial),
      nodes: toFlowCanvas(initial, DEFAULT_ONTOLOGY).nodes,
      edges: toFlowCanvas(initial, DEFAULT_ONTOLOGY).edges,
      saveCanvas,
    })

    let inFlight: Promise<CanvasDocument | null> | null = null
    act(() => {
      inFlight = harness.result.current.save()
    })

    const edited = {
      ...initial,
      nodes: nodesWith(initial.nodes ?? [], node('b', 'typed while saving')),
    }
    const flow = toFlowCanvas(edited, DEFAULT_ONTOLOGY)
    harness.rerender({ ...harness.base, nodes: flow.nodes, edges: flow.edges })
    act(() => harness.result.current.markDirty())

    const remote = documentWith({ ...initial, nodes: nodesWith(initial.nodes ?? [], node('c', 'remote')) }, 'etag-remote')
    await act(async () => {
      failFirst(new CanvasConflictError(remote))
      await inFlight
    })

    const merged = harness.setNodes.mock.calls[0]![0](flow.nodes) as CanvasFlowNode[]
    expect(merged.map((item) => item.id).sort()).toEqual(['a', 'b', 'c'])
    expect(harness.result.current.baseCanvas.nodes?.map((item) => item.id).sort()).toEqual(['a', 'c'])
  })
})

describe('useCanvasDocument app settings conflicts', () => {
  it('keeps settings changed on different sides after a conflict', async () => {
    const baseCanvas = emptyProfiled()
    const remote = documentWith({
      ...emptyProfiled(),
      app: { profile: 'systems', profileVersion: 5, districts: false },
    }, 'etag-remote')
    const saveCanvas = vi.fn(async () => {
      throw new CanvasConflictError(remote)
    })
    const harness = createHarness({
      document: documentWith(baseCanvas),
      saveCanvas,
    })

    act(() => harness.result.current.changeReviewMode('publish'))
    await act(async () => {
      await harness.result.current.save()
    })

    expect(harness.result.current.conflicts).toEqual([])
    expect(harness.result.current.reviewMode).toBe('publish')
    expect(harness.result.current.districtsEnabled).toBe(false)
  })

  it('reports a conflict when both sides changed the database target differently', async () => {
    const baseCanvas: JsonCanvas = {
      nodes: [],
      edges: [],
      app: { profile: 'database', profileVersion: 2, target: 'postgres' },
    }
    const remote = documentWith({
      ...baseCanvas,
      app: { profile: 'database', profileVersion: 2, target: 'dynamodb' },
    }, 'etag-remote')
    const saveCanvas = vi.fn(async () => {
      throw new CanvasConflictError(remote)
    })
    const harness = createHarness({
      document: documentWith(baseCanvas),
      saveCanvas,
    })

    act(() => harness.result.current.changeDatabaseTarget('sqlite'))
    await act(async () => {
      await harness.result.current.save()
    })

    expect(harness.result.current.conflicts).toEqual([
      expect.objectContaining({ kind: 'setting', id: 'target' }),
    ])
    expect(harness.result.current.databaseTarget).toBe('dynamodb')
  })

  it('saves and clears the chosen platform on the canvas root', async () => {
    const saveCanvas = vi.fn(async (_id, _etag, canvas) => (
      documentWith(canvas as JsonCanvas, 'etag-next')
    ))
    const harness = createHarness({
      document: documentWith(emptyProfiled()),
      saveCanvas,
    })

    act(() => harness.result.current.changePlatform('aws'))
    await act(async () => {
      await harness.result.current.save()
    })

    expect((saveCanvas.mock.calls[0]![2] as JsonCanvas).app?.platform).toBe('aws')
    expect(harness.result.current.platform).toBe('aws')

    act(() => harness.result.current.changePlatform(undefined))
    await act(async () => {
      await harness.result.current.save()
    })

    expect((saveCanvas.mock.calls[1]![2] as JsonCanvas).app?.platform).toBeUndefined()
    expect(harness.result.current.platform).toBeUndefined()
  })
})

describe('useCanvasDocument conflict actions', () => {
  it('points rename, download, and Save now at the conflict resolution', async () => {
    const baseCanvas = { ...emptyProfiled(), nodes: node('a', 'base') }
    const localCanvas = { ...emptyProfiled(), nodes: node('a', 'local') }
    const remoteCanvas = { ...emptyProfiled(), nodes: node('a', 'remote') }
    const remote = documentWith(remoteCanvas, 'etag-remote')
    const saveCanvas = vi.fn(async () => {
      throw new CanvasConflictError(remote)
    })
    const renameCanvas = vi.fn()
    const downloadCanvas = vi.fn()
    const localFlow = toFlowCanvas(localCanvas, DEFAULT_ONTOLOGY)
    const harness = createHarness({
      document: documentWith(baseCanvas),
      nodes: localFlow.nodes,
      edges: localFlow.edges,
      saveCanvas,
      client: { renameCanvas, downloadCanvas },
    })

    await act(async () => {
      await harness.result.current.save()
    })
    expect(harness.result.current.conflicts).toHaveLength(1)

    const actions = [
      {
        name: 'rename',
        run: () => harness.result.current.renameCanvas('New title'),
        client: renameCanvas,
      },
      {
        name: 'download',
        run: () => harness.result.current.download(),
        client: downloadCanvas,
      },
      {
        name: 'save now',
        run: () => harness.result.current.save(),
        client: saveCanvas,
      },
    ]
    for (const action of actions) {
      act(() => harness.result.current.setNotice(''))
      await act(async () => {
        await action.run()
      })
      expect(action.client).toHaveBeenCalledTimes(action.name === 'save now' ? 1 : 0)
      expect(harness.result.current.notice).toBe('Choose Keep mine or Load latest first.')
      expect(harness.result.current.error).toBe('')
    }
  })
})

describe('useCanvasDocument Keep mine recovery', () => {
  it('keeps the conflict guard after a failed Keep mine and commits the local version on retry', async () => {
    const baseCanvas = { ...emptyProfiled(), nodes: node('a', 'base') }
    const local = { ...emptyProfiled(), nodes: node('a', 'local') }
    const remote = documentWith({ ...emptyProfiled(), nodes: node('a', 'remote') }, 'etag-remote')
    const localFlow = toFlowCanvas(local, DEFAULT_ONTOLOGY)
    let calls = 0
    const saveCanvas = vi.fn(async (_id, _etag, canvas) => {
      calls += 1
      if (calls === 1) throw new CanvasConflictError(remote)
      if (calls === 2) throw new TypeError('fetch failed')
      return documentWith(canvas as JsonCanvas, 'etag-kept')
    })
    const harness = createHarness({
      document: documentWith(baseCanvas),
      nodes: localFlow.nodes,
      edges: localFlow.edges,
      saveCanvas,
    })

    await act(async () => {
      await harness.result.current.save()
    })
    expect(harness.result.current.conflicts).toHaveLength(1)
    expect(harness.result.current.dirty).toBe(false)

    await act(async () => {
      await harness.result.current.keepMine()
    })

    expect(saveCanvas).toHaveBeenCalledTimes(2)
    expect(harness.result.current.conflicts).toHaveLength(1)
    expect(harness.result.current.status).toBe('offline')
    expect(harness.result.current.retryScheduled).toBe(false)

    await act(async () => {
      await harness.result.current.keepMine()
    })

    expect(saveCanvas).toHaveBeenCalledTimes(3)
    const retriedCall = saveCanvas.mock.calls[2]!
    const retriedCanvas = retriedCall[2] as JsonCanvas
    const retriedNode = retriedCanvas.nodes?.[0]
    expect(retriedNode?.type === 'text' ? retriedNode.text : '').toBe('local')
    expect(retriedCall[1]).toBe('etag-remote')
    expect(harness.result.current.conflicts).toEqual([])
    expect(harness.result.current.status).toBe('saved')
    expect(harness.result.current.retryScheduled).toBe(false)
    expect(harness.result.current.dirty).toBe(false)
  })

  it('keeps an edit made after the conflict and takes the conflicted node from the local version', async () => {
    const baseCanvas = { ...emptyProfiled(), nodes: node('a', 'base') }
    const localCanvas = { ...emptyProfiled(), nodes: node('a', 'local') }
    const remoteCanvas = { ...emptyProfiled(), nodes: node('a', 'remote') }
    const remote = documentWith(remoteCanvas, 'etag-remote')
    const saved: JsonCanvas[] = []
    let calls = 0
    const saveCanvas = vi.fn(async (_id, _etag, canvas) => {
      calls += 1
      if (calls === 1) throw new CanvasConflictError(remote)
      saved.push(canvas as JsonCanvas)
      return documentWith(canvas as JsonCanvas, 'etag-kept')
    })
    const localFlow = toFlowCanvas(localCanvas, DEFAULT_ONTOLOGY)
    const harness = createHarness({
      document: documentWith(baseCanvas),
      nodes: localFlow.nodes,
      edges: localFlow.edges,
      saveCanvas,
    })

    await act(async () => {
      await harness.result.current.save()
    })
    expect(harness.result.current.conflicts).toHaveLength(1)

    const edited = {
      ...emptyProfiled(),
      nodes: nodesWith(node('a', 'remote'), node('b', 'edited after conflict')),
    }
    const editedFlow = toFlowCanvas(edited, DEFAULT_ONTOLOGY)
    harness.rerender({ ...harness.base, nodes: editedFlow.nodes, edges: editedFlow.edges })
    act(() => harness.result.current.markDirty())

    await act(async () => {
      await harness.result.current.keepMine()
    })

    const savedText = saved[0]?.nodes?.map((item) => (
      item.type === 'text' ? [item.id, item.text] : [item.id, '']
    ))
    expect(savedText).toEqual([['a', 'local'], ['b', 'edited after conflict']])
    expect(harness.result.current.dirty).toBe(false)
    expect(harness.result.current.conflicts).toEqual([])
  })

  it('removes a conflicted node that the local version deleted', async () => {
    const baseCanvas = {
      ...emptyProfiled(),
      nodes: nodesWith(node('a', 'base'), node('b', 'kept')),
    }
    const localCanvas = { ...emptyProfiled(), nodes: node('b', 'kept') }
    const remoteCanvas = {
      ...emptyProfiled(),
      nodes: nodesWith(node('a', 'remote'), node('b', 'kept')),
    }
    const remote = documentWith(remoteCanvas, 'etag-remote')
    const saved: JsonCanvas[] = []
    let calls = 0
    const saveCanvas = vi.fn(async (_id, _etag, canvas) => {
      calls += 1
      if (calls === 1) throw new CanvasConflictError(remote)
      saved.push(canvas as JsonCanvas)
      return documentWith(canvas as JsonCanvas, 'etag-kept')
    })
    const localFlow = toFlowCanvas(localCanvas, DEFAULT_ONTOLOGY)
    const mergedFlow = toFlowCanvas({
      ...remoteCanvas,
      nodes: nodesWith(node('a', 'remote'), node('b', 'kept'), node('c', 'edited after conflict')),
    }, DEFAULT_ONTOLOGY)
    const harness = createHarness({
      document: documentWith(baseCanvas),
      nodes: localFlow.nodes,
      edges: localFlow.edges,
      saveCanvas,
    })

    await act(async () => {
      await harness.result.current.save()
    })
    expect(harness.result.current.conflicts).toEqual([
      expect.objectContaining({ kind: 'node', id: 'a' }),
    ])

    harness.rerender({ ...harness.base, nodes: mergedFlow.nodes, edges: mergedFlow.edges })

    await act(async () => {
      await harness.result.current.keepMine()
    })

    expect(saved[0]?.nodes?.map((item) => item.id)).toEqual(['b', 'c'])
    expect(harness.result.current.conflicts).toEqual([])
  })

  it('takes a conflicted setting from the local version', async () => {
    const baseCanvas: JsonCanvas = {
      nodes: [],
      edges: [],
      app: { profile: 'database', profileVersion: 2, target: 'postgres' },
    }
    const remoteCanvas: JsonCanvas = {
      nodes: [],
      edges: [],
      app: { profile: 'database', profileVersion: 2, target: 'dynamodb' },
    }
    const remote = documentWith(remoteCanvas, 'etag-remote')
    const saved: JsonCanvas[] = []
    let calls = 0
    const saveCanvas = vi.fn(async (_id, _etag, canvas) => {
      calls += 1
      if (calls === 1) throw new CanvasConflictError(remote)
      saved.push(canvas as JsonCanvas)
      return documentWith(canvas as JsonCanvas, 'etag-kept')
    })
    const harness = createHarness({
      document: documentWith(baseCanvas),
      saveCanvas,
    })

    act(() => harness.result.current.changeDatabaseTarget('sqlite'))
    await act(async () => {
      await harness.result.current.save()
    })
    expect(harness.result.current.conflicts).toEqual([
      expect.objectContaining({ kind: 'setting', id: 'target' }),
    ])

    const editedFlow = toFlowCanvas({
      ...emptyProfiled(),
      nodes: node('c', 'edited after conflict'),
    }, DEFAULT_ONTOLOGY)
    harness.rerender({ ...harness.base, nodes: editedFlow.nodes, edges: editedFlow.edges })
    act(() => harness.result.current.markDirty())

    await act(async () => {
      await harness.result.current.keepMine()
    })

    expect(saved[0]?.nodes?.map((item) => item.id)).toEqual(['c'])
    expect(saved[0]?.app?.target).toBe('sqlite')
    expect(harness.result.current.databaseTarget).toBe('sqlite')
    expect(harness.result.current.conflicts).toEqual([])
  })
})

describe('useCanvasDocument leaving guard', () => {
  it('keeps the user on the canvas and reports why when Back cannot save', async () => {
    const saveCanvas = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    const harness = createHarness({
      document: documentWith(emptyProfiled()),
      saveCanvas,
    })

    act(() => harness.result.current.markDirty())
    await act(async () => {
      await harness.result.current.back()
    })

    expect(harness.onBack).not.toHaveBeenCalled()
    expect(harness.result.current.hasUnsavedWork).toBe(true)
    expect(harness.result.current.status).toBe('offline')
    expect(harness.result.current.leavePrompt).toContain('Offline')
  })

  it('blocks Back during a conflict and asks for a resolution', async () => {
    const baseCanvas = { ...emptyProfiled(), nodes: node('a', 'base') }
    const local = { ...emptyProfiled(), nodes: node('a', 'local') }
    const remote = documentWith({ ...emptyProfiled(), nodes: node('a', 'remote') }, 'etag-remote')
    const saveCanvas = vi.fn(async () => {
      throw new CanvasConflictError(remote)
    })
    const localFlow = toFlowCanvas(local, DEFAULT_ONTOLOGY)
    const harness = createHarness({
      document: documentWith(baseCanvas),
      nodes: localFlow.nodes,
      edges: localFlow.edges,
      saveCanvas,
    })

    await act(async () => {
      await harness.result.current.save()
    })
    expect(harness.result.current.conflicts).toHaveLength(1)
    expect(harness.result.current.dirty).toBe(false)
    expect(harness.result.current.hasUnsavedWork).toBe(true)

    await act(async () => {
      await harness.result.current.back()
    })

    expect(harness.onBack).not.toHaveBeenCalled()
    expect(saveCanvas).toHaveBeenCalledTimes(1)
    expect(harness.result.current.notice).toBe('Choose Keep mine or Load latest before leaving.')
  })

  it('leaves after a successful Try again from the unsaved-changes prompt', async () => {
    let calls = 0
    const saveCanvas = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new TypeError('fetch failed')
      return documentWith(emptyProfiled(), 'etag-saved')
    })
    const harness = createHarness({
      document: documentWith(emptyProfiled()),
      saveCanvas,
    })

    act(() => harness.result.current.markDirty())
    await act(async () => {
      await harness.result.current.back()
    })
    expect(harness.onBack).not.toHaveBeenCalled()
    expect(harness.result.current.leavePrompt).toContain('Offline')

    await act(async () => {
      await harness.result.current.retryLeave()
    })

    expect(harness.onBack).toHaveBeenCalledTimes(1)
    expect(harness.result.current.leavePrompt).toBeNull()
  })

  it('saves a conflict-free merge before leaving instead of asking for a resolution', async () => {
    const baseCanvas = { ...emptyProfiled(), nodes: node('a', 'base') }
    const localCanvas = { ...emptyProfiled(), nodes: node('a', 'local') }
    const remoteCanvas = {
      ...emptyProfiled(),
      nodes: nodesWith(node('a', 'base'), node('b', 'remote')),
    }
    let calls = 0
    const saveCanvas = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new CanvasConflictError(documentWith(remoteCanvas, 'etag-remote'))
      throw new TypeError('fetch failed')
    })
    const localFlow = toFlowCanvas(localCanvas, DEFAULT_ONTOLOGY)
    const harness = createHarness({
      document: documentWith(baseCanvas),
      nodes: localFlow.nodes,
      edges: localFlow.edges,
      saveCanvas,
    })

    await act(async () => {
      await harness.result.current.save()
    })
    expect(harness.result.current.conflicts).toEqual([])
    expect(harness.result.current.dirty).toBe(true)

    await act(async () => {
      await harness.result.current.back()
    })

    expect(saveCanvas).toHaveBeenCalledTimes(2)
    expect(harness.onBack).not.toHaveBeenCalled()
    expect(harness.result.current.leavePrompt).toContain('Offline')
    expect(harness.result.current.notice).not.toBe('Choose Keep mine or Load latest before leaving.')
  })

  it('keeps a pending leave when Save now succeeds and keeps the dialog when it fails', async () => {
    let calls = 0
    const saveCanvas = vi.fn(async () => {
      calls += 1
      if (calls <= 2) throw new TypeError('fetch failed')
      return documentWith(emptyProfiled(), 'etag-saved')
    })
    const harness = createHarness({
      document: documentWith(emptyProfiled()),
      saveCanvas,
    })

    act(() => harness.result.current.markDirty())
    await act(async () => {
      await harness.result.current.back()
    })
    expect(harness.result.current.leavePrompt).toContain('Offline')

    await act(async () => {
      await harness.result.current.save()
    })
    expect(harness.result.current.leavePrompt).toContain('Offline')
    expect(harness.onBack).not.toHaveBeenCalled()

    await act(async () => {
      await harness.result.current.save()
    })
    expect(harness.onBack).toHaveBeenCalledTimes(1)
    expect(harness.result.current.leavePrompt).toBeNull()
    expect(harness.result.current.status).toBe('saved')
  })

  it('leaves only when the user explicitly discards unsaved work', async () => {
    const saveCanvas = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    const harness = createHarness({
      document: documentWith(emptyProfiled()),
      saveCanvas,
    })

    act(() => harness.result.current.markDirty())
    await act(async () => {
      await harness.result.current.back()
    })
    expect(harness.onBack).not.toHaveBeenCalled()

    act(() => harness.result.current.discardAndLeave())

    expect(harness.onBack).toHaveBeenCalledTimes(1)
    expect(harness.result.current.leavePrompt).toBeNull()
  })
})
