import type { JsonCanvas } from '../jsonCanvas'
import {
  DEPLOYMENT_CONTAINER_PORT,
  buildDeploymentPlan,
  deploymentNamePrefix,
  type DeploymentPlan,
  type DeploymentPlanOptions,
  type DeploymentResource,
  type DeploymentWiring,
} from './plan'

type HclValue =
  | { kind: 'expr'; text: string }
  | { kind: 'string'; value: string }
  | { kind: 'raw'; text: string }
  | { kind: 'object'; entries: Array<[string, HclValue]> }
  | { kind: 'list'; items: HclValue[]; inline?: boolean }
  | { kind: 'call'; name: string; argument: HclValue }

const ECS_TASK_EXECUTION_POLICY_ARN = 'arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy'
const LAMBDA_VPC_ACCESS_POLICY_ARN = 'arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole'

function expr(text: string): HclValue {
  return { kind: 'expr', text }
}

function str(value: string): HclValue {
  return { kind: 'string', value }
}

function raw(text: string): HclValue {
  return { kind: 'raw', text }
}

function obj(entries: Array<[string, HclValue]>): HclValue {
  return { kind: 'object', entries }
}

function list(items: HclValue[], inline = false): HclValue {
  return { kind: 'list', items, inline }
}

function call(name: string, argument: HclValue): HclValue {
  return { kind: 'call', name, argument }
}

function indent(level: number): string {
  return '  '.repeat(level)
}

function quote(value: string): string {
  return JSON.stringify(value)
}

function keyText(key: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : quote(key)
}

function renderValue(value: HclValue, level: number): string {
  if (value.kind === 'expr') return value.text
  if (value.kind === 'string') return quote(value.value)
  if (value.kind === 'raw') return value.text
  if (value.kind === 'call') return `${value.name}(${renderValue(value.argument, level)})`
  if (value.kind === 'list') {
    if (value.items.length === 0) return '[]'
    const rendered = value.items.map((item) => renderValue(item, level + 1))
    if (value.inline && rendered.every((item) => !item.includes('\n'))) {
      return `[${rendered.join(', ')}]`
    }
    const lines = ['[']
    for (const item of rendered) lines.push(`${indent(level + 1)}${item},`)
    lines.push(`${indent(level)}]`)
    return lines.join('\n')
  }
  if (value.entries.length === 0) return '{}'
  const lines = ['{']
  let group: Array<{ key: string; value: string }> = []
  const flush = () => {
    if (group.length === 0) return
    const width = Math.max(...group.map((entry) => entry.key.length))
    for (const entry of group) {
      lines.push(`${indent(level + 1)}${entry.key.padEnd(width)} = ${entry.value}`)
    }
    group = []
  }
  for (const [key, entry] of value.entries) {
    const renderedKey = keyText(key)
    const renderedValue = renderValue(entry, level + 1)
    if (renderedValue.includes('\n')) {
      flush()
      lines.push(`${indent(level + 1)}${renderedKey} = ${renderedValue}`)
    } else {
      group.push({ key: renderedKey, value: renderedValue })
    }
  }
  flush()
  lines.push(`${indent(level)}}`)
  return lines.join('\n')
}

function attributes(level: number, entries: Array<[string, HclValue]>): string {
  const lines: string[] = []
  let group: Array<{ key: string; value: string }> = []
  const flush = () => {
    if (group.length === 0) return
    const width = Math.max(...group.map((entry) => entry.key.length))
    for (const entry of group) {
      lines.push(`${indent(level)}${entry.key.padEnd(width)} = ${entry.value}`)
    }
    group = []
  }
  for (const [key, entry] of entries) {
    const rendered = renderValue(entry, level)
    if (rendered.includes('\n')) {
      flush()
      lines.push(`${indent(level)}${key} = ${rendered}`)
    } else {
      group.push({ key, value: rendered })
    }
  }
  flush()
  return lines.join('\n')
}

