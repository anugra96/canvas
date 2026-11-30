// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import {
  DATABASE_PROFILE,
  DEFAULT_ONTOLOGY,
  stringifyTableDefinition,
  type DatabaseTarget,
  type JsonCanvas,
} from '@canvas/contract'

import { toFlowCanvas } from '../model/adapter'
import { blockedExportIssues } from './reviewExport'
import { useProfileValidation } from './useProfileValidation'

function databaseCanvas(): JsonCanvas {
  return {
    nodes: [{
      id: 'table-orders',
      type: 'text',
      x: 0,
      y: 0,
      width: 320,
      height: 240,
      text: '',
      app: {
        entityType: 'table',
        fields: {
          name: 'orders',
          schema: 'public',
          definition: stringifyTableDefinition({
            columns: [{ name: 'payload', type: 'tsvector', nullable: true }],
            primaryKey: { name: 'orders_pkey', columns: ['payload'] },
            uniques: [],
            checks: [],
            foreignKeys: [],
            indexes: [],
          }),
        },
      },
    }],
    edges: [],
    app: { profile: 'database', profileVersion: 2 },
  }
}

describe('useProfileValidation database target', () => {
  it('reviews and gates the live target before it is saved', () => {
    const canvas = databaseCanvas()
    const flow = toFlowCanvas(canvas, DEFAULT_ONTOLOGY)
    const { result, rerender } = renderHook(
      ({ databaseTarget }: { databaseTarget: DatabaseTarget | undefined }) => useProfileValidation({
        nodes: flow.nodes,
        edges: flow.edges,
        baseCanvas: canvas,
        profile: DATABASE_PROFILE,
        ontology: DEFAULT_ONTOLOGY,
        isSystems: true,
        isApi: false,
        databaseTarget,
      }),
      { initialProps: { databaseTarget: undefined as DatabaseTarget | undefined } },
    )

    expect(result.current.issues.map((issue) => issue.code)).not.toContain('sqlite_type_any')
    expect(blockedExportIssues('publish', result.current.issues, [])).toHaveLength(0)

    rerender({ databaseTarget: 'sqlite' })

    expect(result.current.issues.map((issue) => issue.code)).toContain('sqlite_type_any')
    expect(blockedExportIssues('publish', result.current.issues, []).map((issue) => issue.code))
      .toContain('sqlite_type_any')

    rerender({ databaseTarget: undefined })

    expect(result.current.issues.map((issue) => issue.code)).not.toContain('sqlite_type_any')
  })
})
