// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { CanvasDocument, JsonCanvas } from '@canvas/contract'

import type { CanvasClient } from './api/client'
import App from './App'
import type { ValidationSuppression } from './canvas/editor/validationSuppressions'
import { AuthGate } from './auth/AuthGate'

const fake = vi.hoisted(() => {
  const store = {
    saveCalls: 0,
    failSave: false,
    document: {
      id: 'canvas-1',
      title: 'Probe canvas',
      schemaVersion: 4,
      etag: 'etag-base',
      updatedAt: '2026-11-30T00:00:00.000Z',
      updatedBy: 'Probe',
      nodeCount: 0,
      edgeCount: 0,
      canvas: { nodes: [], edges: [] },
    },
  }
  const summary = {
    id: 'canvas-1',
    title: 'Probe canvas',
    etag: 'etag-base',
    updatedAt: '2026-11-30T00:00:00.000Z',
    updatedBy: 'Probe',
    nodeCount: 0,
    edgeCount: 0,
    profile: 'raw',
  }
  return {
    store,
    client: {
      listCanvases: async () => [summary],
      getCanvas: async () => structuredClone(store.document),
      saveCanvas: async (_id: string, _etag: string, canvas: unknown) => {
        if (store.failSave) throw new TypeError('fetch failed')
        store.saveCalls += 1
        store.document = {
          ...store.document,
          etag: `etag-${store.saveCalls}`,
          canvas: structuredClone(canvas),
        } as typeof store.document
        return structuredClone(store.document)
      },
      createCanvas: async () => structuredClone(store.document),
      importCanvas: async () => structuredClone(store.document),
      renameCanvas: async () => structuredClone(store.document),
      deleteCanvas: async () => undefined,
      downloadCanvas: async () => undefined,
    },
  }
})

vi.mock('./api/client', () => ({
  createCanvasClient: () => fake.client,
}))

vi.mock('./pages/CanvasEditorPage', async () => {
  const React = await import('react')
  const { DEFAULT_ONTOLOGY } = await import('@canvas/contract')
  const { toFlowCanvas } = await import('./canvas/model/adapter')
  const { useCanvasDocument } = await import('./canvas/editor/document/useCanvasDocument')
  const { UnsavedChangesDialog } = await import('./canvas/editor/UnsavedChangesDialog')

  function makeEdit(): JsonCanvas {
    return {
      nodes: [{ id: 'edited', type: 'text', x: 10, y: 10, width: 120, height: 60, text: 'edited' }],
      edges: [],
    }
  }

  function FakeDocument({
    client,
    document,
    onBack,
  }: {
    client: CanvasClient
    document: CanvasDocument
    onBack: () => void
  }) {
    const [nodes, setNodes] = React.useState(() => toFlowCanvas(document.canvas, DEFAULT_ONTOLOGY).nodes)
    const [edges, setEdges] = React.useState(() => toFlowCanvas(document.canvas, DEFAULT_ONTOLOGY).edges)
    const [suppressions, setSuppressions] = React.useState<ValidationSuppression[]>([])
    const state = useCanvasDocument({
      client,
      document,
      ontology: DEFAULT_ONTOLOGY,
      nodes,
      edges,
      suppressions,
      reviewModesEnabled: true,
      setNodes,
      setEdges,
      setSuppressions,
      resetHistory: () => undefined,
      onBack,
    })
    return (
      <div>
        <span data-testid="fake-unsaved">{String(state.hasUnsavedWork)}</span>
        <button
          type="button"
          onClick={() => {
            setNodes(toFlowCanvas(makeEdit(), DEFAULT_ONTOLOGY).nodes)
            state.markDirty()
          }}
        >
          edit
        </button>
        {state.leavePrompt && (
          <UnsavedChangesDialog
            reason={state.leavePrompt}
            onTryAgain={() => void state.retryLeave()}
            onDiscard={state.discardAndLeave}
            onStay={state.stayOnCanvas}
          />
        )}
      </div>
    )
  }

  function CanvasEditorPage({
    client,
    canvasId,
    onBack,
  }: {
    client: CanvasClient
    canvasId: string
    onBack: () => void
  }) {
    const [document, setDocument] = React.useState<CanvasDocument | null>(null)
    React.useEffect(() => {
      let active = true
      client.getCanvas(canvasId).then((next) => {
        if (active) setDocument(next)
      }).catch(() => undefined)
      return () => {
        active = false
      }
    }, [canvasId, client])
    if (!document) return <div>Fake editor loading</div>
    return <FakeDocument client={client} document={document} onBack={onBack} />
  }

  return { CanvasEditorPage }
})

async function openDirtyCanvas() {
  const user = userEvent.setup()
  render(
    <AuthGate>
      <App />
    </AuthGate>,
  )
  await user.click(await screen.findByRole('button', { name: 'Open Probe canvas' }))
  expect((await screen.findByTestId('fake-unsaved')).textContent).toBe('false')
  await user.click(screen.getByRole('button', { name: 'edit' }))
  expect(screen.getByTestId('fake-unsaved').textContent).toBe('true')
  return user
}

describe('App brand button', () => {
  it('saves the open canvas before leaving from the brand', async () => {
    const user = await openDirtyCanvas()

    await user.click(screen.getByRole('button', { name: /workspace/i }))

    expect(await screen.findByRole('heading', { name: 'Canvases' })).toBeInTheDocument()
    expect(fake.store.saveCalls).toBe(1)
    expect(fake.store.document.canvas.nodes?.[0]).toMatchObject({ id: 'edited' })
  })

  it('stays on the canvas with the Unsaved changes dialog when the brand save fails', async () => {
    const user = await openDirtyCanvas()
    fake.store.failSave = true

    await user.click(screen.getByRole('button', { name: /workspace/i }))

    expect(await screen.findByRole('dialog', { name: 'Unsaved changes' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Canvases' })).not.toBeInTheDocument()
    expect(screen.getByTestId('fake-unsaved').textContent).toBe('true')
  })
})
