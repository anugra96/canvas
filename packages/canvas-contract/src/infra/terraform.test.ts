import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { CanvasEdge, CanvasNode, JsonCanvas } from '../jsonCanvas'
import { exportTerraform } from './terraform'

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
  name: string,
  extra: Record<string, string> = {},
  position = { x: 0, y: 0 },
): CanvasNode {
  return textNode(id, 'system', { name, kind, ...extra }, position)
}

function edge(id: string, fromNode: string, toNode: string, relationType = 'uses'): CanvasEdge {
  return { id, fromNode, toNode, app: { relationType } } as CanvasEdge
}

function expected(name: string): string {
  return readFileSync(new URL(`./fixtures/expected/${name}`, import.meta.url), 'utf8')
}

function smallCanvas(): JsonCanvas {
  return {
    nodes: [
      system('api', 'api', 'Checkout API'),
      system('service', 'service', 'Billing Service'),
      system('database', 'database', 'Orders DB'),
      system('queue', 'queue', 'Events Queue'),
      system('worker', 'worker', 'Queue Worker'),
      system('storage', 'storage', 'Receipts Bucket'),
      system('external', 'external', 'Stripe'),
      {
        id: 'payments',
        type: 'group',
        x: 0,
        y: 0,
        width: 900,
        height: 700,
        label: 'Payments',
        app: { district: { ownerId: 'owner' }, groupMembers: ['service'] },
      } as CanvasNode,
      textNode('owner', 'actor', { name: 'Payments team', kind: 'team' }),
    ],
    edges: [
      edge('api-database', 'api', 'database'),
      edge('service-queue', 'service', 'queue'),
      edge('worker-queue', 'worker', 'queue'),
      edge('service-storage', 'service', 'storage'),
      edge('service-external', 'service', 'external'),
    ],
  }
}

describe('Terraform export', () => {
  it('writes the hand-checked payments platform main.tf', () => {
    expect(exportTerraform(smallCanvas(), { title: 'Payments platform' }))
      .toBe(expected('payments-platform-small.tf'))
  })

  it('writes Lambda image functions and SQS event source mappings', () => {
    const output = exportTerraform({
      nodes: [
        system('worker', 'worker', 'Queue Worker', { runsOn: 'lambda' }),
        system('queue', 'queue', 'Events Queue'),
      ],
      edges: [edge('worker-queue', 'worker', 'queue')],
    }, { title: 'Jobs' })

    expect(output).toContain('resource "aws_lambda_function" "queue_worker"')
    expect(output).toContain('package_type  = "Image"')
    expect(output).toContain('image_uri     = var.queue_worker_image')
    expect(output).toContain('resource "aws_lambda_event_source_mapping" "queue_worker_events_queue"')
    expect(output).toContain('event_source_arn = aws_sqs_queue.events_queue.arn')
    expect(output).toContain('function_name    = aws_lambda_function.queue_worker.arn')
  })
})
