import { z } from 'zod'

import { PLATFORMS, type Platform } from './platform'

export const ontologyFieldTypeSchema = z.enum([
  'text',
  'textarea',
  'url',
  'select',
  'number',
])

export const ontologyFieldShowWhenSchema = z.object({
  field: z.string().min(1),
  values: z.array(z.string().min(1)).min(1),
  platform: z.enum(PLATFORMS).optional(),
})

export const ontologyFieldSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  type: ontologyFieldTypeSchema,
  placeholder: z.string().optional(),
  options: z.array(z.string().min(1)).optional(),
  optionLabels: z.record(z.string(), z.string()).optional(),
  required: z.boolean().optional(),
  primary: z.boolean().optional(),
  defaultValue: z.union([z.string(), z.number()]).optional(),
  content: z.boolean().optional(),
  showWhen: ontologyFieldShowWhenSchema.optional(),
})

export const entityTypeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().min(1),
  color: z.string().min(1).optional(),
  defaultSize: z.object({
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  fields: z.array(ontologyFieldSchema).min(1),
  relationTypes: z.array(z.string().min(1)).optional(),
})

export const relationCategorySchema = z.enum([
  'flow',
  'contract',
  'structure',
  'access',
  'annotation',
])

export const relationTypeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  color: z.string().min(1).optional(),
  category: relationCategorySchema.optional(),
  directed: z.boolean().optional(),
})

export const ontologySchema = z.object({
  version: z.string().min(1),
  entityTypes: z.array(entityTypeSchema).min(1),
  relationTypes: z.array(relationTypeSchema),
})

export const entityFieldValueSchema = z.union([z.string(), z.number(), z.null()])

export const canvasEntityMetaSchema = z.object({
  entityType: z.string().min(1),
  fields: z.record(z.string(), entityFieldValueSchema),
}).passthrough()

export const canvasLinkSchema = z.object({
  id: z.string().min(1),
  canvasId: z.string().min(1),
  label: z.string().trim().min(1).max(120).optional(),
})

export const canvasDistrictSchema = z.object({
  ownerId: z.string().optional(),
}).passthrough()

export const canvasNodeMetaSchema = z.object({
  entityType: z.string().min(1).optional(),
  fields: z.record(z.string(), entityFieldValueSchema).optional(),
  groupMembers: z.array(z.string().min(1)).optional(),
  canvasLinks: z.array(canvasLinkSchema).optional(),
  district: canvasDistrictSchema.optional(),
  inferred: z.boolean().optional(),
}).passthrough()

export const canvasEdgeMetaSchema = z.object({
  relationType: z.string().min(1).optional(),
  managed: z.boolean().optional(),
  inferred: z.boolean().optional(),
  status: z.string().min(1).optional(),
  mediaType: z.string().min(1).optional(),
  endpoint: z.string().min(1).optional(),
}).passthrough()

export type OntologyFieldType = z.infer<typeof ontologyFieldTypeSchema>
export type OntologyField = z.infer<typeof ontologyFieldSchema>
export type EntityTypeDefinition = z.infer<typeof entityTypeSchema>
export type RelationCategory = z.infer<typeof relationCategorySchema>
export type RelationTypeDefinition = z.infer<typeof relationTypeSchema>
export type Ontology = z.infer<typeof ontologySchema>
export type EntityFieldValue = z.infer<typeof entityFieldValueSchema>
export type CanvasEntityMeta = z.infer<typeof canvasEntityMetaSchema>
export type CanvasNodeMeta = z.infer<typeof canvasNodeMetaSchema>
export type CanvasLink = z.infer<typeof canvasLinkSchema>
export type CanvasDistrict = z.infer<typeof canvasDistrictSchema>
export type CanvasEdgeMeta = z.infer<typeof canvasEdgeMetaSchema>

export type EntityFields = Record<string, EntityFieldValue>