function block(level: number, header: string, parts: Array<string | undefined> = []): string {
  const body = parts.filter((part): part is string => Boolean(part?.trim())).join('\n\n')
  return `${indent(level)}${header} {\n${body}\n${indent(level)}}`
}

function resource(type: string, name: string, parts: Array<string | undefined>): string {
  return block(0, `resource ${quote(type)} ${quote(name)}`, parts)
}

function variable(name: string, description: string, type: string, defaultValue?: string): string {
  const entries: Array<[string, HclValue]> = [
    ['description', str(description)],
    ['type', raw(type)],
  ]
  if (defaultValue !== undefined) entries.push(['default', str(defaultValue)])
  return block(0, `variable ${quote(name)}`, [attributes(1, entries)])
}

function namePrefixVariable(defaultValue: string): string {
  return block(0, `variable ${quote('name_prefix')}`, [
    attributes(1, [
      ['description', str('Prefix for account-wide names in this export.')],
      ['type', raw('string')],
      ['default', str(defaultValue)],
    ]),
    block(1, 'validation', [
      attributes(2, [
        ['condition', expr('can(regex("^[a-z][a-z0-9-]{0,19}$", var.name_prefix))')],
        ['error_message', str('Use 1-20 lower-case letters, digits, or dashes, starting with a letter.')],
      ]),
    ]),
  ])
}

function inputsHeader(names: string[]): string {
  return [
    '# Set these before terraform apply:',
    ...names.map((name) => `#   ${name}`),
  ].join('\n')
}

function prefixedName(suffix: string): HclValue {
  return expr(`"\${var.name_prefix}-${suffix}"`)
}

function output(name: string, description: string, value: HclValue): string {
  return block(0, `output ${quote(name)}`, [
    attributes(1, [['description', str(description)], ['value', value]]),
  ])
}

function dashed(name: string): string {
  return name.replaceAll('_', '-')
}

function tagsValue(resource?: DeploymentResource): HclValue {
  if (!resource) return expr('local.tags')
  const entries = [`System = ${quote(resource.cardName)}`]
  if (resource.team) entries.push(`Team = ${quote(resource.team)}`)
  return expr(`merge(local.tags, { ${entries.join(', ')} })`)
}

function assumeRolePolicy(service: string): HclValue {
  return call('jsonencode', obj([
    ['Version', str('2012-10-17')],
    ['Statement', list([
      obj([
        ['Action', str('sts:AssumeRole')],
        ['Effect', str('Allow')],
        ['Principal', obj([['Service', str(service)]])],
      ]),
    ])],
  ]))
}

function roleBlock(
  label: string,
  roleName: HclValue,
  service: string,
  card?: DeploymentResource,
): string {
  return resource('aws_iam_role', label, [
    attributes(1, [
      ['name', roleName],
      ['assume_role_policy', assumeRolePolicy(service)],
    ]),
    attributes(1, [['tags', tagsValue(card)]]),
  ])
}

function logGroupBlock(
  label: string,
  name: HclValue,
  card: DeploymentResource,
): string {
  return resource('aws_cloudwatch_log_group', label, [
    attributes(1, [
      ['name', name],
      ['retention_in_days', raw('14')],
    ]),
    attributes(1, [['tags', tagsValue(card)]]),
  ])
}

function securityGroupBlock(resource_: DeploymentResource): string {
  return resource('aws_security_group', resource_.name, [
    attributes(1, [
      ['name', prefixedName(dashed(resource_.name))],
      ['description', str(`Security group for ${resource_.cardName}.`)],
      ['vpc_id', expr('var.vpc_id')],
    ]),
    block(1, 'egress', [
      attributes(2, [
        ['from_port', raw('0')],
        ['to_port', raw('0')],
        ['protocol', str('-1')],
        ['cidr_blocks', list([str('0.0.0.0/0')], true)],
      ]),
    ]),
    attributes(1, [['tags', tagsValue(resource_)]]),
  ])
}

