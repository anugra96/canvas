import { describe, expect, it } from 'vitest'

import type { CanvasEdge, CanvasNode, JsonCanvas } from '../jsonCanvas'
import {
  buildDeploymentPlan,
  deploymentNamePrefix,
  normalizeDeploymentName,
  type DeploymentPlan,
  type DeploymentPlanOptions,
} from './plan'

function textNode(
  id: string,
  entityType: string,
  fields: Record<string, string>,
  position = { x: 0, y: 0 },
): CanvasNode {
  return {
    id,
    type: 'text',
    x: position.x,
    y: position.y,
    width: 320,
    height: 200,
    text: id,
    app: { entityType, fields },
  } as CanvasNode
}

function system(
  id: string,
  kind: string,
  name = id,
  extra: Record<string, string> = {},
  position = { x: 0, y: 0 },
): CanvasNode {
  return textNode(id, 'system', { name, kind, ...extra }, position)
}

function edge(id: string, fromNode: string, toNode: string, relationType = 'uses'): CanvasEdge {
  return { id, fromNode, toNode, app: { relationType } } as CanvasEdge
}

function plan(canvas: JsonCanvas, options: DeploymentPlanOptions): DeploymentPlan {
  return buildDeploymentPlan(canvas, options)
}

const title = { title: 'Payments platform' }

describe('deployment resource mapping', () => {
  const cases: Array<{
    kind: string
    runsOn?: string
    type?: string
    runtime?: string
    issue?: string
  }> = [
    { kind: 'service', type: 'container', runtime: 'ecs_fargate' },
    { kind: 'api', type: 'container', runtime: 'ecs_fargate' },
    { kind: 'worker', type: 'container', runtime: 'ecs_fargate' },
    { kind: 'service', runsOn: 'lambda', type: 'lambda', runtime: 'lambda' },
    { kind: 'api', runsOn: 'lambda', type: 'lambda', runtime: 'lambda' },
    { kind: 'worker', runsOn: 'lambda', type: 'lambda', runtime: 'lambda' },
    { kind: 'database', type: 'database' },
    { kind: 'queue', type: 'queue', issue: 'aws_queue_no_consumer' },
    { kind: 'storage', type: 'storage' },
    { kind: 'external', type: 'external' },
    { kind: 'job', type: 'container', runtime: 'ecs_fargate', issue: 'aws_schedule_invalid' },
    { kind: 'job', runsOn: 'lambda', type: 'lambda', runtime: 'lambda', issue: 'aws_schedule_invalid' },
    { kind: 'cli' },
  ]

  it.each(cases)('maps $kind runs on $runsOn', ({ kind, runsOn, type, runtime, issue }) => {
    const result = plan({
      nodes: [system('card', kind, 'Orders', runsOn ? { runsOn } : {})],
      edges: [],
    }, title)

    if (type) {
      expect(result.resources).toHaveLength(1)
      expect(result.resources[0]).toMatchObject({
        nodeId: 'card',
        kind,
        name: 'orders',
        cardName: 'Orders',
        type,
        ...(runtime ? { runtime } : {}),
      })
    } else {
      expect(result.resources).toEqual([])
    }
    if (issue) expect(result.issues.map((entry) => entry.code)).toContain(issue)
    else expect(result.issues).toEqual([])
  })

  it('uses the runtime default when runsOn is blank or unknown', () => {
    const result = plan({
      nodes: [
        system('blank', 'service', 'Blank', { runsOn: '' }),
        system('unknown', 'worker', 'Unknown', { runsOn: 'kubernetes' }),
      ],
      edges: [],
    }, title)

    expect(result.resources.map((resource) => [resource.name, resource.type, resource.runtime])).toEqual([
      ['blank', 'container', 'ecs_fargate'],
      ['unknown', 'container', 'ecs_fargate'],
    ])
  })

  it('adds the owning group Actor name as the team', () => {
    const result = plan({
      nodes: [
        {
          id: 'group',
          type: 'group',
          x: 0,
          y: 0,
          width: 600,
          height: 400,
          label: 'Payments',
          app: { district: { ownerId: 'owner' }, groupMembers: ['service'] },
        } as CanvasNode,
        textNode('owner', 'actor', { name: 'Payments team', kind: 'team' }, { x: 20, y: 20 }),
        system('service', 'service', 'Billing', {}, { x: 40, y: 40 }),
      ],
      edges: [],
    }, title)

    expect(result.resources[0]).toMatchObject({ name: 'billing', team: 'Payments team' })
  })
})