export const DEFAULT_ONTOLOGY: Ontology = {
  version: '1.0',
  entityTypes: [    {
      id: 'repository',
      label: 'Repository',
      description: 'A source-code repository.',
      icon: 'folder-git',
      color: '5',
      defaultSize: { width: 360, height: 220 },
      relationTypes: ['uses', 'produces', 'defines'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        { key: 'url', label: 'URL', type: 'url' },
        { key: 'owner', label: 'Owner', type: 'text' },
        { key: 'purpose', label: 'Purpose', type: 'textarea' },
      ],
    },
    {
      id: 'actor',
      label: 'Actor',
      description: 'A human, role, or team that performs or owns work.',
      icon: 'user-round',
      color: '2',
      defaultSize: { width: 320, height: 200 },
      relationTypes: ['uses'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        {
          key: 'kind',
          label: 'Kind',
          type: 'select',
          options: ['person', 'role', 'team'],
          defaultValue: 'person',
          required: true,
        },
        { key: 'purpose', label: 'Purpose', type: 'textarea' },
      ],
    },
    {
      id: 'system',
      label: 'System',
      description: 'A runtime system, API surface, database, queue, job, or worker.',
      icon: 'boxes',
      color: '5',
      defaultSize: { width: 380, height: 260 },
      relationTypes: ['uses', 'produces', 'defines'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        {
          key: 'kind',
          label: 'Kind',
          type: 'select',
          options: ['service', 'api', 'database', 'queue', 'worker', 'job', 'cli', 'external', 'storage'],
          defaultValue: 'service',
          required: true,
        },
        {
          key: 'runsOn',
          label: 'Runs on',
          type: 'select',
          options: ['ecs_fargate', 'lambda'],
          optionLabels: { ecs_fargate: 'ECS Fargate', lambda: 'Lambda' },
          defaultValue: 'ecs_fargate',
          showWhen: {
            field: 'kind',
            values: ['service', 'api', 'worker', 'job'],
            platform: 'aws',
          },
        },
        {
          key: 'schedule',
          label: 'Schedule',
          type: 'text',
          placeholder: 'rate(1 day) or cron(0 3 * * ? *)',
          showWhen: {
            field: 'kind',
            values: ['job'],
            platform: 'aws',
          },
        },
        { key: 'purpose', label: 'Purpose', type: 'textarea' },
        { key: 'owner', label: 'Owner', type: 'text' },
        { key: 'url', label: 'URL', type: 'url' },
      ],
    },
    {
      id: 'artifact',
      label: 'Artifact',
      description: 'A versioned deliverable such as a manifest, image, model, schema, or dataset.',
      icon: 'package',
      color: '6',
      defaultSize: { width: 360, height: 260 },
      relationTypes: ['produces', 'uses'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        {
          key: 'kind',
          label: 'Kind',
          type: 'select',
          options: ['manifest', 'container', 'model', 'config', 'schema', 'dataset', 'document'],
          defaultValue: 'manifest',
          required: true,
        },
        { key: 'version', label: 'Version', type: 'text' },
        { key: 'uri', label: 'URI', type: 'url' },
        { key: 'owner', label: 'Owner', type: 'text' },
        { key: 'purpose', label: 'Purpose', type: 'textarea' },
        {
          key: 'schemaMode',
          label: 'Schema mode',
          type: 'select',
          options: ['none', 'inline', 'shared'],
          defaultValue: 'none',
          content: true,
        },
        {
          key: 'schema',
          label: 'Schema',
          type: 'text',
          content: true,
          placeholder: 'JSON Schema source',
        },
        { key: 'schemaRef', label: 'Shared schema', type: 'text', content: true },
      ],
    },
    {
      id: 'api_definition',
      label: 'API',
      description: 'One OpenAPI 3.1 service definition.',
      icon: 'cable',
      color: '6',
      defaultSize: { width: 420, height: 300 },
      relationTypes: ['contains', 'authenticates_via', 'relates_to'],
      fields: [
        { key: 'title', label: 'Title', type: 'text', primary: true, required: true, defaultValue: 'API' },
        { key: 'version', label: 'Version', type: 'text', required: true, defaultValue: '1.0.0' },
        { key: 'description', label: 'Description', type: 'textarea' },
        { key: 'servers', label: 'Servers', type: 'textarea', placeholder: 'One URL per line' },
        { key: 'owner', label: 'Owner', type: 'text' },
        {
          key: 'status',
          label: 'Status',
          type: 'select',
          options: ['planned', 'active', 'deprecated'],
          defaultValue: 'active',
        },
        {
          key: 'reviewStatus',
          label: 'Review status',
          type: 'select',
          options: ['needs_review', 'approved', 'changes_requested'],
          defaultValue: 'needs_review',
        },
        { key: 'reviewedVersion', label: 'Reviewed version', type: 'text', placeholder: '1.0.0' },
        { key: 'lastReviewed', label: 'Last reviewed', type: 'text', placeholder: 'YYYY-MM-DD' },
        { key: 'reviewIntervalDays', label: 'Review interval (days)', type: 'number', defaultValue: 90 },
        { key: 'extra', label: 'Extra', type: 'textarea', placeholder: '{}' },
      ],
    },
    {
      id: 'resource',
      label: 'Resource',
      description: 'A business resource that groups API endpoints.',
      icon: 'boxes',
      color: '3',
      defaultSize: { width: 320, height: 200 },
      relationTypes: ['contains', 'authenticates_via', 'relates_to'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        { key: 'description', label: 'Description', type: 'textarea' },
        { key: 'owner', label: 'Owner', type: 'text' },
      ],
    },
    {
      id: 'endpoint',
      label: 'Endpoint',
      description: 'One HTTP method and path with its OpenAPI Operation object.',
      icon: 'workflow',
      color: '2',
      defaultSize: { width: 360, height: 220 },
      relationTypes: ['accepts', 'returns', 'authenticates_via', 'relates_to'],
      fields: [
        {
          key: 'method',
          label: 'Method',
          type: 'select',
          options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE'],
          defaultValue: 'GET',
          required: true,
        },
        { key: 'path', label: 'Path', type: 'text', primary: true, required: true, placeholder: '/v1/resources' },
        {
          key: 'status',
          label: 'Status',
          type: 'select',
          options: ['planned', 'active', 'deprecated'],
          defaultValue: 'active',
        },
        { key: 'operation', label: 'Operation', type: 'textarea', required: true, placeholder: '{}' },
      ],
    },
    {
      id: 'security_scheme',
      label: 'Security',
      description: 'One OpenAPI security scheme.',
      icon: 'shield',
      color: '4',
      defaultSize: { width: 360, height: 260 },
      relationTypes: ['authenticates_via', 'relates_to'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        {
          key: 'type',
          label: 'Type',
          type: 'select',
          options: ['http', 'apiKey', 'oauth2', 'openIdConnect', 'mutualTLS'],
          defaultValue: 'http',
          required: true,
        },
        { key: 'description', label: 'Description', type: 'textarea' },
        { key: 'scheme', label: 'Scheme', type: 'select', options: ['bearer', 'basic'] },
        { key: 'bearerFormat', label: 'Bearer format', type: 'text' },
        { key: 'in', label: 'In', type: 'select', options: ['header', 'query', 'cookie'] },
        { key: 'parameterName', label: 'Parameter name', type: 'text' },
        { key: 'discoveryUrl', label: 'Discovery URL', type: 'url' },
        { key: 'flows', label: 'Flows', type: 'textarea' },
        { key: 'definition', label: 'Definition', type: 'textarea', required: true, placeholder: '{}' },
      ],
    },
    {
      id: 'database_definition',
      label: 'Database',
      description: 'One PostgreSQL database definition.',
      icon: 'database',
      color: '4',
      defaultSize: { width: 420, height: 280 },
      relationTypes: ['relates_to'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true, defaultValue: 'Database' },
        { key: 'version', label: 'Server version', type: 'text', placeholder: '16' },
        { key: 'description', label: 'Description', type: 'textarea' },
        { key: 'owner', label: 'Owner', type: 'text' },
        { key: 'extensions', label: 'Extensions', type: 'textarea', placeholder: 'One per line' },
        { key: 'extra', label: 'Extra DDL', type: 'textarea' },
      ],
    },
    {
      id: 'db_schema',
      label: 'Schema',
      description: 'A PostgreSQL schema namespace and its lane.',
      icon: 'layers',
      color: '6',
      defaultSize: { width: 520, height: 320 },
      relationTypes: ['relates_to'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        { key: 'description', label: 'Description', type: 'textarea' },
      ],
    },
    {
      id: 'table',
      label: 'Table',
      description: 'One table with columns, keys, indexes, and comments.',
      icon: 'table-2',
      color: '3',
      defaultSize: { width: 380, height: 420 },
      relationTypes: ['references', 'relates_to'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        { key: 'schema', label: 'Schema', type: 'text', required: true, defaultValue: 'public' },
        { key: 'description', label: 'Description', type: 'textarea' },
        {
          key: 'status',
          label: 'Status',
          type: 'select',
          options: ['planned', 'active', 'deprecated'],
          defaultValue: 'active',
        },
        {
          key: 'definition',
          label: 'Definition',
          type: 'textarea',
          required: true,
          content: true,
          defaultValue: '{\n  "columns": [],\n  "uniques": [],\n  "checks": [],\n  "foreignKeys": [],\n  "indexes": []\n}',
        },
        {
          key: 'samples',
          label: 'Sample rows',
          type: 'textarea',
          content: true,
          placeholder: 'JSON array of rows',
        },
      ],
    },
    {
      id: 'db_enum',
      label: 'Enum',
      description: 'One PostgreSQL enum type.',
      icon: 'braces',
      color: '2',
      defaultSize: { width: 300, height: 220 },
      relationTypes: ['relates_to'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        { key: 'schema', label: 'Schema', type: 'text', required: true, defaultValue: 'public' },
        { key: 'values', label: 'Values', type: 'textarea', required: true, placeholder: 'One per line, order kept' },
        { key: 'description', label: 'Description', type: 'textarea' },
      ],
    },
    {
      id: 'schema',
      label: 'Schema',
      description: 'A versioned JSON Schema contract shared across systems.',
      icon: 'braces',
      color: '3',
      defaultSize: { width: 560, height: 420 },
      relationTypes: ['defines', 'uses', 'references', 'relates_to'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true },
        {
          key: 'kind',
          label: 'Contract kind',
          type: 'select',
          options: ['api', 'database', 'event', 'config', 'dataset', 'other'],
          defaultValue: 'api',
          required: true,
        },
        { key: 'version', label: 'Version', type: 'text', required: true, placeholder: '1.0.0', defaultValue: '1.0.0' },
        { key: 'owner', label: 'Owner', type: 'text' },
        {
          key: 'status',
          label: 'Status',
          type: 'select',
          options: ['draft', 'active', 'deprecated'],
          defaultValue: 'draft',
        },
        {
          key: 'reviewStatus',
          label: 'Review status',
          type: 'select',
          options: ['needs_review', 'approved', 'changes_requested'],
          defaultValue: 'needs_review',
        },
        { key: 'reviewedVersion', label: 'Reviewed version', type: 'text', placeholder: '1.0.0' },
        { key: 'lastReviewed', label: 'Last reviewed', type: 'text', placeholder: 'YYYY-MM-DD' },
        { key: 'reviewIntervalDays', label: 'Review interval (days)', type: 'number', defaultValue: 90 },
        {
          key: 'source',
          label: 'JSON Schema',
          type: 'textarea',
          content: true,
          placeholder: 'Paste a JSON Schema document.',
          defaultValue: '{\n  "$schema": "https://json-schema.org/draft/2020-12/schema",\n  "title": "New contract",\n  "type": "object",\n  "properties": {},\n  "required": []\n}\n',
        },
      ],
    },
    {
      id: 'code',
      label: 'Code',
      description: 'A syntax-highlighted code sample with a language and notes.',
      icon: 'code',
      color: '6',
      defaultSize: { width: 560, height: 360 },
      relationTypes: ['relates_to'],
      fields: [
        { key: 'title', label: 'Title', type: 'text', primary: true, placeholder: 'What this code does' },
        {
          key: 'language',
          label: 'Language',
          type: 'select',
          options: [
            'typescript',
            'javascript',
            'tsx',
            'jsx',
            'python',
            'json',
            'sql',
            'yaml',
            'go',
            'rust',
            'cpp',
            'css',
            'html',
            'markdown',
            'text',
          ],
          defaultValue: 'typescript',
        },
        { key: 'code', label: 'Code', type: 'textarea', placeholder: 'Paste a code sample' },
        { key: 'notes', label: 'Notes', type: 'textarea' },
      ],
    },    {
      id: 'note',
      label: 'Note',
      description: 'Free Markdown context.',
      icon: 'sticky-note',
      color: '2',
      defaultSize: { width: 340, height: 220 },
      relationTypes: ['relates_to'],
      fields: [
        { key: 'name', label: 'Name', type: 'text', primary: true, required: true, defaultValue: 'Note' },
        {
          key: 'kind',
          label: 'Kind',
          type: 'select',
          options: ['note', 'decision', 'risk', 'question'],
          defaultValue: 'note',
        },
        { key: 'body', label: 'Note', type: 'textarea' },
      ],
    },
  ],
  relationTypes: [
    { id: 'relates_to', label: 'relates to', category: 'annotation', directed: false },
    { id: 'contains', label: 'contains', color: '6', category: 'structure', directed: true },
    { id: 'accepts', label: 'accepts', color: '2', category: 'contract', directed: true },
    { id: 'returns', label: 'returns', color: '3', category: 'contract', directed: true },
    { id: 'authenticates_via', label: 'authenticates via', color: '4', category: 'access', directed: true },
    { id: 'produces', label: 'produces', color: '6', category: 'flow', directed: true },
    { id: 'uses', label: 'uses', color: '2', category: 'flow', directed: true },
    { id: 'defines', label: 'defines', color: '4', category: 'structure', directed: true },
    { id: 'references', label: 'references', color: '2', category: 'contract', directed: true },
  ],
}