function environmentFor(
  name: string,
  plan: DeploymentPlan,
): Array<[string, HclValue]> {
  const entries: Array<[string, HclValue]> = []
  for (const wiring of plan.wiring) {
    if (wiring.from !== name) continue
    for (const key of wiring.env) {
      entries.push([key, environmentValue(wiring, key)])
    }
  }
  return entries
}

function environmentValue(
  wiring: DeploymentWiring,
  key: string,
): HclValue {
  if (wiring.type === 'database') {
    return key.endsWith('_SECRET_ARN')
      ? expr(`aws_db_instance.${wiring.to}.master_user_secret[0].secret_arn`)
      : expr(`aws_db_instance.${wiring.to}.address`)
  }
  if (wiring.type === 'queue_send' || wiring.type === 'queue_consume') {
    return expr(`aws_sqs_queue.${wiring.to}.url`)
  }
  if (wiring.type === 'storage') {
    return expr(`aws_s3_bucket.${wiring.to}.bucket`)
  }
  if (wiring.type === 'external') {
    return expr(`var.${wiring.to}_url`)
  }
  if (wiring.type === 'invoke') {
    return expr(`aws_lambda_function.${wiring.to}.function_name`)
  }
  const port = wiring.port ?? DEPLOYMENT_CONTAINER_PORT
  return expr(`"http://\${aws_service_discovery_service.${wiring.to}.name}.\${aws_service_discovery_private_dns_namespace.main.name}:${port}"`)
}

function environmentObject(entries: Array<[string, HclValue]>): HclValue {
  return obj(entries)
}

function containerDefinition(
  resource_: DeploymentResource,
  env: Array<[string, HclValue]>,
): HclValue {
  const entries: Array<[string, HclValue]> = [
    ['name', str(resource_.name)],
    ['image', expr(`var.${resource_.name}_image`)],
    ['essential', raw('true')],
  ]
  if (resource_.port !== undefined) {
    entries.push(['portMappings', list([
      obj([
        ['containerPort', raw(String(resource_.port))],
        ['protocol', str('tcp')],
      ]),
    ])])
  }
  if (env.length > 0) {
    entries.push(['environment', list(env.map(([key, value]) => obj([
      ['name', str(key)],
      ['value', value],
    ])))])
  }
  entries.push(['logConfiguration', obj([
    ['logDriver', str('awslogs')],
    ['options', obj([
      ['awslogs-group', expr(`aws_cloudwatch_log_group.${resource_.name}.name`)],
      ['awslogs-region', expr('var.region')],
      ['awslogs-stream-prefix', str('ecs')],
    ])],
  ])])
  return obj(entries)
}

function containerResources(
  resource_: DeploymentResource,
  plan: DeploymentPlan,
): string[] {
  const env = environmentFor(resource_.name, plan)
  return [
    resource('aws_ecr_repository', resource_.name, [
      attributes(1, [
        ['name', expr(`"\${var.name_prefix}/${dashed(resource_.name)}"`)],
        ['image_tag_mutability', str('MUTABLE')],
      ]),
      block(1, 'image_scanning_configuration', [
        attributes(2, [['scan_on_push', raw('true')]]),
      ]),
      attributes(1, [['tags', tagsValue(resource_)]]),
    ]),
    logGroupBlock(
      resource_.name,
      expr(`"/ecs/\${var.name_prefix}-${dashed(resource_.name)}"`),
      resource_,
    ),
    roleBlock(
      `${resource_.name}_task`,
      prefixedName(`${dashed(resource_.name)}-task`),
      'ecs-tasks.amazonaws.com',
      resource_,
    ),
    securityGroupBlock(resource_),
    resource('aws_ecs_task_definition', resource_.name, [
      attributes(1, [
        ['family', str(resource_.name)],
        ['network_mode', str('awsvpc')],
        ['requires_compatibilities', list([str('FARGATE')], true)],
        ['cpu', str('256')],
        ['memory', str('512')],
        ['execution_role_arn', expr('aws_iam_role.task_execution.arn')],
        ['task_role_arn', expr(`aws_iam_role.${resource_.name}_task.arn`)],
        ['container_definitions', call('jsonencode', list([
          containerDefinition(resource_, env),
        ]))],
      ]),
      attributes(1, [['tags', tagsValue(resource_)]]),
    ]),
    resource('aws_ecs_service', resource_.name, [
      attributes(1, [
        ['name', prefixedName(dashed(resource_.name))],
        ['cluster', expr('aws_ecs_cluster.main.id')],
        ['task_definition', expr(`aws_ecs_task_definition.${resource_.name}.arn`)],
        ['desired_count', raw('1')],
        ['launch_type', str('FARGATE')],
      ]),
      block(1, 'network_configuration', [
        attributes(2, [
          ['subnets', expr('var.private_subnet_ids')],
          ['security_groups', list([expr(`aws_security_group.${resource_.name}.id`)], true)],
          ['assign_public_ip', raw('false')],
        ]),
      ]),
      serviceDiscoveryTargets(plan).some((target) => target.name === resource_.name)
        ? block(1, 'service_registries', [
          attributes(2, [
            ['registry_arn', expr(`aws_service_discovery_service.${resource_.name}.arn`)],
            ['container_name', str(resource_.name)],
            ['container_port', raw(String(resource_.port ?? DEPLOYMENT_CONTAINER_PORT))],
          ]),
        ])
        : undefined,
      attributes(1, [['tags', tagsValue(resource_)]]),
    ]),
  ]
}

