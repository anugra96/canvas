import { describe, expect, it } from 'vitest'

import type { JsonCanvas } from './jsonCanvas'
import { mergeCanvas } from './merge'

const base: JsonCanvas = {
  nodes: [
    { id: 'a', type: 'text', x: 0, y: 0, width: 200, height: 100, text: 'A' },
    { id: 'b', type: 'text', x: 300, y: 0, width: 200, height: 100, text: 'B' },
  ],
  edges: [{ id: 'e', fromNode: 'a', toNode: 'b', label: 'links' }],
}

describe('mergeCanvas', () => {
  it('merges edits to different nodes', () => {
    const local: JsonCanvas = {
      ...base,
      nodes: [
        { ...(base.nodes?.[0] as object), text: 'A local' } as never,
        base.nodes?.[1] as never,
      ],
    }
    const remote: JsonCanvas = {
      ...base,
      nodes: [
        base.nodes?.[0] as never,
        { ...(base.nodes?.[1] as object), x: 500 } as never,
      ],
    }

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toHaveLength(0)
    expect(result.canvas.nodes?.[0]).toMatchObject({ id: 'a', text: 'A local' })
    expect(result.canvas.nodes?.[1]).toMatchObject({ id: 'b', x: 500 })
  })

  it('merges different fields on the same node', () => {
    const local: JsonCanvas = {
      ...base,
      nodes: [
        { ...(base.nodes?.[0] as object), x: 80 } as never,
        base.nodes?.[1] as never,
      ],
    }
    const remote: JsonCanvas = {
      ...base,
      nodes: [
        { ...(base.nodes?.[0] as object), text: 'remote text' } as never,
        base.nodes?.[1] as never,
      ],
    }

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toHaveLength(0)
    expect(result.canvas.nodes?.[0]).toMatchObject({
      id: 'a',
      x: 80,
      text: 'remote text',
    })
  })

  it('reports a conflict when both edit the same field', () => {
    const local: JsonCanvas = {
      ...base,
      nodes: [
        { ...(base.nodes?.[0] as object), text: 'local text' } as never,
        base.nodes?.[1] as never,
      ],
    }
    const remote: JsonCanvas = {
      ...base,
      nodes: [
        { ...(base.nodes?.[0] as object), text: 'remote text' } as never,
        base.nodes?.[1] as never,
      ],
    }

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toHaveLength(1)
    expect(result.conflicts[0]).toMatchObject({
      kind: 'node',
      id: 'a',
      reason: 'both-changed',
    })
    expect(result.canvas.nodes?.[0]).toMatchObject({ id: 'a', text: 'remote text' })
  })

  it('reports delete versus edit', () => {
    const local: JsonCanvas = {
      ...base,
      nodes: [base.nodes?.[0] as never],
      edges: [],
    }
    const remote: JsonCanvas = {
      ...base,
      nodes: [
        base.nodes?.[0] as never,
        { ...(base.nodes?.[1] as object), text: 'remote edit' } as never,
      ],
    }

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toHaveLength(1)
    expect(result.conflicts[0]).toMatchObject({
      kind: 'node',
      id: 'b',
      reason: 'delete-vs-edit',
    })
    expect(result.canvas.nodes?.some((node) => node.id === 'b')).toBe(true)
  })

  it('preserves unknown fields during a field merge', () => {
    const withStyles: JsonCanvas = {
      nodes: [
        {
          id: 'a',
          type: 'text',
          x: 0,
          y: 0,
          width: 200,
          height: 100,
          text: 'A',
          styleAttributes: { align: 'center' },
        },
      ],
      edges: [],
    }
    const local: JsonCanvas = {
      ...withStyles,
      nodes: [
        { ...(withStyles.nodes?.[0] as object), x: 40 } as never,
      ],
    }
    const remote: JsonCanvas = {
      ...withStyles,
      nodes: [
        { ...(withStyles.nodes?.[0] as object), text: 'Remote' } as never,
      ],
    }

    const result = mergeCanvas(withStyles, local, remote)

    expect(result.conflicts).toHaveLength(0)
    expect(result.canvas.nodes?.[0]).toMatchObject({
      id: 'a',
      x: 40,
      text: 'Remote',
      styleAttributes: { align: 'center' },
    })
  })

  it('removes edges whose nodes disappear', () => {
    const local: JsonCanvas = { ...base, nodes: [base.nodes?.[1] as never] }
    const remote: JsonCanvas = { ...base, nodes: [base.nodes?.[1] as never] }

    const result = mergeCanvas(base, local, remote)

    expect(result.canvas.edges).toEqual([])
  })
})

function suppression(
  fingerprint: string,
  reason = 'False positive',
  createdAt = '2026-11-30T00:00:00.000Z',
): { fingerprint: string; code: string; targetId: string; reason: string; createdAt: string } {
  return {
    fingerprint,
    code: 'untyped_text',
    targetId: 'node:a',
    reason,
    createdAt,
  }
}

