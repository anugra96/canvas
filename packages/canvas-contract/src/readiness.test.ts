import { describe, expect, it } from 'vitest'

import {
  API_PROFILE,
  DATABASE_PROFILE,
  DEFAULT_ONTOLOGY,
  SYSTEMS_PROFILE,
  stringifyTableDefinition,
  validateApiDesign,
  validateProfileCanvas,
  type CanvasNode,
  type CanvasProfile,
  type CanvasProfileIssue,
  type JsonCanvas,
} from './index'
import { designReadiness } from './readiness'

interface ReadinessCase {
  name: string
  canvas: JsonCanvas
  issues?: CanvasProfileIssue[]
  ready: boolean
  items: Record<string, boolean>
  counts?: Record<string, number>
}

function card(
  id: string,
  entityType: string,
  fields: Record<string, string>,
  overrides: Partial<CanvasNode> = {},
): CanvasNode {
  return {
    id,
    type: 'text',
    x: 0,
    y: 0,
    width: 320,
    height: 220,
    text: '',
    app: { entityType, fields },
    ...overrides,
  } as CanvasNode
}

function evaluate(item: ReadinessCase, profile: CanvasProfile, extra: CanvasProfileIssue[] = []) {
  const issues = item.issues ?? [
    ...validateProfileCanvas(item.canvas, profile, DEFAULT_ONTOLOGY),
    ...extra,
  ]
  return designReadiness(item.canvas, profile, issues)
}

function expectReadiness(item: ReadinessCase, readiness: ReturnType<typeof designReadiness>) {
  expect(readiness.ready, item.name).toBe(item.ready)
  for (const [id, done] of Object.entries(item.items)) {
    const entry = readiness.items.find((candidate) => candidate.id === id)
    expect(entry, `${item.name}: ${id}`).toBeDefined()
    expect(entry?.done, `${item.name}: ${id}`).toBe(done)
  }
  for (const [id, count] of Object.entries(item.counts ?? {})) {
    const entry = readiness.items.find((candidate) => candidate.id === id)
    expect(entry?.count, `${item.name}: ${id} count`).toBe(count)
  }
}

function systemsCanvas({
  withSystem = true,
  systemName = 'Payments',
  line = 'none',
  systemInGroup = true,
  withGroup = true,
}: {
  withSystem?: boolean
  systemName?: string
  line?: 'none' | 'untyped' | 'uses'
  systemInGroup?: boolean
  withGroup?: boolean
} = {}): JsonCanvas {
  const nodes: CanvasNode[] = [
    card('owner', 'actor', { name: 'Team Payments', kind: 'team' }, { x: 900, y: 20 }),
    ...(withGroup
      ? [{
        id: 'team-group',
        type: 'group' as const,
        x: 0,
        y: 0,
        width: 800,
        height: 600,
        label: 'Team Payments',
        app: { district: { ownerId: 'owner' } },
      }]
      : []),
    ...(withSystem
      ? [card('system', 'system', { name: systemName, kind: 'service' }, {
        x: systemInGroup ? 20 : 1000,
        y: 20,
      })]
      : []),
  ]
  return {
    nodes,
    edges: line === 'none'
      ? []
      : [{
        id: 'line',
        fromNode: 'owner',
        toNode: 'system',
        ...(line === 'uses' ? { app: { relationType: 'uses' } } : {}),
      }],
    app: { profile: 'systems', profileVersion: 5 },
  }
}