describe('deployment wiring from uses lines', () => {
  const cases: Array<{
    name: string
    fromKind: string
    fromRunsOn?: string
    toKind: string
    toRunsOn?: string
    toName: string
    wiring: Record<string, unknown>
  }> = [
    {
      name: 'database',
      fromKind: 'api',
      toKind: 'database',
      toName: 'Orders DB',
      wiring: { type: 'database', env: ['ORDERS_DB_HOST', 'ORDERS_DB_SECRET_ARN'] },
    },
    {
      name: 'queue send',
      fromKind: 'service',
      toKind: 'queue',
      toName: 'Events Queue',
      wiring: { type: 'queue_send', env: ['EVENTS_QUEUE_QUEUE_URL'] },
    },
    {
      name: 'queue consume on ECS',
      fromKind: 'worker',
      toKind: 'queue',
      toName: 'Events Queue',
      wiring: { type: 'queue_consume', env: ['EVENTS_QUEUE_QUEUE_URL'], eventSourceMapping: false },
    },
    {
      name: 'queue send from a job',
      fromKind: 'job',
      toKind: 'queue',
      toName: 'Events Queue',
      wiring: { type: 'queue_send', env: ['EVENTS_QUEUE_QUEUE_URL'] },
    },
    {
      name: 'queue consume on Lambda',
      fromKind: 'worker',
      fromRunsOn: 'lambda',
      toKind: 'queue',
      toName: 'Events Queue',
      wiring: { type: 'queue_consume', env: ['EVENTS_QUEUE_QUEUE_URL'], eventSourceMapping: true },
    },
    {
      name: 'storage',
      fromKind: 'service',
      toKind: 'storage',
      toName: 'Receipts Bucket',
      wiring: { type: 'storage', env: ['RECEIPTS_BUCKET_BUCKET'] },
    },
    {
      name: 'api target',
      fromKind: 'service',
      toKind: 'api',
      toName: 'Public API',
      wiring: { type: 'service', env: ['PUBLIC_API_URL'], port: 8080 },
    },
    {
      name: 'service target',
      fromKind: 'service',
      toKind: 'service',
      toName: 'Billing Service',
      wiring: { type: 'service', env: ['BILLING_SERVICE_URL'], port: 8080 },
    },
    {
      name: 'Lambda service target from a container',
      fromKind: 'service',
      toKind: 'service',
      toRunsOn: 'lambda',
      toName: 'Billing Service',
      wiring: { type: 'invoke', env: ['BILLING_SERVICE_FUNCTION_NAME'] },
    },
    {
      name: 'Lambda service target from a Lambda',
      fromKind: 'service',
      fromRunsOn: 'lambda',
      toKind: 'service',
      toRunsOn: 'lambda',
      toName: 'Billing Service',
      wiring: { type: 'invoke', env: ['BILLING_SERVICE_FUNCTION_NAME'] },
    },
    {
      name: 'external target',
      fromKind: 'service',
      toKind: 'external',
      toName: 'Stripe',
      wiring: { type: 'external', env: ['STRIPE_URL'] },
    },
  ]

  it.each(cases)('wires $name', ({ fromKind, fromRunsOn, toKind, toRunsOn, toName, wiring }) => {
    const result = plan({
      nodes: [
        system('from', fromKind, 'Caller', fromRunsOn ? { runsOn: fromRunsOn } : {}),
        system('to', toKind, toName, toRunsOn ? { runsOn: toRunsOn } : {}),
      ],
      edges: [edge('uses', 'from', 'to')],
    }, title)

    expect(result.wiring).toHaveLength(1)
    expect(result.wiring[0]).toMatchObject({ from: 'caller', to: normalizeDeploymentName(toName), ...wiring })
  })

  it.each(['produces', 'defines', 'relates_to'])('creates no wiring for %s lines', (relationType) => {
    const result = plan({
      nodes: [
        system('from', 'service', 'Caller'),
        system('to', 'database', 'Orders DB'),
      ],
      edges: [edge('line', 'from', 'to', relationType)],
    }, title)

    expect(result.wiring).toEqual([])
  })

  it('creates no wiring into job or cli cards', () => {
    const result = plan({
      nodes: [
        system('from', 'service', 'Caller'),
        system('job', 'job', 'Nightly job'),
        system('cli', 'cli', 'Admin CLI'),
      ],
      edges: [
        edge('job-line', 'from', 'job'),
        edge('cli-line', 'from', 'cli'),
      ],
    }, title)

    expect(result.wiring).toEqual([])
  })

  it('keeps one wiring entry for duplicate uses lines', () => {
    const result = plan({
      nodes: [
        system('from', 'service', 'Caller'),
        system('to', 'database', 'Orders DB'),
      ],
      edges: [
        edge('one', 'from', 'to'),
        edge('two', 'from', 'to'),
      ],
    }, title)

    expect(result.wiring).toHaveLength(1)
  })
})

