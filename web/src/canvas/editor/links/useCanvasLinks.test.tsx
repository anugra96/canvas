// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_ONTOLOGY,
  type CanvasDocument,
  type CanvasLink,
  type JsonCanvas,
} from '@canvas/contract'

import { toFlowCanvas } from '../../model/adapter'
import { useCanvasDocument } from '../document/useCanvasDocument'
import { useCanvasLinks } from './useCanvasLinks'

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

describe('useCanvasLinks navigation guard', () => {
  it('routes trail and linked canvas navigation through the unsaved-work guard', async () => {
    const leave = vi.fn(async () => undefined)
    const save = vi.fn(async () => null)
    const onOpenLinkedCanvas = vi.fn()
    const onOpenTrail = vi.fn()
    const input = {
      client: {} as never,
      documentId: 'canvas-1',
      profileId: 'systems',
      trail: [],
      hasUnsavedWork: true,
      save,
      leave,
      onOpenLinkedCanvas,
      onOpenTrail,
      nodes: [],
      setNodes: vi.fn(),
      markDirty: vi.fn(),
      setNotice: vi.fn(),
      setError: vi.fn(),
    }
    const { result } = renderHook(() => useCanvasLinks(input))

    await act(async () => {
      await result.current.openTrail(0)
      await result.current.openLinkedCanvas({ id: 'link-1', canvasId: 'canvas-2', label: 'Linked' })
    })

    expect(leave).toHaveBeenCalledTimes(2)
    expect(save).not.toHaveBeenCalled()
    expect(onOpenTrail).not.toHaveBeenCalled()
    expect(onOpenLinkedCanvas).not.toHaveBeenCalled()
  })

  it('saves once when opening an existing linked profile canvas', async () => {
    const link: CanvasLink = { id: 'link-1', canvasId: 'canvas-2', label: 'API canvas' }
    const canvas = {
      nodes: [{
        id: 'card',
        type: 'text',
        x: 0,
        y: 0,
        width: 120,
        height: 60,
        text: 'Card',
        app: { canvasLinks: [link] },
      }],
      edges: [],
      app: { profile: 'systems', profileVersion: 5 },
    } as unknown as JsonCanvas
    const flow = toFlowCanvas(canvas, DEFAULT_ONTOLOGY)
    let saves = 0
    const saveCanvas = vi.fn(async (_id: string, _etag: string, next: JsonCanvas) => (
      documentWith(next, `etag-${saves += 1}`)
    ))
    const listCanvases = vi.fn(async () => [{
      id: 'canvas-2',
      title: 'API canvas',
      etag: 'etag-api',
      updatedAt: '2026-11-30T00:00:00.000Z',
      updatedBy: 'Test',
      nodeCount: 0,
      edgeCount: 0,
      profile: 'api',
    }])
    const createCanvas = vi.fn()
    const client = { saveCanvas, listCanvases, createCanvas }
    const onOpenLinkedCanvas = vi.fn()
    const onOpenTrail = vi.fn()

    const { result } = renderHook(() => {
      const document = useCanvasDocument({
        client: client as never,
        document: documentWith(canvas),
        ontology: DEFAULT_ONTOLOGY,
        nodes: flow.nodes,
        edges: flow.edges,
        suppressions: [],
        reviewModesEnabled: true,
        setNodes: vi.fn(),
        setEdges: vi.fn(),
        setSuppressions: vi.fn(),
        resetHistory: vi.fn(),
        onBack: vi.fn(),
      })
      const links = useCanvasLinks({
        client: client as never,
        documentId: 'canvas-1',
        profileId: 'systems',
        trail: [],
        hasUnsavedWork: document.hasUnsavedWork,
        save: document.save,
        leave: document.leave,
        onOpenLinkedCanvas,
        onOpenTrail,
        nodes: flow.nodes,
        setNodes: vi.fn(),
        markDirty: document.markDirty,
        setNotice: document.setNotice,
        setError: document.setError,
      })
      return { document, links }
    })

    act(() => result.current.document.markDirty())
    await act(async () => {
      await result.current.links.createOrOpenProfileCanvas('card', 'Card', 'api')
    })

    expect(onOpenLinkedCanvas).toHaveBeenCalledWith('canvas-2', 'API canvas')
    expect(saveCanvas).toHaveBeenCalledTimes(1)
    expect(listCanvases).toHaveBeenCalledTimes(1)
    expect(createCanvas).not.toHaveBeenCalled()
  })
})