const systemsCases: ReadinessCase[] = [
  {
    name: 'empty Systems canvas is not ready',
    canvas: systemsCanvas({ withSystem: false, withGroup: false }),
    ready: false,
    items: { 'system-cards': false, 'named-cards': true, relations: true, errors: true, 'owned-groups': true },
  },
  {
    name: 'a System card completes the structural check',
    canvas: systemsCanvas({ withGroup: false }),
    ready: false,
    items: { 'system-cards': true },
    counts: { 'system-cards': 0 },
  },
  {
    name: 'a nameless card leaves naming unfinished',
    canvas: systemsCanvas({ systemName: '' }),
    ready: false,
    items: { 'named-cards': false },
    counts: { 'named-cards': 1 },
  },
  {
    name: 'a line without a relation leaves relations unfinished',
    canvas: systemsCanvas({ line: 'untyped' }),
    ready: false,
    items: { relations: false },
    counts: { relations: 1 },
  },
  {
    name: 'a line with a relation completes relations',
    canvas: systemsCanvas({ line: 'uses' }),
    ready: true,
    items: { relations: true },
  },
  {
    name: 'an error leaves the error check unfinished',
    canvas: systemsCanvas(),
    issues: [{ code: 'schema_invalid', severity: 'error', message: 'Broken schema.' }],
    ready: false,
    items: { errors: false },
    counts: { errors: 1 },
  },
  {
    name: 'a System outside the owned group leaves ownership unfinished',
    canvas: systemsCanvas({ systemInGroup: false }),
    ready: false,
    items: { 'owned-groups': false },
    counts: { 'owned-groups': 1 },
  },
  {
    name: 'a named System inside an owned group is ready',
    canvas: systemsCanvas(),
    ready: true,
    items: {
      'system-cards': true,
      'named-cards': true,
      relations: true,
      errors: true,
      'owned-groups': true,
    },
  },
  {
    name: 'AWS issues leave the AWS check unfinished',
    canvas: {
      nodes: [card('job', 'system', { name: 'Nightly job', kind: 'job' })],
      edges: [],
      app: { profile: 'systems', profileVersion: 5, platform: 'aws', districts: false },
    },
    ready: false,
    items: { 'aws-errors': false },
    counts: { 'aws-errors': 1 },
  },
]

function apiCard(fields: Record<string, string> = { title: 'Payments', version: '1.0.0' }): CanvasNode {
  return card('api', 'api_definition', fields, { x: 0, y: 0 })
}

function endpointNode({
  id = 'endpoint',
  success = true,
  secured = false,
}: {
  id?: string
  success?: boolean
  secured?: boolean
} = {}): CanvasNode {
  const operation = {
    ...(secured ? { security: [{ bearer: [] }] } : {}),
    responses: success ? { '200': { description: 'OK' } } : {},
  }
  return card(id, 'endpoint', {
    method: 'GET',
    path: '/v1/payments',
    status: 'active',
    operation: JSON.stringify(operation),
  }, { x: 320, y: 0 })
}

function securityCard(): CanvasNode {
  return card('security', 'security_scheme', {
    name: 'Bearer',
    type: 'http',
    scheme: 'bearer',
    definition: '{"type":"http","scheme":"bearer"}',
  }, { x: 0, y: 300 })
}

function apiCanvas(nodes: CanvasNode[]): JsonCanvas {
  return {
    nodes,
    edges: [],
    app: { profile: 'api', profileVersion: 1 },
  }
}

const apiCases: ReadinessCase[] = [
  {
    name: 'empty API canvas is not ready',
    canvas: apiCanvas([]),
    ready: false,
    items: { 'api-card': false, endpoints: false, 'success-responses': true, security: true, errors: true },
  },
  {
    name: 'an API card without a version leaves the API card unfinished',
    canvas: apiCanvas([apiCard({ title: 'Payments', version: '' }), endpointNode()]),
    ready: false,
    items: { 'api-card': false },
    counts: { 'api-card': 1 },
  },
  {
    name: 'an endpoint completes the structural endpoint check',
    canvas: apiCanvas([apiCard(), endpointNode()]),
    ready: true,
    items: { endpoints: true },
    counts: { endpoints: 0 },
  },
  {
    name: 'an endpoint without a success response leaves responses unfinished',
    canvas: apiCanvas([apiCard(), endpointNode({ success: false })]),
    ready: false,
    items: { 'success-responses': false },
    counts: { 'success-responses': 1 },
  },
  {
    name: 'an endpoint without security leaves security unfinished when a Security card exists',
    canvas: apiCanvas([apiCard(), endpointNode(), securityCard()]),
    ready: false,
    items: { security: false },
    counts: { security: 1 },
  },
  {
    name: 'an endpoint with security is done when a Security card exists',
    canvas: apiCanvas([apiCard(), endpointNode({ secured: true }), securityCard()]),
    ready: true,
    items: { security: true },
  },
  {
    name: 'an error leaves the API error check unfinished',
    canvas: apiCanvas([apiCard(), endpointNode()]),
    issues: [{ code: 'operation_invalid', severity: 'error', message: 'Broken operation.' }],
    ready: false,
    items: { errors: false },
    counts: { errors: 1 },
  },
  {
    name: 'an API card with an endpoint and success response is ready',
    canvas: apiCanvas([apiCard(), endpointNode()]),
    ready: true,
    items: { 'api-card': true, endpoints: true, 'success-responses': true, security: true, errors: true },
  },
]

