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
  return resourceBlock(output, 'aws_lambda_function', name)
}

function resourceBlock(output: string, type: string, name: string): string {
  const start = output.indexOf(`resource "${type}" "${name}" {`)
  expect(start).toBeGreaterThanOrEqual(0)
  const end = output.indexOf('\n}\n', start)
  return output.slice(start, end)
}

function variableBlock(output: string, name: string): string {
  const start = output.indexOf(`variable "${name}" {`)
  expect(start).toBeGreaterThanOrEqual(0)
  const end = output.indexOf('\n}\n', start)
  return output.slice(start, end)
}

function outputBlock(output: string, name: string): string {
  const start = output.indexOf(`output "${name}" {`)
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

function jobsCanvas(): JsonCanvas {
  return {
    nodes: [
      system('ecs-job', 'job', 'Nightly Job', { schedule: 'rate(1 day)' }),
      system('lambda-job', 'job', 'Report Job', { runsOn: 'lambda', schedule: 'cron(0 3 * * ? *)' }),
      system('database', 'database', 'Orders DB'),
    ],
    edges: [edge('lambda-database', 'lambda-job', 'database')],
  }
}

function apiCanvas(): JsonCanvas {
  return {
    nodes: [
      system('ecs-api', 'api', 'Checkout API'),
      system('lambda-api', 'api', 'Public API', { runsOn: 'lambda' }),
      system('billing', 'service', 'Billing Service'),
      system('idle', 'service', 'Idle Service'),
      system('orders', 'service', 'Orders Service'),
    ],
    edges: [edge('orders-billing', 'orders', 'billing')],
  }
}

describe('Terraform export', () => {
  it('writes the hand-checked payments platform main.tf', () => {
    expect(exportTerraform(smallCanvas(), { title: 'Payments platform' }))
      .toBe(expected('payments-platform-small.tf'))
  })

  it('uses the canvas title as the default name prefix for every generated name', () => {
    const output = exportTerraform(smallCanvas(), { title: 'Payments platform' })
    const prefix = variableBlock(output, 'name_prefix')

    expect(prefix).toMatch(/default\s+= "payments-platform"/)
    expect(prefix).toMatch(/condition\s+= can\(regex\("\^\[a-z\]\[a-z0-9-\]\{0,19\}\$", var\.name_prefix\)\)/)
    expect(output).not.toContain('canvas-')
    expect(resourceBlock(output, 'aws_ecs_cluster', 'main')).toMatch(/name\s+= var\.name_prefix/)
    expect(output).toContain('name                 = "${var.name_prefix}/checkout-api"')
    const roleNames = [...output.matchAll(/resource "aws_iam_role" "[^"]+" \{\n\s{2}name = "([^"]+)"/g)]
      .map((match) => match[1] ?? '')
    expect(roleNames.length).toBeGreaterThan(0)
    for (const name of roleNames) expect(name).toMatch(/^\$\{var\.name_prefix\}-/)
  })

  it('lists exactly the variables without a default in the inputs header', () => {
    const output = exportTerraform(smallCanvas(), { title: 'Payments platform' })
    const header = output.slice(0, output.indexOf('\n\n'))
    const listed = header
      .split('\n')
      .slice(1)
      .map((line) => line.replace(/^#\s*/, '').trim())
      .filter(Boolean)
    const required = [...output.matchAll(/^variable "([^"]+)" \{\n([\s\S]*?)^\}/gm)]
      .filter((match) => !/^\s+default\s+=/m.test(match[2] ?? ''))
      .map((match) => match[1] ?? '')

    expect(header.startsWith('# Set these before terraform apply:\n')).toBe(true)
    expect(listed.sort()).toEqual(required.sort())
  })

  it('defaults an external URL from the card when it is http(s) and lists only the others', () => {
    const output = exportTerraform({
      nodes: [
        system('caller', 'service', 'Checkout API'),
        system('stripe', 'external', 'Stripe', { url: ' https://api.stripe.com ' }),
        system('legacy', 'external', 'Legacy', { url: 'ftp://legacy.example.com' }),
      ],
      edges: [
        edge('stripe-line', 'caller', 'stripe'),
        edge('legacy-line', 'caller', 'legacy'),
      ],
    }, { title: 'Payments platform' })
    const header = output.slice(0, output.indexOf('\n\n')).split('\n')
    const variable = variableBlock(output, 'stripe_url')

    expect(variable).toMatch(/default\s+= "https:\/\/api\.stripe\.com"/)
    expect(variableBlock(output, 'legacy_url')).not.toMatch(/default\s+=/)
    expect(header).toContain('#   legacy_url')
    expect(header).not.toContain('#   stripe_url')
  })

  const apiCanvasChecks: Array<{ name: string; check: (output: string) => void }> = [
    {
      name: 'a namespace and one Cloud Map service for only the called ECS service',
      check: (output) => {
        expect([...output.matchAll(/resource "aws_service_discovery_private_dns_namespace" "main"/g)])
          .toHaveLength(1)
        expect(resourceBlock(output, 'aws_service_discovery_private_dns_namespace', 'main'))
          .toMatch(/name\s+= "\$\{var\.name_prefix\}\.internal"/)
        expect([...output.matchAll(/resource "aws_service_discovery_service"/g)]).toHaveLength(1)
        expect(output).toContain('resource "aws_service_discovery_service" "billing_service"')
        expect(output).not.toContain('resource "aws_service_discovery_service" "idle_service"')
        expect(resourceBlock(output, 'aws_service_discovery_service', 'billing_service'))
          .toMatch(/name\s+= "billing-service"/)
      },
    },
    {
      name: 'service registries and a Cloud Map B_URL only for the called ECS service',
      check: (output) => {
        const billing = resourceBlock(output, 'aws_ecs_service', 'billing_service')
        expect(billing).toContain('service_registries {')
        expect(billing).toMatch(/registry_arn\s+= aws_service_discovery_service\.billing_service\.arn/)
        expect(billing).not.toContain('container_name')
        expect(billing).not.toContain('container_port')
        expect(resourceBlock(output, 'aws_ecs_service', 'idle_service')).not.toContain('service_registries')
        expect(resourceBlock(output, 'aws_ecs_service', 'orders_service')).not.toContain('service_registries')
        expect(resourceBlock(output, 'aws_ecs_task_definition', 'orders_service')).toContain(
          '"http://${aws_service_discovery_service.billing_service.name}.${aws_service_discovery_private_dns_namespace.main.name}:8080"',
        )
      },
    },
    {
      name: 'an ALB with a load balancer security group and a target group',
      check: (output) => {
        const alb = resourceBlock(output, 'aws_lb', 'checkout_api_alb')
        expect(alb).toMatch(/load_balancer_type\s+= "application"/)
        expect(alb).toMatch(/drop_invalid_header_fields\s+= true/)
        expect(alb).toMatch(/subnets\s+= var\.public_subnet_ids/)
        expect(alb).toMatch(/security_groups\s+= \[aws_security_group\.checkout_api_alb\.id\]/)
        expect(alb).not.toMatch(/^\s+name\s+=/m)
        expect(alb).toContain('Name = "${var.name_prefix}-checkout-api"')
        const securityGroup = resourceBlock(output, 'aws_security_group', 'checkout_api_alb')
        expect(securityGroup).toMatch(/name\s+= "\$\{var\.name_prefix\}-checkout-api-alb"/)
        expect(securityGroup).toMatch(/from_port\s+= 443/)
        expect(securityGroup).toMatch(/from_port\s+= 80/)
        expect(securityGroup).toContain('cidr_blocks = ["0.0.0.0/0"]')
        const targetGroup = resourceBlock(output, 'aws_lb_target_group', 'checkout_api_tg')
        expect(targetGroup).toMatch(/port\s+= 8080/)
        expect(targetGroup).toMatch(/target_type\s+= "ip"/)
        expect(targetGroup).toMatch(/path\s+= var\.checkout_api_health_check_path/)
        expect(targetGroup).toMatch(/matcher\s+= "200-399"/)
        expect(targetGroup).not.toMatch(/^\s+name\s+=/m)
        expect(targetGroup).toContain('Name = "${var.name_prefix}-checkout-api-tg"')
      },
    },
    {
      name: 'HTTPS and HTTP redirect listeners',
      check: (output) => {
        const https = resourceBlock(output, 'aws_lb_listener', 'checkout_api_https')
        expect(https).toMatch(/port\s+= 443/)
        expect(https).toMatch(/protocol\s+= "HTTPS"/)
        expect(https).toMatch(/ssl_policy\s+= "ELBSecurityPolicy-TLS13-1-2-2021-06"/)
        expect(https).toMatch(/certificate_arn\s+= var\.checkout_api_certificate_arn/)
        expect(https).toMatch(/target_group_arn\s+= aws_lb_target_group\.checkout_api_tg\.arn/)
        const http = resourceBlock(output, 'aws_lb_listener', 'checkout_api_http')
        expect(http).toMatch(/port\s+= 80/)
        expect(http).toMatch(/protocol\s+= "HTTP"/)
        expect(http).toMatch(/status_code\s+= "HTTP_301"/)
      },
    },
    {
      name: 'load balancer wiring and ingress on the ECS API service',
      check: (output) => {
        const service = resourceBlock(output, 'aws_ecs_service', 'checkout_api')
        expect(service).toContain('load_balancer {')
        expect(service).toMatch(/target_group_arn\s+= aws_lb_target_group\.checkout_api_tg\.arn/)
        expect(service).toMatch(/container_name\s+= "checkout_api"/)
        expect(service).toMatch(/container_port\s+= 8080/)
        expect(service).toMatch(/health_check_grace_period_seconds\s+= 60/)
        expect(service).toMatch(/depends_on\s+= \[aws_lb_listener\.checkout_api_https\]/)
        const ingress = resourceBlock(output, 'aws_vpc_security_group_ingress_rule', 'checkout_api_from_alb')
        expect(ingress).toMatch(/security_group_id\s+= aws_security_group\.checkout_api\.id/)
        expect(ingress).toMatch(/referenced_security_group_id\s+= aws_security_group\.checkout_api_alb\.id/)
        expect(ingress).toMatch(/from_port\s+= 8080/)
      },
    },
    {
      name: 'an API Gateway HTTP API for the Lambda API',
      check: (output) => {
        const api = resourceBlock(output, 'aws_apigatewayv2_api', 'public_api')
        expect(api).toMatch(/name\s+= "\$\{var\.name_prefix\}-public-api"/)
        expect(api).toMatch(/protocol_type\s+= "HTTP"/)
        const integration = resourceBlock(output, 'aws_apigatewayv2_integration', 'public_api')
        expect(integration).toMatch(/integration_type\s+= "AWS_PROXY"/)
        expect(integration).toMatch(/integration_uri\s+= aws_lambda_function\.public_api\.invoke_arn/)
        expect(integration).toMatch(/payload_format_version\s+= "2.0"/)
        const route = resourceBlock(output, 'aws_apigatewayv2_route', 'public_api')
        expect(route).toMatch(/route_key\s+= "\$default"/)
        expect(route).toContain('target    = "integrations/${aws_apigatewayv2_integration.public_api.id}"')
        const stage = resourceBlock(output, 'aws_apigatewayv2_stage', 'public_api')
        expect(stage).toMatch(/name\s+= "\$default"/)
        expect(stage).toMatch(/auto_deploy\s+= true/)
        expect(stage).toMatch(/destination_arn\s+= aws_cloudwatch_log_group\.public_api_access\.arn/)
        const logFormat: Array<[string, string]> = [
          ['requestId', '$context.requestId'],
          ['ip', '$context.identity.sourceIp'],
          ['requestTime', '$context.requestTime'],
          ['httpMethod', '$context.httpMethod'],
          ['routeKey', '$context.routeKey'],
          ['status', '$context.status'],
          ['protocol', '$context.protocol'],
          ['responseLength', '$context.responseLength'],
          ['integrationErrorMessage', '$context.integrationErrorMessage'],
        ]
        for (const [key, value] of logFormat) {
          expect(stage).toMatch(new RegExp(`${key}\\s+= "${value.replaceAll('$', '\\$')}"`))
        }
        expect(stage).toMatch(/throttling_burst_limit\s+= 100/)
        expect(stage).toMatch(/throttling_rate_limit\s+= 50/)
        const logGroup = resourceBlock(output, 'aws_cloudwatch_log_group', 'public_api_access')
        expect(logGroup).toContain('name              = "/aws/apigateway/${var.name_prefix}-public-api"')
        expect(logGroup).toMatch(/retention_in_days\s+= 14/)
        const permission = resourceBlock(output, 'aws_lambda_permission', 'public_api_api')
        expect(permission).toMatch(/principal\s+= "apigateway\.amazonaws\.com"/)
        expect(permission).toContain('source_arn    = "${aws_apigatewayv2_api.public_api.execution_arn}/*/*"')
      },
    },
    {
      name: 'public subnets only for an ECS API and both URL outputs',
      check: (output) => {
        expect(variableBlock(output, 'public_subnet_ids')).toMatch(/type\s+= list\(string\)/)
        const lambdaOnly = exportTerraform({
          nodes: [system('lambda-api', 'api', 'Public API', { runsOn: 'lambda' })],
          edges: [],
        }, { title: 'Payments platform' })
        expect(lambdaOnly).not.toContain('variable "public_subnet_ids"')
        expect(variableBlock(output, 'checkout_api_certificate_arn')).not.toMatch(/default\s+=/)
        expect(variableBlock(output, 'checkout_api_health_check_path')).toMatch(/default\s+= "\/health"/)
        expect(outputBlock(output, 'checkout_api_url'))
          .toContain('value       = "https://${aws_lb.checkout_api_alb.dns_name}"')
        expect(outputBlock(output, 'public_api_url'))
          .toContain('value       = aws_apigatewayv2_stage.public_api.invoke_url')
      },
    },
  ]

  it.each(apiCanvasChecks)('writes $name', ({ check }) => {
    check(exportTerraform(apiCanvas(), { title: 'Payments platform' }))
  })

  const jobCases: Array<{
    name: string
    dashed: string
    runtime: string
    targetArn: string
    policy: Array<[string, string[]]>
    inVpc: boolean
  }> = [
    {
      name: 'nightly_job',
      dashed: 'nightly-job',
      runtime: 'ECS',
      targetArn: 'aws_ecs_cluster.main.arn',
      policy: [
        ['ecs:RunTask', ['"${aws_ecs_task_definition.nightly_job.arn_without_revision}:*"']],
        ['iam:PassRole', ['aws_iam_role.nightly_job_task.arn', 'aws_iam_role.task_execution.arn']],
      ],
      inVpc: false,
    },
    {
      name: 'report_job',
      dashed: 'report-job',
      runtime: 'Lambda',
      targetArn: 'aws_lambda_function.report_job.arn',
      policy: [
        ['lambda:InvokeFunction', ['aws_lambda_function.report_job.arn']],
      ],
      inVpc: true,
    },
  ]

  it.each(jobCases)('writes a scheduler schedule and least-privilege role for a $runtime job', ({
    name,
    dashed,
    targetArn,
    policy,
    inVpc,
  }) => {
    const output = exportTerraform(jobsCanvas(), { title: 'Payments platform' })
    const schedule = resourceBlock(output, 'aws_scheduler_schedule', name)
    expect(schedule).toMatch(new RegExp(`name\\s+= "\\$\\{var\\.name_prefix\\}-${dashed}"`))
    expect(schedule).toMatch(new RegExp(`schedule_expression\\s+= var\\.${name}_schedule`))
    expect(schedule).toMatch(/flexible_time_window \{/)
    expect(schedule).toMatch(/mode\s+= "OFF"/)
    expect(schedule).toMatch(new RegExp(`arn\\s+= ${targetArn.replaceAll('.', '\\.')}`))
    expect(schedule).toMatch(new RegExp(`role_arn\\s+= aws_iam_role\\.${name}_schedule\\.arn`))
    // aws_scheduler_schedule has no tags argument; terraform validate rejects it.
    expect(schedule).not.toMatch(/^\s*tags\s*=/m)

    const role = resourceBlock(output, 'aws_iam_role', `${name}_schedule`)
    expect(role).toMatch(new RegExp(`name\\s+= "\\$\\{var\\.name_prefix\\}-${dashed}-schedule"`))
    expect(role).toContain('scheduler.amazonaws.com')
    const policyBlock = resourceBlock(output, 'aws_iam_role_policy', `${name}_schedule`)
    expect(policyBlock).toMatch(new RegExp(`role\\s+= aws_iam_role\\.${name}_schedule\\.id`))
    for (const [action, resources] of policy) {
      expect(policyBlock).toContain(`"${action}"`)
      for (const resource of resources) expect(policyBlock).toContain(resource)
    }
    expect(variableBlock(output, `${name}_schedule`))
      .toMatch(new RegExp(`default\\s+= "${name === 'nightly_job' ? 'rate\\(1 day\\)' : 'cron\\(0 3 \\* \\* \\? \\*\\)'}"`))
    expect(output).not.toContain(`resource "aws_ecs_service" "${name}"`)

    if (name === 'nightly_job') {
      expect(schedule).toMatch(/task_definition_arn\s+= aws_ecs_task_definition\.nightly_job\.arn/)
      expect(schedule).toMatch(/launch_type\s+= "FARGATE"/)
      expect(schedule).toMatch(/subnets\s+= var\.private_subnet_ids/)
      expect(schedule).toMatch(/security_groups\s+= \[aws_security_group\.nightly_job\.id\]/)
      expect(schedule).toMatch(/assign_public_ip\s+= false/)
      expect(resourceBlock(output, 'aws_ecs_task_definition', 'nightly_job')).not.toContain('portMappings')
    } else {
      expect(schedule).not.toContain('ecs_parameters')
      expect(policyBlock).not.toContain('ecs:RunTask')
      expect(policyBlock).not.toContain('iam:PassRole')
    }

    if (inVpc) expect(functionBlock(output, name)).toContain('vpc_config {')
    else expect(output).not.toContain(`resource "aws_lambda_function" "${name}"`)
  })

  it('creates the ECS cluster for an ECS job alone and lists an invalid schedule as an input', () => {
    const valid = exportTerraform({
      nodes: [system('job', 'job', 'Job', { schedule: 'rate(1 day)' })],
      edges: [],
    }, { title: 'Jobs' })
    const validHeader = valid.slice(0, valid.indexOf('\n\n')).split('\n')
    expect(valid).toContain('resource "aws_ecs_cluster" "main"')
    expect(valid).toContain('resource "aws_iam_role" "task_execution"')
    expect(valid).not.toContain('resource "aws_ecs_service"')
    expect(validHeader).not.toContain('#   job_schedule')

    const invalid = exportTerraform({
      nodes: [system('job', 'job', 'Job', { schedule: 'daily' })],
      edges: [],
    }, { title: 'Jobs' })
    const invalidHeader = invalid.slice(0, invalid.indexOf('\n\n')).split('\n')
    expect(variableBlock(invalid, 'job_schedule')).not.toMatch(/default\s+=/)
    expect(invalidHeader).toContain('#   job_schedule')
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
