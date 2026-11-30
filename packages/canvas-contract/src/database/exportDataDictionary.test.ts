import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

import { describe, expect, it } from 'vitest'

import type { CanvasNode, JsonCanvas } from '../jsonCanvas'
import { exportDataDictionary } from './exportDataDictionary'
import { importDatabaseSql } from './importDatabase'
import { stringifyTableDefinition, type TableDefinition } from './model'

const require = createRequire(import.meta.url)
const wasm = readFileSync(require.resolve('libpg-query/wasm/libpg-query.wasm'))

const fixtures = [
  'auth-better-auth.sql',
  'order-erd.sql',
  'pg-dump-synthetic.sql',
] as const

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
}

function entityNode(
  id: string,
  entityType: string,
  fields: Record<string, string>,
): CanvasNode {
  return {
    id,
    type: 'text',
    x: 0,
    y: 0,
    width: 320,
    height: 240,
    text: '',
    app: { entityType, fields },
  }
}

function tableNode(
  id: string,
  name: string,
  schema: string,
  definition: TableDefinition,
  extra: Record<string, string> = {},
): CanvasNode {
  return entityNode(id, 'table', {
    name,
    schema,
    description: '',
    status: 'active',
    definition: stringifyTableDefinition(definition),
    ...extra,
  })
}

function definition(
  columns: TableDefinition['columns'],
  rest: Partial<TableDefinition> = {},
): TableDefinition {
  return {
    columns,
    uniques: [],
    checks: [],
    foreignKeys: [],
    indexes: [],
    ...rest,
  }
}

function diagramOf(markdown: string): string[] {
  const match = /```mermaid\n([\s\S]*?)```/.exec(markdown)
  if (!match) throw new Error('Missing Mermaid diagram')
  return match[1]!.split('\n')
}

describe('Data dictionary export', () => {
  it('matches the hand-checked order-erd Markdown', async () => {
    const imported = await importDatabaseSql(fixture('order-erd.sql'), { wasm })
    const expected = readFileSync(
      new URL('./fixtures/expected/order-erd.sql.dictionary.md', import.meta.url),
      'utf8',
    )
    expect(exportDataDictionary(imported.canvas)).toBe(expected)
  })

  it.each([
    {
      fixture: 'auth-better-auth.sql',
      counts: '_Target: PostgreSQL · 6 tables · 45 columns · 4 relations_',
    },
    {
      fixture: 'order-erd.sql',
      counts: '_Target: PostgreSQL · 3 tables · 14 columns · 2 relations_',
    },
    {
      fixture: 'pg-dump-synthetic.sql',
      counts: '_Target: PostgreSQL · 3 tables · 15 columns · 2 relations_',
    },
  ])('writes the fixture counts for $fixture', async ({ fixture: name, counts }) => {
    const imported = await importDatabaseSql(fixture(name), { wasm })
    expect(exportDataDictionary(imported.canvas)).toContain(counts)
  })

  it.each(fixtures)('keeps every Mermaid token valid for %s', async (name) => {
    const imported = await importDatabaseSql(fixture(name), { wasm })
    const lines = diagramOf(exportDataDictionary(imported.canvas))
    const entityIds = new Set<string>()
    const entityPattern = /^ {4}([A-Za-z0-9_]+)\["(.*)"\] \{$/
    for (const line of lines) {
      const entity = entityPattern.exec(line)
      if (!entity) continue
      expect(entity[1]).toMatch(/^[A-Za-z0-9_]+$/)
      entityIds.add(entity[1]!)
    }
    expect(entityIds.size).toBeGreaterThan(0)

    for (const line of lines) {
      const attribute = /^ {8}(\S+) /.exec(line)
      if (attribute) expect(attribute[1]).toMatch(/^[A-Za-z0-9_()[\]-]+$/)
    }

    let relationships = 0
    for (const line of lines) {
      const relationship = /^ {4}(\S+) (?:\|\||\|o)--o\{ (\S+) : "(.*)"$/.exec(line)
      if (!relationship) continue
      relationships += 1
      expect(entityIds.has(relationship[1]!)).toBe(true)
      expect(entityIds.has(relationship[2]!)).toBe(true)
    }
    expect(relationships).toBeGreaterThan(0)
  })

  it('escapes cells, limits samples to five, and marks a nullable foreign key optional', () => {
    const parent = tableNode(
      'parent',
      'parent',
      'public',
      definition([{ name: 'id', type: 'integer', nullable: false }], {
        primaryKey: { name: 'parent_pkey', columns: ['id'] },
      }),
    )
    const child = tableNode(
      'child',
      'child',
      'public',
      definition(
        [
          { name: 'id', type: 'integer', nullable: false },
          { name: 'parent_id', type: 'integer', nullable: true },
          { name: 'memo', type: 'text', nullable: true, comment: 'Line | one\nLine two' },
        ],
        {
          primaryKey: { name: 'child_pkey', columns: ['id'] },
          foreignKeys: [
            {
              name: 'child_parent_fkey',
              columns: ['parent_id'],
              references: { schema: 'public', table: 'parent', columns: ['id'] },
              onDelete: 'set_null',
            },
          ],
        },
      ),
      {
        samples: JSON.stringify(
          Array.from({ length: 6 }, (_, index) => ({
            id: String(index + 1),
            parent_id: '1',
            memo: `row ${index + 1}`,
          })),
        ),
      },
    )
    const canvas: JsonCanvas = {
      nodes: [parent, child],
      edges: [],
    }

    const markdown = exportDataDictionary(canvas, 'Sample canvas')
    expect(markdown).toContain('_Target: not chosen · 2 tables · 4 columns · 1 relation_')
    expect(markdown).toContain('parent |o--o{ child : "child_parent_fkey"')
    expect(markdown).toContain('Line \\| one<br>Line two')
    expect(markdown).toContain('| 5 | 1 | row 5 |')
    expect(markdown).not.toContain('row 6')
  })
})
