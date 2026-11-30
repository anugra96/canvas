import { describe, expect, it } from 'vitest'

import { getEntityMeta } from '../ontology'
import { addApiResource } from './addResource'
import type { ApiResourceOperation } from './addResource'

function field(node: { app?: { fields?: Record<string, unknown> } }, key: string): string {
  const value = node.app?.fields?.[key]
  return value == null ? '' : String(value)
}

const cases: Array<{
  name: string
  operations?: ApiResourceOperation[]
  endpoints: string[]
  schemas: string[]
}> = [
  {
    name: 'all operations by default keep the five endpoints and four schemas',
    endpoints: [
      'GET /tasks',
      'POST /tasks',
      'GET /tasks/{task_id}',
      'PATCH /tasks/{task_id}',
      'DELETE /tasks/{task_id}',
    ],
    schemas: ['Task', 'TaskList', 'TaskCreate', 'TaskUpdate'],
  },
  {
    name: 'list needs the model and list schemas',
    operations: ['list'],
    endpoints: ['GET /tasks'],
    schemas: ['Task', 'TaskList'],
  },
  {
    name: 'get needs only the model schema',
    operations: ['get'],
    endpoints: ['GET /tasks/{task_id}'],
    schemas: ['Task'],
  },
  {
    name: 'create needs the model and create schemas',
    operations: ['create'],
    endpoints: ['POST /tasks'],
    schemas: ['Task', 'TaskCreate'],
  },
  {
    name: 'update needs the model and update schemas',
    operations: ['update'],
    endpoints: ['PATCH /tasks/{task_id}'],
    schemas: ['Task', 'TaskUpdate'],
  },
  {
    name: 'delete needs no schema',
    operations: ['delete'],
    endpoints: ['DELETE /tasks/{task_id}'],
    schemas: [],
  },
  {
    name: 'the default list, get, and create selection needs three and three',
    operations: ['list', 'get', 'create'],
    endpoints: ['GET /tasks', 'GET /tasks/{task_id}', 'POST /tasks'],
    schemas: ['Task', 'TaskList', 'TaskCreate'],
  },
  {
    name: 'shared schemas are created once',
    operations: ['get', 'delete'],
    endpoints: ['GET /tasks/{task_id}', 'DELETE /tasks/{task_id}'],
    schemas: ['Task'],
  },
]

describe('API resource scaffold planner', () => {
  it.each(cases)('$name', ({ operations, endpoints, schemas }) => {
    const result = addApiResource({ nodes: [], edges: [] }, {
      singular: 'task',
      plural: 'tasks',
      pathPrefix: '',
      idParameter: 'task_id',
      ...(operations ? { operations } : {}),
    })

    expect(result.errors).toEqual([])
    const createdEndpoints = result.nodes
      .filter((node) => getEntityMeta(node)?.entityType === 'endpoint')
      .map((node) => `${field(node, 'method')} ${field(node, 'path')}`)
      .sort()
    const createdSchemas = result.nodes
      .filter((node) => getEntityMeta(node)?.entityType === 'schema')
      .map((node) => field(node, 'name'))
      .sort()
    expect(createdEndpoints).toEqual([...endpoints].sort())
    expect(createdSchemas).toEqual([...schemas].sort())
  })

  it('refuses a resource with no operations', () => {
    const result = addApiResource({ nodes: [], edges: [] }, {
      singular: 'task',
      plural: 'tasks',
      pathPrefix: '',
      idParameter: 'task_id',
      operations: [],
    })

    expect(result.nodes).toEqual([])
    expect(result.errors).toEqual(['Choose at least one operation.'])
  })
})
