import type { DatabaseTarget } from '../databaseTarget'
import { districtOf } from '../districts'
import type { CanvasEdge, CanvasNode, JsonCanvas } from '../jsonCanvas'
import { getCanvasLinks, getDistrict, getEdgeMeta, getEntityMeta } from '../ontology'

export const DEPLOYMENT_RUNTIMES = ['ecs_fargate', 'lambda'] as const

export type DeploymentRuntime = (typeof DEPLOYMENT_RUNTIMES)[number]

export const DEPLOYMENT_CONTAINER_PORT = 8080

export type DeploymentSystemKind =
  | 'service'
  | 'api'
  | 'database'
  | 'queue'
  | 'worker'
  | 'job'
  | 'cli'
  | 'external'
  | 'storage'

export type DeploymentResourceType =
  | 'container'
  | 'lambda'
  | 'database'
  | 'queue'
  | 'storage'
  | 'external'

export interface LinkedCanvasInfo {
  id: string
  profile?: string
  target?: DatabaseTarget
}

export interface DeploymentPlanOptions {
  title: string
  linkedCanvases?: readonly LinkedCanvasInfo[]
}

export interface DeploymentResource {
  type: DeploymentResourceType
  kind: DeploymentSystemKind
  nodeId: string
  name: string
  cardName: string
  team?: string
  runtime?: DeploymentRuntime
  port?: number
  url?: string
  schedule?: string
}

export type DeploymentWiringType =
  | 'database'
  | 'queue_send'
  | 'queue_consume'
  | 'storage'
  | 'service'
  | 'invoke'
  | 'external'

export interface DeploymentWiring {
  type: DeploymentWiringType
  from: string
  to: string
  env: string[]
  port?: number
  eventSourceMapping?: boolean
}

export const DEPLOYMENT_ISSUE_CODES = [
  'aws_not_exported',
  'aws_queue_no_consumer',
  'aws_name_collision',
  'aws_name_too_long',
  'aws_database_engine',
  'aws_schedule_invalid',
] as const

export type DeploymentIssueCode = (typeof DEPLOYMENT_ISSUE_CODES)[number]

export interface DeploymentIssue {
  code: DeploymentIssueCode
  severity: 'warning' | 'error'
  message: string
  nodeId: string
  fieldKey?: string
}

export interface DeploymentPlan {
  resources: DeploymentResource[]
  wiring: DeploymentWiring[]
  issues: DeploymentIssue[]
}

const SYSTEM_KINDS: readonly DeploymentSystemKind[] = [
  'service',
  'api',
  'database',
  'queue',
  'worker',
  'job',
  'cli',
  'external',
  'storage',
]

const COMPUTE_KINDS = new Set<DeploymentSystemKind>(['service', 'api', 'worker', 'job'])

const COMPUTE_TYPES = new Set<DeploymentResourceType>(['container', 'lambda'])

function fieldsOf(node: CanvasNode): Record<string, string | number | null> {
  return getEntityMeta(node)?.fields ?? {}
}

function displayName(node: CanvasNode): string {
  const fields = fieldsOf(node)
  const value = fields.name ?? fields.title
  const trimmed = value == null ? '' : String(value).trim()
  return trimmed || node.id
}

function kindOf(node: CanvasNode): DeploymentSystemKind | undefined {
  const value = fieldsOf(node).kind
  const kind = value == null ? '' : String(value).trim()
  return SYSTEM_KINDS.includes(kind as DeploymentSystemKind)
    ? kind as DeploymentSystemKind
    : undefined
}

function isSystem(node: CanvasNode): boolean {
  return node.type === 'text' && getEntityMeta(node)?.entityType === 'system'
}

export function normalizeDeploymentName(value: string): string {
  const slug = value
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_')
  if (!slug) return 'resource'
  return /^[a-z]/.test(slug) ? slug : `r_${slug}`
}

export function deploymentNamePrefix(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const anchored = /^[a-z]/.test(slug) ? slug : `canvas-${slug}`
  return anchored.slice(0, 20).replace(/-+$/, '') || 'canvas'
}

function runtimeFor(fields: Record<string, string | number | null>): DeploymentRuntime {
  const runsOn = fields.runsOn == null ? '' : String(fields.runsOn).trim()
  return runsOn === 'lambda' ? 'lambda' : 'ecs_fargate'
}