function serviceDiscoveryTargets(plan: DeploymentPlan): DeploymentResource[] {
  const called = new Set(
    plan.wiring.filter((wiring) => wiring.type === 'service').map((wiring) => wiring.to),
  )
  return plan.resources.filter((resource_) => (
    resource_.type === 'container'
    && (resource_.kind === 'service' || resource_.kind === 'api')
    && called.has(resource_.name)
  ))
}

function serviceDiscoveryServiceBlock(resource_: DeploymentResource): string {
  return resource('aws_service_discovery_service', resource_.name, [
    attributes(1, [['name', str(dashed(resource_.name))]]),
    block(1, 'dns_config', [
      attributes(2, [
        ['namespace_id', expr('aws_service_discovery_private_dns_namespace.main.id')],
        ['routing_policy', str('MULTIVALUE')],
      ]),
      block(2, 'dns_records', [
        attributes(3, [
          ['ttl', raw('10')],
          ['type', str('A')],
        ]),
      ]),
    ]),
    attributes(1, [['tags', tagsValue(resource_)]]),
  ])
}

function lambdaNeedsVpc(name: string, plan: DeploymentPlan): boolean {
  return plan.wiring.some((wiring) => (
    wiring.from === name && (wiring.type === 'database' || wiring.type === 'service')
  ))
}