export const NOTE_KINDS = ['note', 'decision', 'risk', 'question'] as const

export type NoteKind = (typeof NOTE_KINDS)[number]

export const NOTE_KIND_LABELS: Record<NoteKind, string> = {
  note: 'Note',
  decision: 'Decision',
  risk: 'Risk',
  question: 'Question',
}

export function findEntityType(
  ontology: Ontology,
  entityTypeId: string,
): EntityTypeDefinition | undefined {
  return ontology.entityTypes.find((entityType) => entityType.id === entityTypeId)
}

export function findRelationType(
  ontology: Ontology,
  relationTypeId: string,
): RelationTypeDefinition | undefined {
  return ontology.relationTypes.find((relationType) => relationType.id === relationTypeId)
}

export function emptyEntityFields(entityType: EntityTypeDefinition): EntityFields {
  return Object.fromEntries(
    entityType.fields.map((field) => [field.key, field.defaultValue ?? '']),
  )
}

export function ontologyFieldVisible(
  field: OntologyField,
  fields: EntityFields,
  platform?: Platform,
): boolean {
  if (!field.showWhen) return true
  const value = fields[field.showWhen.field]
  if (value == null || !field.showWhen.values.includes(String(value))) return false
  if (field.showWhen.platform && field.showWhen.platform !== platform) return false
  return true
}

