import type { JsonCanvas } from '../jsonCanvas'
import { canvasDatabaseTarget, type DatabaseTarget } from '../databaseTarget'
import type { TableColumn, TableDefinition, TableForeignKey } from './model'
import { schemaName, stringField } from './model'
import {
  databaseDefinition,
  databaseEnums,
  databaseTableDefinitions,
  enumValues,
} from './exportShared'
import { databaseTargetAdapter, type DatabaseTargetAdapter } from './targets'

const DBML_KEYWORDS = new Set([
  'action', 'as', 'color', 'database_type', 'default', 'delete', 'dep',
  'diagramview', 'enum', 'foreign', 'headercolor', 'increment', 'index',
  'indexes', 'key', 'metadata', 'name', 'no', 'not', 'note', 'notes', 'null',
  'on', 'pk', 'primary', 'project', 'records', 'ref', 'references', 'schemas',
  'set', 'table', 'tablegroup', 'tablepartial', 'tablegroups', 'tables', 'type',
  'unique', 'update',
])

function isSimpleIdentifier(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) && !DBML_KEYWORDS.has(value.toLowerCase())
}

function quoteIdentifier(value: string): string {
  if (isSimpleIdentifier(value)) return value
  return `"${value.replaceAll('"', '\\"')}"`
}

function escapeText(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
}

function dbmlString(value: string): string {
  return `'${escapeText(value)}'`
}

function dbmlNote(value: string): string {
  const escaped = escapeText(value)
  if (value.includes('\n')) return `'''\n${escaped}'''`
  return `'${escaped}'`
}

function qualifiedName(schema: string, name: string): string {
  const table = quoteIdentifier(name)
  return schema === 'public' ? table : `${quoteIdentifier(schema)}.${table}`
}

function columnType(
  column: TableColumn,
  adapter: DatabaseTargetAdapter | undefined,
): string {
  const type = (adapter ? adapter.typeFor(column.type) : column.type).trim()
  if (!/\s/.test(type)) return type
  return `"${type.replaceAll('"', '\\"')}"`
}

function defaultValue(value: string): string {
  const text = value.trim()
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return text
  const lower = text.toLowerCase()
  if (lower === 'true' || lower === 'false' || lower === 'null') return lower
  if (/^'(?:[^']|'')*'$/.test(text)) {
    return dbmlString(text.slice(1, -1).replaceAll("''", "'"))
  }
  return `\`${text}\``
}

function columnLine(
  column: TableColumn,
  definition: TableDefinition,
  adapter: DatabaseTargetAdapter | undefined,
): string {
  const settings: string[] = []
  if (definition.primaryKey?.columns.length === 1
    && definition.primaryKey.columns[0] === column.name) {
    settings.push('pk')
  }
  if (!column.nullable) settings.push('not null')
  if (definition.uniques.some(
    (unique) => unique.columns.length === 1 && unique.columns[0] === column.name,
  )) {
    settings.push('unique')
  }
  if (column.identity) settings.push('increment')
  if (!column.generated?.trim() && column.default?.trim()) {
    settings.push(`default: ${defaultValue(column.default)}`)
  }
  if (column.comment?.trim()) settings.push(`note: ${dbmlNote(column.comment.trim())}`)
  const suffix = settings.length > 0 ? ` [${settings.join(', ')}]` : ''
  return `  ${quoteIdentifier(column.name)} ${columnType(column, adapter)}${suffix}`
}

function indexElement(value: string): string {
  const column = value.trim()
  if (column.startsWith('(') && column.endsWith(')')) {
    const expression = column.slice(1, -1).trim().replaceAll('`', '\\`')
    return `\`${expression}\``
  }
  return quoteIdentifier(column)
}

function indexColumns(columns: string[]): string {
  const trimmed = columns.map((column) => column.trim())
  if (trimmed.length === 1 && !trimmed[0]!.startsWith('(')) {
    return quoteIdentifier(trimmed[0]!)
  }
  return `(${trimmed.map(indexElement).join(', ')})`
}

function indexEntries(definition: TableDefinition): string[] {
  const entries: string[] = []
  if (definition.primaryKey && definition.primaryKey.columns.length > 1) {
    entries.push(
      `(${definition.primaryKey.columns.map(quoteIdentifier).join(', ')}) [pk]`,
    )
  }
  for (const unique of definition.uniques) {
    if (unique.columns.length <= 1) continue
    const settings: string[] = []
    if (unique.name) settings.push(`name: ${dbmlString(unique.name)}`)
    settings.push('unique')
    entries.push(
      `(${unique.columns.map(quoteIdentifier).join(', ')}) [${settings.join(', ')}]`,
    )
  }
  for (const index of definition.indexes) {
    const settings = [`name: ${dbmlString(index.name)}`]
    if (index.unique) settings.push('unique')
    if (index.method.trim().toLowerCase() !== 'btree') {
      settings.push(`type: ${index.method.trim().toLowerCase()}`)
    }
    entries.push(`${indexColumns(index.columns)} [${settings.join(', ')}]`)
  }
  return entries
}