function withApp(app: Record<string, unknown>): JsonCanvas {
  return { nodes: [], edges: [], app: app as unknown as JsonCanvas['app'] }
}

describe('mergeCanvas app settings', () => {
  it('keeps a local review mode when the remote save changed only districts', () => {
    const base = withApp({ profile: 'systems', profileVersion: 5 })
    const local = withApp({ profile: 'systems', profileVersion: 5, reviewMode: 'publish' })
    const remote = withApp({ profile: 'systems', profileVersion: 5, districts: false })

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toEqual([])
    expect(result.canvas.app?.reviewMode).toBe('publish')
    expect(result.canvas.app?.districts).toBe(false)
  })

  it('reports a setting conflict when both sides change the same app key differently', () => {
    const base = withApp({ profile: 'database', profileVersion: 2, target: 'postgres' })
    const local = withApp({ profile: 'database', profileVersion: 2, target: 'sqlite' })
    const remote = withApp({ profile: 'database', profileVersion: 2, target: 'dynamodb' })

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toEqual([
      expect.objectContaining({ kind: 'setting', id: 'target', reason: 'both-changed' }),
    ])
    expect(result.canvas.app?.target).toBe('dynamodb')
  })

  it('accepts the same app key change on both sides without a conflict', () => {
    const base = withApp({ profile: 'systems', profileVersion: 5 })
    const local = withApp({ profile: 'systems', profileVersion: 5, reviewMode: 'publish' })
    const remote = withApp({ profile: 'systems', profileVersion: 5, reviewMode: 'publish' })

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toEqual([])
    expect(result.canvas.app?.reviewMode).toBe('publish')
  })

  it('keeps ignored warnings added on both sides', () => {
    const base = withApp({ profile: 'systems', profileVersion: 5, validationSuppressions: [] })
    const local = withApp({
      profile: 'systems',
      profileVersion: 5,
      validationSuppressions: [suppression('local')],
    })
    const remote = withApp({
      profile: 'systems',
      profileVersion: 5,
      validationSuppressions: [suppression('remote')],
    })

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toEqual([])
    expect((result.canvas.app as unknown as { validationSuppressions: Array<{ fingerprint: string }> })
      .validationSuppressions.map((item) => item.fingerprint).sort()).toEqual(['local', 'remote'])
  })

  it('merges the same ignored warning added at different times without a conflict', () => {
    const base = withApp({ profile: 'systems', profileVersion: 5, validationSuppressions: [] })
    const local = withApp({
      profile: 'systems',
      profileVersion: 5,
      validationSuppressions: [suppression('same', 'False positive', '2026-11-30T00:00:01.000Z')],
    })
    const remote = withApp({
      profile: 'systems',
      profileVersion: 5,
      validationSuppressions: [suppression('same', 'False positive', '2026-11-30T00:00:02.000Z')],
    })

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toEqual([])
    const merged = (result.canvas.app as unknown as {
      validationSuppressions: Array<{ fingerprint: string; createdAt: string }>
    }).validationSuppressions
    expect(merged.map((item) => item.fingerprint)).toEqual(['same'])
    expect(merged[0]?.createdAt).toBe('2026-11-30T00:00:02.000Z')
  })

  it('lets a removal on one side win when the other side left that warning unchanged', () => {
    const kept = suppression('kept')
    const removed = suppression('removed')
    const base = withApp({
      profile: 'systems',
      profileVersion: 5,
      validationSuppressions: [kept, removed],
    })
    const local = withApp({ profile: 'systems', profileVersion: 5, validationSuppressions: [kept] })
    const remote = withApp({
      profile: 'systems',
      profileVersion: 5,
      validationSuppressions: [kept, removed],
    })

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toEqual([])
    expect((result.canvas.app as unknown as { validationSuppressions: Array<{ fingerprint: string }> })
      .validationSuppressions.map((item) => item.fingerprint)).toEqual(['kept'])
  })

  it('reports a conflict when both sides change the same ignored warning differently', () => {
    const base = withApp({
      profile: 'systems',
      profileVersion: 5,
      validationSuppressions: [suppression('warning', 'False positive')],
    })
    const local = withApp({
      profile: 'systems',
      profileVersion: 5,
      validationSuppressions: [suppression('warning', 'Deferred review')],
    })
    const remote = withApp({
      profile: 'systems',
      profileVersion: 5,
      validationSuppressions: [suppression('warning', 'Accepted legacy item')],
    })

    const result = mergeCanvas(base, local, remote)

    expect(result.conflicts).toEqual([
      expect.objectContaining({ kind: 'setting', id: 'validationSuppressions' }),
    ])
  })
})
