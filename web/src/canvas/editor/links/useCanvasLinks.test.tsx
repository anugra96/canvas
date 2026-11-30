// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useCanvasLinks } from './useCanvasLinks'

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
})
