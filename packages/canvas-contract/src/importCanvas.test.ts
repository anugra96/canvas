import { describe, expect, it } from 'vitest'

import { stringifyTableDefinition } from './database/model'
import type { JsonCanvas } from './jsonCanvas'
import { normalizeImportedCanvas } from './importCanvas'

describe('normalizeImportedCanvas', () => {
  it('converts file nodes to bold text cards and preserves the path metadata', () => {
    const normalized = normalizeImportedCanvas({
      nodes: [
        {
          id: 'file-card',
          type: 'file',
          x: 0,
          y: 0,
          width: 320,
          height: 200,
          file: 'Notes/Example.md',
          subpath: '#Heading',
          ratio: 1.25,
          color: '4',
        },
      ],
      edges: [],
    }) as {
      nodes: Array<Record<string, unknown>>
    }

    expect(normalized.nodes[0]).toMatchObject({
      id: 'file-card',
      type: 'text',
      text: '**Notes/Example.md**\n\n#Heading',
      color: '4',
      app: { importedFile: { file: 'Notes/Example.md', subpath: '#Heading' } },
    })
    expect(normalized.nodes[0]).not.toHaveProperty('file')
    expect(normalized.nodes[0]).not.toHaveProperty('subpath')
    expect(normalized.nodes[0]).not.toHaveProperty('ratio')
  })

  it('leaves non-file nodes and invalid values unchanged', () => {
    const input = {
      nodes: [{ id: 'text', type: 'text', x: 0, y: 0, width: 100, height: 100, text: 'Hello' }],
      edges: [],
    }
    expect(normalizeImportedCanvas(input)).toEqual(input)
    expect(normalizeImportedCanvas('not a canvas')).toBe('not a canvas')
  })

  it('runs imported Systems canvases through the ontology migration', () => {
    const normalized = normalizeImportedCanvas({
      app: { profile: 'systems', profileVersion: 3, scope: 'container' },
      nodes: [{
        id: 'service',
        type: 'text',
        x: 0,
        y: 0,
        width: 320,
        height: 200,
        text: '',
        app: { entityType: 'service', fields: { name: 'Legacy service' } },
      }],
      edges: [{
        id: 'edge',
        fromNode: 'service',
        toNode: 'service',
        app: { relationType: 'depends_on' },
      }],
    }) as { app: Record<string, unknown>; nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>> }

    expect(normalized.app).toMatchObject({ profileVersion: 5 })
    expect(normalized.nodes[0]?.app).toMatchObject({
      entityType: 'system',
      fields: { name: 'Legacy service', kind: 'service' },
    })
    expect(normalized.edges[0]?.app).toMatchObject({ relationType: 'uses' })
  })
})


function databaseImport(profileVersion: number, options: { target?: 'sqlite' } = {}): JsonCanvas {
  return {
    nodes: [{
      id: 'orders',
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
            columns: [{ name: 'created_at', type: 'timestamp', nullable: false }],
            primaryKey: { name: 'orders_pkey', columns: ['created_at'] },
            uniques: [],
            checks: [],
            foreignKeys: [],
            indexes: [],
          }),
        },
      },
    }],
    edges: [],
    app: {
      profile: 'database',
      profileVersion,
      ...(options.target ? { target: options.target } : {}),
    },
  }
}

describe('normalizeImportedCanvas canvas migrations', () => {
  it('migrates an old Database canvas from profile version 1 to the Postgres target', () => {
    const imported = normalizeImportedCanvas(databaseImport(1)) as JsonCanvas

    expect(imported.app?.target).toBe('postgres')
    expect(imported.app?.profileVersion).toBe(2)
    expect(imported.nodes?.[0]?.app?.fields?.definition)
      .toContain('"type": "timestamp without time zone"')
  })

  it('leaves a current Database canvas without a chosen target alone', () => {
    const imported = normalizeImportedCanvas(databaseImport(2)) as JsonCanvas

    expect(imported.app?.target).toBeUndefined()
    expect(imported.app?.profileVersion).toBe(2)
    expect(imported.nodes?.[0]?.app?.fields?.definition).toContain('"type": "timestamp"')
  })

  it('does not replace an explicitly chosen target on an old Database canvas', () => {
    const imported = normalizeImportedCanvas(databaseImport(1, { target: 'sqlite' })) as JsonCanvas

    expect(imported.app?.target).toBe('sqlite')
    expect(imported.nodes?.[0]?.app?.fields?.definition).toContain('"type": "timestamp"')
  })
})