function lambdaResources(
  resource_: DeploymentResource,
  plan: DeploymentPlan,
): string[] {
  const env = environmentFor(resource_.name, plan)
  const functionName = prefixedName(dashed(resource_.name))
  const inVpc = lambdaNeedsVpc(resource_.name, plan)
  const resources = [
    roleBlock(
      resource_.name,
      prefixedName(`${dashed(resource_.name)}-role`),
      'lambda.amazonaws.com',
      resource_,
    ),
    logGroupBlock(
      resource_.name,
      expr(`"/aws/lambda/\${var.name_prefix}-${dashed(resource_.name)}"`),
      resource_,
    ),
    resource('aws_iam_role_policy', `${resource_.name}_logs`, [
      attributes(1, [
        ['name', prefixedName(`${dashed(resource_.name)}-logs`)],
        ['role', expr(`aws_iam_role.${resource_.name}.id`)],
        ['policy', call('jsonencode', obj([
          ['Version', str('2012-10-17')],
          ['Statement', list([
            obj([
              ['Effect', str('Allow')],
              ['Action', list([
                str('logs:CreateLogStream'),
                str('logs:PutLogEvents'),
              ], true)],
              ['Resource', list([expr(`"\${aws_cloudwatch_log_group.${resource_.name}.arn}:*"`)], true)],
            ]),
          ])],
        ]))],
      ]),
    ]),
  ]
  if (inVpc) resources.push(securityGroupBlock(resource_))
  resources.push(resource('aws_lambda_function', resource_.name, [
    attributes(1, [
      ['function_name', functionName],
      ['role', expr(`aws_iam_role.${resource_.name}.arn`)],
      ['package_type', str('Image')],
      ['image_uri', expr(`var.${resource_.name}_image`)],
      ['timeout', raw('30')],
      ['memory_size', raw('512')],
    ]),
    inVpc
      ? block(1, 'vpc_config', [
        attributes(2, [
          ['subnet_ids', expr('var.private_subnet_ids')],
          ['security_group_ids', list([expr(`aws_security_group.${resource_.name}.id`)], true)],
        ]),
      ])
      : undefined,
    block(1, 'environment', [
      attributes(2, [['variables', environmentObject(env)]]),
    ]),
    attributes(1, [['tags', tagsValue(resource_)]]),
  ]))
  if (inVpc) {
    resources.push(resource('aws_iam_role_policy_attachment', `${resource_.name}_vpc_access`, [
      attributes(1, [
        ['role', expr(`aws_iam_role.${resource_.name}.name`)],
        ['policy_arn', str(LAMBDA_VPC_ACCESS_POLICY_ARN)],
      ]),
    ]))
  }
  return resources
}

function databaseResources(resource_: DeploymentResource): string[] {
  return [
    resource('aws_db_subnet_group', resource_.name, [
      attributes(1, [
        ['name', prefixedName(dashed(resource_.name))],
        ['subnet_ids', expr('var.private_subnet_ids')],
      ]),
      attributes(1, [['tags', tagsValue(resource_)]]),
    ]),
    securityGroupBlock(resource_),
    resource('aws_db_instance', resource_.name, [
      attributes(1, [
        ['identifier', prefixedName(dashed(resource_.name))],
        ['engine', str('postgres')],
        ['instance_class', str('db.t4g.micro')],
        ['allocated_storage', raw('20')],
        ['storage_type', str('gp3')],
        ['storage_encrypted', raw('true')],
        ['db_name', str('canvas')],
        ['username', str('canvas')],
        ['manage_master_user_password', raw('true')],
        ['db_subnet_group_name', expr(`aws_db_subnet_group.${resource_.name}.name`)],
        ['vpc_security_group_ids', list([expr(`aws_security_group.${resource_.name}.id`)], true)],
        ['publicly_accessible', raw('false')],
        ['deletion_protection', raw('true')],
        ['skip_final_snapshot', raw('false')],
        ['final_snapshot_identifier', prefixedName(`${dashed(resource_.name)}-final`)],
      ]),
      attributes(1, [['tags', tagsValue(resource_)]]),
    ]),
  ]
}

function queueResources(resource_: DeploymentResource): string[] {
  return [
    resource('aws_sqs_queue', `${resource_.name}_dlq`, [
      attributes(1, [
        ['name', prefixedName(`${dashed(resource_.name)}-dlq`)],
        ['message_retention_seconds', raw('1209600')],
        ['sqs_managed_sse_enabled', raw('true')],
      ]),
      attributes(1, [['tags', tagsValue(resource_)]]),
    ]),
    resource('aws_sqs_queue', resource_.name, [
      attributes(1, [
        ['name', prefixedName(dashed(resource_.name))],
        ['message_retention_seconds', raw('345600')],
        ['sqs_managed_sse_enabled', raw('true')],
        ['redrive_policy', call('jsonencode', obj([
          ['deadLetterTargetArn', expr(`aws_sqs_queue.${resource_.name}_dlq.arn`)],
          ['maxReceiveCount', raw('5')],
        ]))],
      ]),
      attributes(1, [['tags', tagsValue(resource_)]]),
    ]),
  ]
}