export function ontologyFieldOptionLabel(field: OntologyField, value: string): string {
  return field.optionLabels?.[value] ?? value
}

export function entityTitle(
  entityType: EntityTypeDefinition,
  fields: EntityFields,
): string {
  const titleField = entityType.fields.find((field) => field.key === 'title')
  const primary = titleField ?? entityType.fields.find((field) => field.primary) ?? entityType.fields[0]
  const value = primary ? fields[primary.key] : ''
  return value == null ? '' : String(value)
}

export function renderEntityMarkdown(
  entityType: EntityTypeDefinition,
  fields: EntityFields,
): string {
  const title = entityTitle(entityType, fields).trim() || `Untitled ${entityType.label.toLowerCase()}`
  const lines = [`## ${entityType.label}: ${title}`]
  for (const field of entityType.fields) {
    if (field.primary || field.content) continue
    const value = fields[field.key]
    const text = value == null ? '' : String(value).trim()
    if (!text) continue
    lines.push(`- **${field.label}:** ${text}`)
  }
  return lines.join('\n')
}

export function getEntityMeta(node: { app?: unknown }): CanvasEntityMeta | undefined {
  const parsed = canvasEntityMetaSchema.safeParse(node.app)
  return parsed.success ? parsed.data : undefined
}

export function getCanvasLinks(node: { app?: unknown }): CanvasLink[] {
  const parsed = canvasNodeMetaSchema.safeParse(node.app)
  return parsed.success ? parsed.data.canvasLinks ?? [] : []
}

export function getGroupMembers(node: { app?: unknown }): string[] | undefined {
  const parsed = canvasNodeMetaSchema.safeParse(node.app)
  return parsed.success ? parsed.data.groupMembers : undefined
}

export function getDistrict(node: { app?: unknown }): CanvasDistrict | undefined {
  const parsed = canvasNodeMetaSchema.safeParse(node.app)
  return parsed.success ? parsed.data.district : undefined
}

export function getEdgeMeta(edge: { app?: unknown }): CanvasEdgeMeta | undefined {
  const parsed = canvasEdgeMetaSchema.safeParse(edge.app)
  return parsed.success ? parsed.data : undefined
}