function tableNode({
  id = 'table-orders',
  primaryKey = true,
}: {
  id?: string
  primaryKey?: boolean
} = {}): CanvasNode {
  return card(id, 'table', {
    name: 'orders',
    schema: 'public',
    status: 'active',
    definition: stringifyTableDefinition({
      columns: [{ name: 'id', type: 'uuid', nullable: false }],
      ...(primaryKey ? { primaryKey: { columns: ['id'] } } : {}),
      uniques: [],
      checks: [],
      foreignKeys: [],
      indexes: [],
    }),
  })
}

function databaseCanvas(
  nodes: CanvasNode[],
  target: 'postgres' | 'sqlite' | null = 'postgres',
): JsonCanvas {
  return {
    nodes,
    edges: [],
    app: {
      profile: 'database',
      profileVersion: 2,
      ...(target ? { target } : {}),
    },
  }
}

const databaseCases: ReadinessCase[] = [
  {
    name: 'empty Database canvas is not ready',
    canvas: databaseCanvas([], null),
    ready: false,
    items: { target: false, tables: false, 'primary-keys': true, errors: true },
  },
  {
    name: 'a target completes the target check',
    canvas: databaseCanvas([tableNode()], 'postgres'),
    ready: true,
    items: { target: true },
    counts: { target: 0 },
  },
  {
    name: 'a table completes the structural table check',
    canvas: databaseCanvas([tableNode()]),
    ready: true,
    items: { tables: true },
    counts: { tables: 0 },
  },
  {
    name: 'a table without a primary key leaves keys unfinished',
    canvas: databaseCanvas([tableNode({ primaryKey: false })]),
    ready: false,
    items: { 'primary-keys': false },
    counts: { 'primary-keys': 1 },
  },
  {
    name: 'an error leaves the target error check unfinished',
    canvas: databaseCanvas([tableNode()]),
    issues: [{ code: 'sqlite_name_collision', severity: 'error', message: 'Two tables collide.' }],
    ready: false,
    items: { errors: false },
    counts: { errors: 1 },
  },
  {
    name: 'a target and a table with a primary key are ready',
    canvas: databaseCanvas([tableNode()]),
    ready: true,
    items: { target: true, tables: true, 'primary-keys': true, errors: true },
  },
]

describe('design readiness', () => {
  it.each(systemsCases)('Systems: $name', (item) => {
    expectReadiness(item, evaluate(item, SYSTEMS_PROFILE))
  })

  it.each(apiCases)('API: $name', (item) => {
    const extra = item.canvas.app?.profile === 'api' ? validateApiDesign(item.canvas) : []
    expectReadiness(item, evaluate(item, API_PROFILE, extra))
  })

  it.each(databaseCases)('Database: $name', (item) => {
    expectReadiness(item, evaluate(item, DATABASE_PROFILE))
  })

  it('reports no checklist for a profile without Review', () => {
    const canvas: JsonCanvas = { nodes: [], edges: [] }
    expect(designReadiness(canvas, { ...SYSTEMS_PROFILE, id: 'raw' }, [])).toEqual({ ready: true, items: [] })
  })
})