describe('deployment name prefix', () => {
  const cases: Array<[string, string]> = [
    ['Payments platform', 'payments-platform'],
    ['Payments & Billing!', 'payments-billing'],
    ['123 Service', 'canvas-123-service'],
    ['A very long canvas title that keeps going', 'a-very-long-canvas-t'],
    ['   ', 'canvas'],
  ]

  it.each(cases)('turns %j into %j', (title, expected) => {
    expect(deploymentNamePrefix(title)).toBe(expected)
  })
})

describe('deployment plan issues', () => {
  it('warns when a queue has no worker consumer', () => {
    const result = plan({
      nodes: [system('queue', 'queue', 'Events Queue')],
      edges: [],
    }, title)

    expect(result.issues).toContainEqual(expect.objectContaining({
      code: 'aws_queue_no_consumer',
      severity: 'warning',
      nodeId: 'queue',
    }))
  })

  it('does not warn when a worker consumes the queue', () => {
    const result = plan({
      nodes: [
        system('worker', 'worker', 'Queue Worker'),
        system('queue', 'queue', 'Events Queue'),
      ],
      edges: [edge('uses', 'worker', 'queue')],
    }, title)

    expect(result.issues.map((issue) => issue.code)).not.toContain('aws_queue_no_consumer')
  })

  it('does not warn when another system calls an ECS service', () => {
    const result = plan({
      nodes: [
        system('caller', 'service', 'Caller'),
        system('called', 'service', 'Billing Service'),
        system('idle', 'service', 'Idle Service'),
      ],
      edges: [edge('billing', 'caller', 'called')],
    }, title)

    expect(result.issues).toEqual([])
  })

  it('does not warn for an api card because the export adds public entry', () => {
    const result = plan({
      nodes: [
        system('api', 'api', 'Public API'),
        system('lambda-api', 'api', 'Lambda API', { runsOn: 'lambda' }),
      ],
      edges: [],
    }, title)

    expect(result.issues).toEqual([])
  })

  it('reports a name collision as an error and leaves both cards out', () => {
    const result = plan({
      nodes: [
        system('first', 'service', 'Payments API'),
        system('second', 'service', 'payments-api'),
        system('keep', 'service', 'Web'),
      ],
      edges: [],
    }, title)

    expect(result.resources.map((resource) => resource.name)).toEqual(['web'])
    const collisions = result.issues.filter((issue) => issue.code === 'aws_name_collision')
    expect(collisions).toHaveLength(2)
    expect(collisions.map((issue) => issue.nodeId).sort()).toEqual(['first', 'second'])
    expect(collisions.every((issue) => issue.severity === 'error')).toBe(true)
  })

  it('warns when a linked Database canvas targets SQLite and does not deploy it', () => {
    const linked = {
      nodes: [{
        ...system('db', 'database', 'Orders DB'),
        app: {
          entityType: 'system',
          fields: { name: 'Orders DB', kind: 'database' },
          canvasLinks: [{ id: 'link', canvasId: 'db-canvas', label: 'Database canvas' }],
        },
      }],
      edges: [],
    }

    const result = plan(linked, {
      ...title,
      linkedCanvases: [{ id: 'db-canvas', profile: 'database', target: 'sqlite' }],
    })

    expect(result.resources).toEqual([])
    expect(result.issues).toContainEqual(expect.objectContaining({
      code: 'aws_database_engine',
      severity: 'warning',
      nodeId: 'db',
    }))
    expect(result.issues).toContainEqual(expect.objectContaining({
      code: 'aws_not_exported',
      severity: 'warning',
      nodeId: 'db',
    }))
  })

  it('deploys a linked Database canvas that targets PostgreSQL', () => {
    const linked = {
      nodes: [{
        ...system('db', 'database', 'Orders DB'),
        app: {
          entityType: 'system',
          fields: { name: 'Orders DB', kind: 'database' },
          canvasLinks: [{ id: 'link', canvasId: 'db-canvas', label: 'Database canvas' }],
        },
      }],
      edges: [],
    }

    const result = plan(linked, {
      ...title,
      linkedCanvases: [{ id: 'db-canvas', profile: 'database', target: 'postgres' }],
    })

    expect(result.resources).toHaveLength(1)
    expect(result.issues.map((issue) => issue.code)).not.toContain('aws_database_engine')
    expect(result.issues.map((issue) => issue.code)).not.toContain('aws_not_exported')
  })

  describe('job schedules', () => {
    const cases: Array<{ name: string; schedule?: string; invalid: boolean }> = [
      { name: 'blank', schedule: '', invalid: true },
      { name: 'plain text', schedule: 'daily', invalid: true },
      { name: 'rate', schedule: 'rate(1 day)', invalid: false },
      { name: 'cron with surrounding space', schedule: ' cron(0 3 * * ? *) ', invalid: false },
      { name: 'at', schedule: 'at(2027-01-01T00:00:00)', invalid: false },
    ]

    it.each(cases)('reports $name as invalid only when it is not a schedule', ({ schedule, invalid }) => {
      const fields: Record<string, string> = { runsOn: 'ecs_fargate' }
      if (schedule !== undefined) fields.schedule = schedule
      const result = plan({
        nodes: [system('job', 'job', 'Nightly job', fields)],
        edges: [],
      }, title)

      expect(result.resources).toHaveLength(1)
      expect(result.resources[0]).toMatchObject({ kind: 'job', type: 'container' })
      const scheduleIssues = result.issues.filter((entry) => entry.code === 'aws_schedule_invalid')
      if (invalid) {
        expect(scheduleIssues).toContainEqual(expect.objectContaining({
          severity: 'error',
          nodeId: 'job',
          fieldKey: 'schedule',
        }))
      } else {
        expect(scheduleIssues).toEqual([])
      }
    })
  })

  it('reports a card name longer than 30 characters as an error and leaves it out', () => {
    const longest = 'a'.repeat(30)
    const tooLong = 'b'.repeat(31)
    const result = plan({
      nodes: [
        system('keep', 'service', longest),
        system('drop', 'service', tooLong),
        system('other', 'service', 'Web'),
      ],
      edges: [],
    }, title)

    expect(result.resources.map((resource) => resource.name)).toEqual([longest, 'web'])
    expect(result.issues).toContainEqual(expect.objectContaining({
      code: 'aws_name_too_long',
      severity: 'error',
      nodeId: 'drop',
    }))
    expect(result.issues.some((issue) => issue.nodeId === 'keep')).toBe(false)
  })

  it('normalises names to lower snake case and does not repeat work', () => {
    expect(normalizeDeploymentName('Payments API')).toBe('payments_api')
    expect(normalizeDeploymentName('HTTPServer')).toBe('http_server')
    expect(normalizeDeploymentName('Orders.DB')).toBe('orders_db')
    expect(normalizeDeploymentName('123 Service')).toBe('r_123_service')
    expect(normalizeDeploymentName('  ')).toBe('resource')

    const canvas: JsonCanvas = {
      nodes: [
        system('api', 'api', 'Public API'),
        system('db', 'database', 'Orders DB'),
      ],
      edges: [edge('uses', 'api', 'db')],
    }
    expect(plan(canvas, title)).toEqual(plan(canvas, title))
  })
})