function storageResources(resource_: DeploymentResource): string[] {
  return [
    resource('aws_s3_bucket', resource_.name, [
      attributes(1, [['bucket_prefix', expr(`"\${var.name_prefix}-${dashed(resource_.name)}-"`)]]),
      attributes(1, [['tags', tagsValue(resource_)]]),
    ]),
    resource('aws_s3_bucket_public_access_block', resource_.name, [
      attributes(1, [
        ['bucket', expr(`aws_s3_bucket.${resource_.name}.id`)],
        ['block_public_acls', raw('true')],
        ['block_public_policy', raw('true')],
        ['ignore_public_acls', raw('true')],
        ['restrict_public_buckets', raw('true')],
      ]),
    ]),
    resource('aws_s3_bucket_server_side_encryption_configuration', resource_.name, [
      attributes(1, [['bucket', expr(`aws_s3_bucket.${resource_.name}.id`)]]),
      block(1, 'rule', [
        block(2, 'apply_server_side_encryption_by_default', [
          attributes(3, [['sse_algorithm', str('AES256')]]),
        ]),
      ]),
    ]),
    resource('aws_s3_bucket_versioning', resource_.name, [
      attributes(1, [['bucket', expr(`aws_s3_bucket.${resource_.name}.id`)]]),
      block(1, 'versioning_configuration', [
        attributes(2, [['status', str('Enabled')]]),
      ]),
    ]),
  ]
}

interface PolicyStatement {
  actions: string[]
  resources: HclValue[]
}

function policyStatements(
  name: string,
  plan: DeploymentPlan,
): PolicyStatement[] {
  const statements: PolicyStatement[] = []
  for (const wiring of plan.wiring) {
    if (wiring.from !== name) continue
    if (wiring.type === 'database') {
      statements.push({
        actions: ['secretsmanager:GetSecretValue'],
        resources: [expr(`aws_db_instance.${wiring.to}.master_user_secret[0].secret_arn`)],
      })
    } else if (wiring.type === 'queue_send') {
      statements.push({
        actions: ['sqs:SendMessage'],
        resources: [expr(`aws_sqs_queue.${wiring.to}.arn`)],
      })
    } else if (wiring.type === 'queue_consume') {
      statements.push({
        actions: [
          'sqs:ReceiveMessage',
          'sqs:DeleteMessage',
          'sqs:ChangeMessageVisibility',
          'sqs:GetQueueAttributes',
        ],
        resources: [expr(`aws_sqs_queue.${wiring.to}.arn`)],
      })
    } else if (wiring.type === 'storage') {
      statements.push({
        actions: ['s3:GetObject', 's3:PutObject'],
        resources: [expr(`"\${aws_s3_bucket.${wiring.to}.arn}/*"`)],
      })
    } else if (wiring.type === 'invoke') {
      statements.push({
        actions: ['lambda:InvokeFunction'],
        resources: [expr(`aws_lambda_function.${wiring.to}.arn`)],
      })
    }
  }
  return statements
}

function policyBlock(resource_: DeploymentResource, plan: DeploymentPlan): string | undefined {
  const statements = policyStatements(resource_.name, plan)
  if (statements.length === 0) return undefined
  const role = resource_.type === 'lambda'
    ? `aws_iam_role.${resource_.name}.id`
    : `aws_iam_role.${resource_.name}_task.id`
  return resource('aws_iam_role_policy', `${resource_.name}_access`, [
    attributes(1, [
      ['name', prefixedName(`${dashed(resource_.name)}-access`)],
      ['role', expr(role)],
      ['policy', call('jsonencode', obj([
        ['Version', str('2012-10-17')],
        ['Statement', list(statements.map((statement) => obj([
          ['Effect', str('Allow')],
          ['Action', list(statement.actions.map(str), true)],
          ['Resource', list(statement.resources, true)],
        ])))],
      ]))],
    ]),
  ])
}

