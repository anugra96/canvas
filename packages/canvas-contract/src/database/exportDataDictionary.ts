import type { CanvasNode, JsonCanvas } from '../jsonCanvas'
import { canvasDatabaseTarget, type DatabaseTarget } from '../databaseTarget'
import type { TableColumn, TableDefinition, TableForeignKey } from './model'
import { schemaName, stringField, tableKey } from './model'
import {
  databaseDefinition,
  databaseEnums,
  databaseTableDefinitions,
  enumValues,
  type DatabaseTable,
} from './exportShared'
import { databaseTargetAdapter, type DatabaseTargetAdapter } from './targets'
import { parseTableSamples } from './tableRows'

function targetLabel(target: DatabaseTarget | undefined): string {
  if (target === 'postgres') return 'PostgreSQL'
  if (target === 'sqlite') return 'SQLite'
  if (target === 'dynamodb') return 'DynamoDB'
  return 'not chosen'
}

function countLabel(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? '' : 's'}`
}

function displayName(schema: string, name: string): string {
  return schema === 'public' ? name : `${schema}.${name}`
}

function columnType(
  column: TableColumn,
  adapter: DatabaseTargetAdapter | undefined,
): string {
  return (adapter ? adapter.typeFor(column.type) : column.type).trim()
}

function orderedTables(canvas: JsonCanvas): DatabaseTable[] {
  const positions = new Map<string, number>()
  const nodes = canvas.nodes ?? []
  nodes.forEach((node, index) => positions.set(node.id, index))
  return databaseTableDefinitions(canvas).slice().sort((left, right) => (
    left.schema.localeCompare(right.schema)
    || (positions.get(left.node.id) ?? 0) - (positions.get(right.node.id) ?? 0)
  ))
}

function text(value: string): string {
  return value.replace(/\r?\n/g, ' ').replaceAll('"', "'")
}

function mermaidType(value: string): string {
  const type = value.trim()
    .replace(/,\s*/g, '-')
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_()[\]-]/g, '_')
  return type || '_'
}

function mermaidName(value: string): string {
  const name = value.trim().replace(/[^A-Za-z0-9_]/g, '_')
  if (!name) return '_'
  return /^[A-Za-z_]/.test(name) ? name : `_${name}`
}

interface ColumnKeys {
  pk: Set<string>
  fk: Set<string>
  uk: Set<string>
}

function columnKeys(definition: TableDefinition): ColumnKeys {
  return {
    pk: new Set(definition.primaryKey?.columns ?? []),
    fk: new Set(definition.foreignKeys.flatMap((foreignKey) => foreignKey.columns)),
    uk: new Set(definition.uniques.flatMap((unique) => unique.columns)),
  }
}

function keyMarkers(columnName: string, keys: ColumnKeys): string[] {
  const markers: string[] = []
  if (keys.pk.has(columnName)) markers.push('PK')
  if (keys.fk.has(columnName)) markers.push('FK')
  if (keys.uk.has(columnName)) markers.push('UK')
  return markers
}

function entityBlock(
  table: DatabaseTable,
  entityId: string,
  adapter: DatabaseTargetAdapter | undefined,
): string {
  const keys = columnKeys(table.definition)
  const lines = [`    ${entityId}["${text(displayName(table.schema, table.name))}"] {`]
  for (const column of table.definition.columns) {
    const markers = keyMarkers(column.name, keys)
    const marker = markers.length > 0 ? ` ${markers.join(', ')}` : ''
    const comment = column.comment?.trim()
      ? ` "${text(column.comment.trim())}"`
      : ''
    lines.push(
      `        ${mermaidType(columnType(column, adapter))} ${mermaidName(column.name)}${marker}${comment}`,
    )
  }
  lines.push('    }')
  return lines.join('\n')
}

function mermaidDiagram(
  tables: DatabaseTable[],
  adapter: DatabaseTargetAdapter | undefined,
): string {
  const ids = new Map<string, string>()
  const used = new Set<string>()
  for (const table of tables) {
    const base = table.schema === 'public'
      ? table.name
      : `${table.schema}_${table.name}`
    const safe = base.replace(/[^A-Za-z0-9_]/g, '_') || 'table'
    const root = /^[A-Za-z_]/.test(safe) ? safe : `t_${safe}`
    let entityId = root
    let suffix = 2
    while (used.has(entityId)) {
      entityId = `${root}_${suffix}`
      suffix += 1
    }
    used.add(entityId)
    ids.set(tableKey(table.schema, table.name), entityId)
  }

  const lines = [
    'erDiagram',
    '    %% Attribute types allow letters, digits, -, _, (, ), [, ]: spaces become _, commas become -.',
  ]
  for (const table of tables) {
    const entityId = ids.get(tableKey(table.schema, table.name))
    if (entityId) lines.push(entityBlock(table, entityId, adapter))
  }
  for (const table of tables) {
    const child = ids.get(tableKey(table.schema, table.name))
    if (!child) continue
    for (const foreignKey of table.definition.foreignKeys) {
      const parent = ids.get(
        tableKey(foreignKey.references.schema, foreignKey.references.table),
      )
      if (!parent) continue
      const nullable = foreignKey.columns.some((name) => (
        table.definition.columns.find((column) => column.name === name)?.nullable
      ))
      const label = foreignKey.name ?? foreignKey.columns.join(', ')
      lines.push(
        `    ${parent} ${nullable ? '|o' : '||'}--o{ ${child} : "${text(label)}"`,
      )
    }
  }
  return ['```mermaid', ...lines, '```'].join('\n')
}

function markdownCell(value: string | undefined): string {
  return (value ?? '').replaceAll('|', '\\|').replace(/\r?\n/g, '<br>')
}

function code(value: string): string {
  return `\`${value}\``
}

function constraintLabel(name: string | undefined, columns: string[]): string {
  const list = columns.map(code).join(', ')
  return name ? `${code(name)} (${list})` : list
}

function actionText(action: TableForeignKey['onDelete']): string {
  return (action ?? 'no_action').replaceAll('_', ' ')
}

function tableBlock(
  table: DatabaseTable,
  adapter: DatabaseTargetAdapter | undefined,
): string {
  const { node, schema, name, definition } = table
  const blocks: string[] = []
  const heading = `### ${displayName(schema, name)}`
  const description = stringField(node, 'description').trim()
  blocks.push(description ? `${heading}\n\n${description}` : heading)

  const keys = columnKeys(definition)
  const rows = definition.columns.map((column) => {
    const markers = keyMarkers(column.name, keys)
    return `| ${markdownCell(column.name)} | ${markdownCell(columnType(column, adapter))} | ${column.nullable ? 'No' : 'Yes'} | ${markdownCell(column.default?.trim())} | ${markers.join(', ')} | ${markdownCell(column.comment?.trim())} |`
  })
  blocks.push([
    '| Column | Type | Required | Default | Key | Description |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
  ].join('\n'))

  if (definition.primaryKey && definition.primaryKey.columns.length > 0) {
    blocks.push(
      `**Primary key:** ${constraintLabel(definition.primaryKey.name, definition.primaryKey.columns)}`,
    )
  }
  if (definition.uniques.length > 0) {
    blocks.push(
      `**Unique:** ${definition.uniques.map((unique) => constraintLabel(unique.name, unique.columns)).join('; ')}`,
    )
  }
  if (definition.foreignKeys.length > 0) {
    const lines = definition.foreignKeys.map((foreignKey) => {
      const columns = foreignKey.columns.map(code).join(', ')
      const label = foreignKey.name ? code(foreignKey.name) : columns
      const reference = code(displayName(
        foreignKey.references.schema,
        foreignKey.references.table,
      ))
      const referenceColumns = foreignKey.references.columns.map(code).join(', ')
      return `- ${label}: (${columns}) -> ${reference} (${referenceColumns}); on delete ${actionText(foreignKey.onDelete)}; on update ${actionText(foreignKey.onUpdate)}`
    })
    blocks.push(`**Foreign keys:**\n${lines.join('\n')}`)
  }
  if (definition.checks.length > 0) {
    const lines = definition.checks.map((check) => {
      const expression = code(check.expression.trim())
      return check.name ? `- ${code(check.name)}: ${expression}` : `- ${expression}`
    })
    blocks.push(`**Checks:**\n${lines.join('\n')}`)
  }
  if (definition.indexes.length > 0) {
    const lines = definition.indexes.map((index) => {
      const columns = index.columns.map(code).join(', ')
      const extras = [
        index.unique ? 'unique' : '',
        index.where?.trim() ? `where ${code(index.where.trim())}` : '',
      ].filter(Boolean)
      return `- ${code(index.name)}: (${columns}) using ${index.method.trim()}${extras.length > 0 ? `, ${extras.join(', ')}` : ''}`
    })
    blocks.push(`**Indexes:**\n${lines.join('\n')}`)
  }

  const samples = parseTableSamples(node).rows
  if (samples.length > 0) {
    const header = definition.columns.map((column) => markdownCell(column.name)).join(' | ')
    const separator = definition.columns.map(() => '---').join(' | ')
    const lines = [`| ${header} |`, `| ${separator} |`]
    for (const row of samples.slice(0, 5)) {
      lines.push(
        `| ${definition.columns.map((column) => markdownCell(row[column.name] ?? '')).join(' | ')} |`,
      )
    }
    blocks.push(`**Sample rows**\n\n${lines.join('\n')}`)
  }
  return blocks.join('\n\n')
}

function enumBlock(node: CanvasNode): string {
  const name = displayName(schemaName(node), stringField(node, 'name').trim())
  return `### ${name}\n\n${enumValues(node).join(', ')}`
}

export function exportDataDictionary(canvas: JsonCanvas, title?: string): string {
  const tables = orderedTables(canvas)
  const enums = databaseEnums(canvas).filter(
    (node) => stringField(node, 'name').trim() !== '',
  )
  const adapter = databaseTargetAdapter(canvasDatabaseTarget(canvas))
  const database = databaseDefinition(canvas)
  const databaseName = database ? stringField(database, 'name').trim() : ''
  const heading = databaseName || title?.trim() || 'Database'
  const columnCount = tables.reduce(
    (count, table) => count + table.definition.columns.length,
    0,
  )
  const relationCount = tables.reduce(
    (count, table) => count + table.definition.foreignKeys.length,
    0,
  )

  const blocks = [
    `# ${heading}`,
    `_Target: ${targetLabel(canvasDatabaseTarget(canvas))} · ${countLabel(tables.length, 'table')} · ${countLabel(columnCount, 'column')} · ${countLabel(relationCount, 'relation')}_`,
    '## Diagram',
    mermaidDiagram(tables, adapter),
  ]
  if (enums.length > 0) {
    blocks.push('## Enums')
    for (const node of enums) blocks.push(enumBlock(node))
  }
  blocks.push('## Tables')
  for (const table of tables) blocks.push(tableBlock(table, adapter))
  return `${blocks.join('\n\n')}\n`
}