export function isDeploymentScheduleValid(value: string): boolean {
  return /^(?:rate|cron|at)\(.+\)$/.test(value.trim())
}

function httpUrlFor(fields: Record<string, string | number | null>): string | undefined {
  const value = fields.url == null ? '' : String(fields.url).trim()
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : undefined
  } catch {
    return undefined
  }
}

function teamFor(
  node: CanvasNode,
  nodesById: Map<string, CanvasNode>,
  districts: Map<string, string>,
): string | undefined {
  const districtId = districts.get(node.id)
  if (!districtId) return undefined
  const district = nodesById.get(districtId)
  if (!district) return undefined
  const ownerId = getDistrict(district)?.ownerId?.trim()
  if (!ownerId) return undefined
  const owner = nodesById.get(ownerId)
  if (!owner || getEntityMeta(owner)?.entityType !== 'actor') return undefined
  return displayName(owner)
}

function linkedDatabase(
  node: CanvasNode,
  linkedCanvases: readonly LinkedCanvasInfo[] | undefined,
): LinkedCanvasInfo | undefined {
  if (!linkedCanvases?.length) return undefined
  for (const link of getCanvasLinks(node)) {
    const linked = linkedCanvases.find((candidate) => (
      candidate.id === link.canvasId && candidate.profile === 'database'
    ))
    if (linked) return linked
  }
  return undefined
}

function issue(
  code: DeploymentIssueCode,
  severity: DeploymentIssue['severity'],
  message: string,
  nodeId: string,
  fieldKey?: string,
): DeploymentIssue {
  return { code, severity, message, nodeId, ...(fieldKey ? { fieldKey } : {}) }
}