function ingressBlocks(
  plan: DeploymentPlan,
  byName: Map<string, DeploymentResource>,
): string[] {
  const blocks: string[] = []
  for (const wiring of plan.wiring) {
    if (wiring.type !== 'database' && wiring.type !== 'service') continue
    const from = byName.get(wiring.from)
    const to = byName.get(wiring.to)
    if (!from || !to) continue
    if (from.type === 'lambda' && !lambdaNeedsVpc(from.name, plan)) continue
    if (from.type !== 'container' && from.type !== 'lambda') continue
    if (wiring.type === 'database' && to.type !== 'database') continue
    if (wiring.type === 'service' && to.type !== 'container') continue
    const port = wiring.type === 'database' ? 5432 : wiring.port ?? DEPLOYMENT_CONTAINER_PORT
    blocks.push(resource('aws_vpc_security_group_ingress_rule', `${from.name}_to_${to.name}`, [
      attributes(1, [
        ['security_group_id', expr(`aws_security_group.${to.name}.id`)],
        ['referenced_security_group_id', expr(`aws_security_group.${from.name}.id`)],
        ['from_port', raw(String(port))],
        ['to_port', raw(String(port))],
        ['ip_protocol', str('tcp')],
        ['description', str(`${from.cardName} to ${to.cardName}`)],
      ]),
    ]))
  }
  return blocks
}

function eventSourceMappingBlocks(
  plan: DeploymentPlan,
  byName: Map<string, DeploymentResource>,
): string[] {
  const blocks: string[] = []
  for (const wiring of plan.wiring) {
    if (wiring.type !== 'queue_consume' || !wiring.eventSourceMapping) continue
    const from = byName.get(wiring.from)
    const to = byName.get(wiring.to)
    if (from?.type !== 'lambda' || to?.type !== 'queue') continue
    blocks.push(resource('aws_lambda_event_source_mapping', `${from.name}_${to.name}`, [
      attributes(1, [
        ['event_source_arn', expr(`aws_sqs_queue.${to.name}.arn`)],
        ['function_name', expr(`aws_lambda_function.${from.name}.arn`)],
        ['batch_size', raw('10')],
      ]),
    ]))
  }
  return blocks
}