function tableNote(
  description: string,
  definition: TableDefinition,
): string | undefined {
  const parts: string[] = []
  if (description.trim()) parts.push(description.trim())
  for (const check of definition.checks) {
    if (!check.expression.trim()) continue
    const label = check.name ? `Check ${check.name}` : 'Check'
    parts.push(`${label}: ${check.expression.trim()}`)
  }
  for (const column of definition.columns) {
    if (!column.generated?.trim()) continue
    parts.push(`Generated ${column.name}: ${column.generated.trim()}`)
  }
  return parts.length > 0 ? parts.join('\n') : undefined
}

function tableBlock(
  schema: string,
  name: string,
  description: string,
  definition: TableDefinition,
  adapter: DatabaseTargetAdapter | undefined,
): string {
  const lines = [`Table ${qualifiedName(schema, name)} {`]
  for (const column of definition.columns) {
    lines.push(columnLine(column, definition, adapter))
  }
  const entries = indexEntries(definition)
  if (entries.length > 0) {
    lines.push('  indexes {')
    for (const entry of entries) lines.push(`    ${entry}`)
    lines.push('  }')
  }
  const note = tableNote(description, definition)
  if (note) lines.push(`  Note: ${dbmlNote(note)}`)
  lines.push('}')
  return lines.join('\n')
}

function actionText(action: TableForeignKey['onDelete']): string {
  return action ? action.replaceAll('_', ' ') : ''
}

function refBlock(
  childSchema: string,
  childName: string,
  foreignKey: TableForeignKey,
): string | undefined {
  if (foreignKey.columns.length === 0 || foreignKey.references.columns.length === 0) {
    return undefined
  }
  const child = foreignKey.columns.length === 1
    ? `${qualifiedName(childSchema, childName)}.${quoteIdentifier(foreignKey.columns[0]!)}`
    : `${qualifiedName(childSchema, childName)}.(${foreignKey.columns.map(quoteIdentifier).join(', ')})`
  const parent = foreignKey.references.columns.length === 1
    ? `${qualifiedName(foreignKey.references.schema, foreignKey.references.table)}.${quoteIdentifier(foreignKey.references.columns[0]!)}`
    : `${qualifiedName(foreignKey.references.schema, foreignKey.references.table)}.(${foreignKey.references.columns.map(quoteIdentifier).join(', ')})`
  const settings: string[] = []
  if (foreignKey.onDelete && foreignKey.onDelete !== 'no_action') {
    settings.push(`delete: ${actionText(foreignKey.onDelete)}`)
  }
  if (foreignKey.onUpdate && foreignKey.onUpdate !== 'no_action') {
    settings.push(`update: ${actionText(foreignKey.onUpdate)}`)
  }
  const name = foreignKey.name ? ` ${quoteIdentifier(foreignKey.name)}` : ''
  const suffix = settings.length > 0 ? ` [${settings.join(', ')}]` : ''
  return `Ref${name}: ${child} > ${parent}${suffix}`
}

function databaseType(target: DatabaseTarget | undefined): string | undefined {
  if (target === 'postgres') return 'PostgreSQL'
  if (target === 'sqlite') return 'SQLite'
  return undefined
}

export function exportDbml(canvas: JsonCanvas): string {
  const blocks: string[] = []
  const database = databaseDefinition(canvas)
  const name = database ? stringField(database, 'name').trim() : ''
  if (name) {
    const lines = [`Project ${quoteIdentifier(name)} {`]
    const type = databaseType(canvasDatabaseTarget(canvas))
    if (type) lines.push(`  database_type: '${type}'`)
    lines.push('}')
    blocks.push(lines.join('\n'))
  }

  for (const item of databaseEnums(canvas)) {
    const enumName = stringField(item, 'name').trim()
    if (!enumName) continue
    const lines = [`Enum ${qualifiedName(schemaName(item), enumName)} {`]
    for (const value of enumValues(item)) lines.push(`  ${quoteIdentifier(value)}`)
    lines.push('}')
    blocks.push(lines.join('\n'))
  }

  const adapter = databaseTargetAdapter(canvasDatabaseTarget(canvas))
  const tables = databaseTableDefinitions(canvas)
  for (const { node, schema, name: tableName, definition } of tables) {
    blocks.push(tableBlock(
      schema,
      tableName,
      stringField(node, 'description'),
      definition,
      adapter,
    ))
  }

  for (const { schema, name: tableName, definition } of tables) {
    for (const foreignKey of definition.foreignKeys) {
      const ref = refBlock(schema, tableName, foreignKey)
      if (ref) blocks.push(ref)
    }
  }

  return blocks.length > 0 ? `${blocks.join('\n\n')}\n` : ''
}
