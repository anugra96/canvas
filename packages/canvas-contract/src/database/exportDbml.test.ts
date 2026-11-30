import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

import { describe, expect, it } from 'vitest'

import type { CanvasNode, JsonCanvas } from '../jsonCanvas'
import type { DatabaseTarget } from '../databaseTarget'
import { exportDbml } from './exportDbml'
import { importDatabaseSql } from './importDatabase'
import { stringifyTableDefinition, type TableDefinition } from './model'

const require = createRequire(import.meta.url)
const wasm = readFileSync(require.resolve('libpg-query/wasm/libpg-query.wasm'))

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
): CanvasNode {
  return entityNode(id, 'table', {
    name,
    schema,
    description: '',
    status: 'active',
    definition: stringifyTableDefinition(definition),
  })
}

function canvasFor(
  definition: TableDefinition,
  options: {
    tableName?: string
    schema?: string
    databaseName?: string
    target?: DatabaseTarget
  } = {},
): JsonCanvas {
  const database = options.databaseName === undefined
    ? []
    : [entityNode('database', 'database_definition', { name: options.databaseName })]
  return {
    nodes: [
      tableNode('table', options.tableName ?? 'thing', options.schema ?? 'public', definition),
      ...database,
    ],
    edges: [],
    ...(options.target
      ? { app: { profile: 'database', profileVersion: 2, target: options.target } }
      : {}),
  }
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

const rules: Array<{
  name: string
  definition: TableDefinition
  tableName?: string
  databaseName?: string
  target?: DatabaseTarget
  expected: string[]
}> = [
  {
    name: 'quotes keyword identifiers',
    definition: definition([{ name: 'as', type: 'text', nullable: false }]),
    tableName: 'Table',
    expected: ['Table "Table" {', '  "as" text [not null]'],
  },
  {
    name: 'quotes names with spaces',
    definition: definition([{ name: 'unit price', type: 'integer', nullable: true }]),
    tableName: 'order items',
    expected: ['Table "order items" {', '  "unit price" integer'],
  },
  {
    name: 'quotes types with spaces',
    definition: definition([
      { name: 'created_at', type: 'timestamp with time zone', nullable: false },
    ]),
    expected: ['  created_at "timestamp with time zone" [not null]'],
  },
  {
    name: 'escapes single quotes and backslashes in notes',
    definition: definition([
      { name: 'memo', type: 'text', nullable: true, comment: "It's a \\ path" },
    ]),
    expected: ["  memo text [note: 'It\\'s a \\\\ path']"],
  },
  {
    name: 'uses triple quotes for multi-line notes',
    definition: definition([
      { name: 'memo', type: 'text', nullable: true, comment: 'Line one\nLine two' },
    ]),
    expected: ["  memo text [note: '''\nLine one\nLine two''']"],
  },
  {
    name: 'writes a numeric default bare',
    definition: definition([{ name: 'amount', type: 'integer', nullable: true, default: '-12.5' }]),
    expected: ['  amount integer [default: -12.5]'],
  },
  {
    name: 'writes true bare',
    definition: definition([{ name: 'active', type: 'boolean', nullable: true, default: 'true' }]),
    expected: ['  active boolean [default: true]'],
  },
  {
    name: 'writes false bare',
    definition: definition([{ name: 'active', type: 'boolean', nullable: true, default: 'false' }]),
    expected: ['  active boolean [default: false]'],
  },
  {
    name: 'writes null bare',
    definition: definition([{ name: 'value', type: 'text', nullable: true, default: 'NULL' }]),
    expected: ['  value text [default: null]'],
  },
  {
    name: 'turns a SQL string literal into a DBML string',
    definition: definition([
      { name: 'full_name', type: 'text', nullable: true, default: "'O''Brien'" },
    ]),
    expected: ["  full_name text [default: 'O\\'Brien']"],
  },
  {
    name: 'wraps any other default expression in backticks',
    definition: definition([
      { name: 'created_at', type: 'timestamp', nullable: true, default: 'now()' },
    ]),
    expected: ['  created_at timestamp [default: `now()`]'],
  },
  {
    name: 'marks identity as increment and a single-column key on the column',
    definition: definition(
      [{ name: 'id', type: 'bigint', nullable: false, identity: 'by_default' }],
      { primaryKey: { name: 'thing_pkey', columns: ['id'] } },
    ),
    expected: ['  id bigint [pk, not null, increment]'],
  },
  {
    name: 'writes composite keys and indexes into the indexes block',
    definition: definition(
      [
        { name: 'team_id', type: 'bigint', nullable: false },
        { name: 'user_id', type: 'text', nullable: false },
        { name: 'slug', type: 'text', nullable: false },
      ],
      {
        primaryKey: { name: 'thing_pkey', columns: ['team_id', 'user_id'] },
        uniques: [{ name: 'thing_slug_unique', columns: ['team_id', 'slug'] }],
        indexes: [
          { name: 'thing_slug_idx', unique: true, method: 'hash', columns: ['slug'] },
        ],
      },
    ),
    expected: [
      '  indexes {',
      '    (team_id, user_id) [pk]',
      "    (team_id, slug) [name: 'thing_slug_unique', unique]",
      "    slug [name: 'thing_slug_idx', unique, type: hash]",
      '  }',
    ],
  },
  {
    name: 'writes checks and generated columns into the table Note',
    definition: definition(
      [
        { name: 'total_cents', type: 'integer', nullable: false },
        { name: 'slug_upper', type: 'text', nullable: true, generated: 'upper(slug)' },
      ],
      { checks: [{ name: 'positive_total', expression: 'total_cents >= 0' }] },
    ),
    expected: [
      "  Note: '''\nCheck positive_total: total_cents >= 0\nGenerated slug_upper: upper(slug)'''",
    ],
  },
]

describe('DBML export', () => {
  it.each(rules)('$name', ({ definition, tableName, databaseName, target, expected }) => {
    const dbml = exportDbml(canvasFor(definition, { tableName, databaseName, target }))
    for (const line of expected) expect(dbml).toContain(line)
  })

  it('writes the project block from the database name and target', () => {
    const dbml = exportDbml(canvasFor(definition([]), {
      databaseName: 'My Database',
      target: 'postgres',
    }))
    expect(dbml).toContain('Project "My Database" {')
    expect(dbml).toContain("  database_type: 'PostgreSQL'")
  })

  it('omits the project block when the canvas has no database card', () => {
    const dbml = exportDbml(canvasFor(definition([]), { target: 'sqlite' }))
    expect(dbml).not.toContain('Project')
    expect(dbml).not.toContain('database_type')
  })

  it('matches the hand-checked order-erd DBML', async () => {
    const imported = await importDatabaseSql(fixture('order-erd.sql'), { wasm })
    const expected = readFileSync(
      new URL('./fixtures/expected/order-erd.sql.dbml', import.meta.url),
      'utf8',
    )
    expect(exportDbml(imported.canvas)).toBe(expected)
  })

  it.each([
    {
      fixture: 'auth-better-auth.sql',
      tables: 6,
      refs: 4,
      enums: 0,
      compositePrimaryKeys: 0,
      compositeUniqueEntries: 2,
    },
    {
      fixture: 'order-erd.sql',
      tables: 3,
      refs: 2,
      enums: 1,
      compositePrimaryKeys: 0,
      compositeUniqueEntries: 0,
    },
    {
      fixture: 'pg-dump-synthetic.sql',
      tables: 3,
      refs: 2,
      enums: 1,
      compositePrimaryKeys: 1,
      compositeUniqueEntries: 1,
    },
  ])(
    'writes the fixture structure counts for $fixture',
    async ({ fixture: name, tables, refs, enums, compositePrimaryKeys, compositeUniqueEntries }) => {
      const imported = await importDatabaseSql(fixture(name), { wasm })
      const dbml = exportDbml(imported.canvas)
      expect((dbml.match(/^Table /gm) ?? []).length).toBe(tables)
      expect((dbml.match(/^Ref(?::| )/gm) ?? []).length).toBe(refs)
      expect((dbml.match(/^Enum /gm) ?? []).length).toBe(enums)
      expect((dbml.match(/^ {4}\([^\n]*,[^\n]*\) \[pk\]$/gm) ?? []).length)
        .toBe(compositePrimaryKeys)
      expect((dbml.match(/^ {4}\([^\n]*,[^\n]*\) \[[^\]]*\bunique\b[^\]]*\]$/gm) ?? []).length)
        .toBe(compositeUniqueEntries)
    },
  )
})