export function exportTerraform(
  canvas: JsonCanvas,
  options: DeploymentPlanOptions,
): string {
  const plan = buildDeploymentPlan(canvas, options)
  const byName = new Map(plan.resources.map((resource_) => [resource_.name, resource_]))
  const sections: string[] = []

  const requiredInputs = ['vpc_id', 'private_subnet_ids']
  for (const resource_ of plan.resources) {
    if (resource_.type === 'container' || resource_.type === 'lambda') {
      requiredInputs.push(`${resource_.name}_image`)
    } else if (resource_.type === 'external') {
      requiredInputs.push(`${resource_.name}_url`)
    }
  }

  sections.push(inputsHeader(requiredInputs))
  sections.push(block(0, 'terraform', [
    block(1, 'required_providers', [
      attributes(2, [['aws', obj([
        ['source', str('hashicorp/aws')],
        ['version', str('~> 6.0')],
      ])]]),
    ]),
  ]))
  sections.push(block(0, `provider ${quote('aws')}`, [
    attributes(1, [['region', expr('var.region')]]),
  ]))

  sections.push(variable('region', 'AWS region for the deployment.', 'string', 'us-east-1'))
  sections.push(namePrefixVariable(deploymentNamePrefix(options.title)))
  sections.push(variable(
    'vpc_id',
    'VPC for the deployed resources. It needs DNS support and DNS hostnames for service discovery.',
    'string',
  ))
  sections.push(variable(
    'private_subnet_ids',
    'Private subnets for ECS tasks, databases, and VPC Lambdas. They need outbound access to AWS APIs (a NAT gateway or VPC endpoints) for SQS, S3, Secrets Manager, and ECR.',
    'list(string)',
  ))
  for (const resource_ of plan.resources) {
    if (resource_.type === 'container' || resource_.type === 'lambda') {
      sections.push(variable(
        `${resource_.name}_image`,
        `Container image for ${resource_.cardName}.`,
        'string',
      ))
    } else if (resource_.type === 'external') {
      sections.push(variable(
        `${resource_.name}_url`,
        `URL for the ${resource_.cardName} external dependency.`,
        'string',
      ))
    }
  }

  sections.push(block(0, 'locals', [
    attributes(1, [['tags', obj([['Canvas', str(options.title)]])]]),
  ]))

  const discoveryTargets = serviceDiscoveryTargets(plan)
  if (discoveryTargets.length > 0) {
    sections.push(resource('aws_service_discovery_private_dns_namespace', 'main', [
      attributes(1, [
        ['name', expr(`"\${var.name_prefix}.internal"`)],
        ['description', str(`Service discovery for ${options.title}.`)],
        ['vpc', expr('var.vpc_id')],
      ]),
      attributes(1, [['tags', tagsValue()]]),
    ]))
    for (const target of discoveryTargets) {
      sections.push(serviceDiscoveryServiceBlock(target))
    }
  }

  if (plan.resources.some((resource_) => resource_.type === 'container')) {
    sections.push(resource('aws_ecs_cluster', 'main', [
      attributes(1, [['name', expr('var.name_prefix')]]),
      attributes(1, [['tags', tagsValue()]]),
    ]))
    sections.push(roleBlock(
      'task_execution',
      prefixedName('task-execution'),
      'ecs-tasks.amazonaws.com',
    ))
    sections.push(resource('aws_iam_role_policy_attachment', 'task_execution', [
      attributes(1, [
        ['role', expr('aws_iam_role.task_execution.name')],
        ['policy_arn', str(ECS_TASK_EXECUTION_POLICY_ARN)],
      ]),
    ]))
  }

  for (const resource_ of plan.resources) {
    if (resource_.type === 'container') {
      sections.push(...containerResources(resource_, plan))
    } else if (resource_.type === 'lambda') {
      sections.push(...lambdaResources(resource_, plan))
    } else if (resource_.type === 'database') {
      sections.push(...databaseResources(resource_))
    } else if (resource_.type === 'queue') {
      sections.push(...queueResources(resource_))
    } else if (resource_.type === 'storage') {
      sections.push(...storageResources(resource_))
    }
  }

  sections.push(...ingressBlocks(plan, byName))
  for (const resource_ of plan.resources) {
    if (resource_.type !== 'container' && resource_.type !== 'lambda') continue
    const policy = policyBlock(resource_, plan)
    if (policy) sections.push(policy)
  }
  sections.push(...eventSourceMappingBlocks(plan, byName))

  for (const resource_ of plan.resources) {
    if (resource_.type !== 'queue') continue
    sections.push(output(
      `${resource_.name}_queue_url`,
      `URL of the ${resource_.cardName} queue.`,
      expr(`aws_sqs_queue.${resource_.name}.url`),
    ))
  }
  for (const resource_ of plan.resources) {
    if (resource_.type !== 'storage') continue
    sections.push(output(
      `${resource_.name}_bucket_name`,
      `Name of the ${resource_.cardName} bucket.`,
      expr(`aws_s3_bucket.${resource_.name}.bucket`),
    ))
  }
  for (const resource_ of plan.resources) {
    if (resource_.type !== 'database') continue
    sections.push(output(
      `${resource_.name}_database_endpoint`,
      `Endpoint of the ${resource_.cardName} database.`,
      expr(`aws_db_instance.${resource_.name}.endpoint`),
    ))
    sections.push(output(
      `${resource_.name}_database_secret_arn`,
      `Secret ARN of the ${resource_.cardName} database.`,
      expr(`aws_db_instance.${resource_.name}.master_user_secret[0].secret_arn`),
    ))
  }
  for (const resource_ of plan.resources) {
    if (resource_.type !== 'container') continue
    sections.push(output(
      `${resource_.name}_ecr_repository_url`,
      `ECR repository URL for ${resource_.cardName}.`,
      expr(`aws_ecr_repository.${resource_.name}.repository_url`),
    ))
  }

  return `${sections.join('\n\n')}\n`
}
