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

function functionBlock(output: string, name: string): string {
  const start = output.indexOf(`resource "aws_lambda_function" "${name}" {`)
  expect(start).toBeGreaterThanOrEqual(0)
  const end = output.indexOf('\n}\n', start)
  return output.slice(start, end)
}

function networkingCanvas(): JsonCanvas {
  return {
    nodes: [
      system('lambda-db', 'service', 'Lambda DB', { runsOn: 'lambda' }),
      system('lambda-container', 'service', 'Lambda Container', { runsOn: 'lambda' }),
      system('lambda-service', 'service', 'Lambda Service', { runsOn: 'lambda' }),
      system('lambda-queue', 'worker', 'Queue Worker', { runsOn: 'lambda' }),
      system('container', 'service', 'Checkout API'),
      system('container-service', 'service', 'Billing Service'),
      system('database', 'database', 'Orders DB'),
      system('queue', 'queue', 'Events Queue'),
    ],
    edges: [
      edge('lambda-database', 'lambda-db', 'database'),
      edge('lambda-container-service', 'lambda-container', 'container-service'),
      edge('container-lambda', 'container', 'lambda-service'),
      edge('lambda-queue', 'lambda-queue', 'queue'),
    ],
  }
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

  it('wires Lambda networking, invocation, and ingress only where needed', () => {
    const output = exportTerraform(networkingCanvas(), { title: 'Networking' })
    const lambdas: Array<{
      name: string
      inVpc: boolean
    }> = [
      { name: 'lambda_db', inVpc: true },
      { name: 'lambda_container', inVpc: true },
      { name: 'lambda_service', inVpc: false },
      { name: 'queue_worker', inVpc: false },
    ]

    for (const lambda of lambdas) {
      const block = functionBlock(output, lambda.name)
      const attachment = `resource "aws_iam_role_policy_attachment" "${lambda.name}_vpc_access"`
      if (lambda.inVpc) {
        expect(block).toContain('vpc_config {')
        expect(block).toMatch(/subnet_ids\s+= var\.private_subnet_ids/)
        expect(block).toMatch(new RegExp(`security_group_ids\\s+= \\[aws_security_group\\.${lambda.name}\\.id\\]`))
        expect(output).toContain(attachment)
        expect(output).toContain('arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole')
      } else {
        expect(block).not.toContain('vpc_config')
        expect(block).not.toContain(`aws_security_group.${lambda.name}`)
        expect(output).not.toContain(attachment)
      }
    }

    expect(output).toContain('resource "aws_vpc_security_group_ingress_rule" "lambda_db_to_orders_db"')
    expect(output).toMatch(/security_group_id\s+= aws_security_group\.orders_db\.id/)
    expect(output).toMatch(/referenced_security_group_id\s+= aws_security_group\.lambda_db\.id/)
    expect(output).toMatch(/from_port\s+= 5432/)
    expect(output).toContain('resource "aws_vpc_security_group_ingress_rule" "lambda_container_to_billing_service"')
    expect(output).toMatch(/from_port\s+= 8080/)

    expect(output).toContain('resource "aws_iam_role_policy" "checkout_api_access"')
    expect(output).toMatch(/"lambda:InvokeFunction"/)
    expect(output).toMatch(/Resource\s+= \[aws_lambda_function\.lambda_service\.arn\]/)
    expect(output).toMatch(/name\s+= "LAMBDA_SERVICE_FUNCTION_NAME"/)
    expect(output).toMatch(/value\s+= aws_lambda_function\.lambda_service\.function_name/)
    expect(output).not.toContain('LAMBDA_SERVICE_URL')
    expect(output).not.toContain('aws_ecs_service.lambda_service')
  })

  it('omits the ECS cluster and task execution role without containers', () => {
    const output = exportTerraform({
      nodes: [system('lambda', 'service', 'Lambda Service', { runsOn: 'lambda' })],
      edges: [],
    }, { title: 'Lambda only' })

    expect(output).not.toContain('resource "aws_ecs_cluster"')
    expect(output).not.toContain('resource "aws_iam_role" "task_execution"')
    expect(output).not.toContain('resource "aws_iam_role_policy_attachment" "task_execution"')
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