export function buildDeploymentPlan(
  canvas: JsonCanvas,
  options: DeploymentPlanOptions,
): DeploymentPlan {
  const nodes = canvas.nodes ?? []
  const edges = canvas.edges ?? []
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const districts = districtOf(canvas)
  const resources: DeploymentResource[] = []
  const issues: DeploymentIssue[] = []

  for (const node of nodes) {
    if (!isSystem(node)) continue
    const kind = kindOf(node)
    if (!kind) continue
    const cardName = displayName(node)
    const name = normalizeDeploymentName(cardName)
    const team = teamFor(node, nodesById, districts)
    const base = { nodeId: node.id, kind, name, cardName, ...(team ? { team } : {}) }

    if (COMPUTE_KINDS.has(kind)) {
      const fields = fieldsOf(node)
      const runtime = runtimeFor(fields)
      const schedule = kind === 'job'
        ? (fields.schedule == null ? '' : String(fields.schedule).trim())
        : undefined
      const scheduleValid = schedule !== undefined && isDeploymentScheduleValid(schedule)
      if (schedule !== undefined && !scheduleValid) {
        issues.push(issue(
          'aws_schedule_invalid',
          'error',
          `Scheduled job "${cardName}" needs a schedule like rate(1 day) or cron(0 3 * * ? *).`,
          node.id,
          'schedule',
        ))
      }
      resources.push({
        ...base,
        type: runtime === 'lambda' ? 'lambda' : 'container',
        runtime,
        ...(kind === 'service' || kind === 'api' ? { port: DEPLOYMENT_CONTAINER_PORT } : {}),
        ...(scheduleValid ? { schedule } : {}),
      })
      continue
    }

    if (kind === 'database') {
      const linked = linkedDatabase(node, options.linkedCanvases)
      if (linked && linked.target !== 'postgres') {
        const target = linked.target ?? 'no target'
        issues.push(issue(
          'aws_database_engine',
          'warning',
          `Database "${cardName}" is linked to a Database canvas that targets ${target}; Phase 1 exports PostgreSQL only.`,
          node.id,
        ))
        issues.push(issue(
          'aws_not_exported',
          'warning',
          `Database "${cardName}" targets ${target}; Phase 1 exports PostgreSQL only.`,
          node.id,
        ))
        continue
      }
      resources.push({ ...base, type: 'database' })
      continue
    }

    if (kind === 'queue') {
      resources.push({ ...base, type: 'queue' })
      continue
    }

    if (kind === 'storage') {
      resources.push({ ...base, type: 'storage' })
      continue
    }

    if (kind === 'external') {
      const url = httpUrlFor(fieldsOf(node))
      resources.push({ ...base, type: 'external', ...(url ? { url } : {}) })
      continue
    }

  }

  for (const resource of resources) {
    if (resource.name.length <= 30) continue
    issues.push(issue(
      'aws_name_too_long',
      'error',
      `System "${resource.cardName}" normalises to "${resource.name}", which is longer than 30 characters; rename it to export.`,
      resource.nodeId,
    ))
  }
  const withinLimits = resources.filter((resource) => resource.name.length <= 30)
  const byName = new Map<string, DeploymentResource[]>()
  for (const resource of withinLimits) {
    byName.set(resource.name, [...(byName.get(resource.name) ?? []), resource])
  }
  const collidedNames = new Set<string>()
  for (const [name, group] of byName) {
    if (group.length < 2) continue
    collidedNames.add(name)
    const cardNames = group.map((resource) => `"${resource.cardName}"`).join(', ')
    for (const resource of group) {
      issues.push(issue(
        'aws_name_collision',
        'error',
        `Systems ${cardNames} all normalise to "${name}"; rename one to export them.`,
        resource.nodeId,
      ))
    }
  }
  const planned = withinLimits.filter((resource) => !collidedNames.has(resource.name))
  const byNodeId = new Map(planned.map((resource) => [resource.nodeId, resource]))
  const wiring: DeploymentWiring[] = []
  const wired = new Set<string>()

  for (const edge of edges) {
    if (relationOf(edge) !== 'uses') continue
    const from = byNodeId.get(edge.fromNode)
    const to = byNodeId.get(edge.toNode)
    if (!from || !to) continue
    if (!COMPUTE_TYPES.has(from.type)) continue

    let entry: DeploymentWiring | undefined
    if (to.type === 'database') {
      const prefix = to.name.toUpperCase()
      entry = { type: 'database', from: from.name, to: to.name, env: [`${prefix}_HOST`, `${prefix}_SECRET_ARN`] }
    } else if (to.type === 'queue' && from.kind === 'worker') {
      const prefix = to.name.toUpperCase()
      entry = {
        type: 'queue_consume',
        from: from.name,
        to: to.name,
        env: [`${prefix}_QUEUE_URL`],
        eventSourceMapping: from.type === 'lambda',
      }
    } else if (to.type === 'queue') {
      const prefix = to.name.toUpperCase()
      entry = { type: 'queue_send', from: from.name, to: to.name, env: [`${prefix}_QUEUE_URL`] }
    } else if (to.type === 'storage') {
      entry = { type: 'storage', from: from.name, to: to.name, env: [`${to.name.toUpperCase()}_BUCKET`] }
    } else if (to.kind === 'service' || to.kind === 'api') {
      const prefix = to.name.toUpperCase()
      entry = to.type === 'lambda'
        ? {
          type: 'invoke',
          from: from.name,
          to: to.name,
          env: [`${prefix}_FUNCTION_NAME`],
        }
        : {
          type: 'service',
          from: from.name,
          to: to.name,
          env: [`${prefix}_URL`],
          port: to.port ?? DEPLOYMENT_CONTAINER_PORT,
        }
    } else if (to.type === 'external') {
      entry = { type: 'external', from: from.name, to: to.name, env: [`${to.name.toUpperCase()}_URL`] }
    }

    if (!entry) continue
    const key = `${entry.type}:${entry.from}:${entry.to}`
    if (wired.has(key)) continue
    wired.add(key)
    wiring.push(entry)
  }

  for (const resource of planned) {
    if (resource.type !== 'queue') continue
    if (wiring.some((entry) => entry.type === 'queue_consume' && entry.to === resource.name)) continue
    issues.push(issue(
      'aws_queue_no_consumer',
      'warning',
      `Queue "${resource.cardName}" has no worker that uses it.`,
      resource.nodeId,
    ))
  }

  return { resources: planned, wiring, issues }
}

function relationOf(edge: CanvasEdge): string | undefined {
  return getEdgeMeta(edge)?.relationType
}
