import type { CanvasEdge, CanvasNode, JsonCanvas } from './jsonCanvas'
import { getEntityMeta } from './ontology'
import { canvasDatabaseTarget } from './databaseTarget'
import { canvasDistrictsEnabled, districtNodes } from './districts'
import { nodeTableDefinition } from './database/model'
import { canvasPlatform } from './platform'
import type { CanvasProfile, CanvasProfileIssue, ProfileIssueCode } from './profile'

export interface DesignReadinessItem {
  id: string
  label: string
  done: boolean
  count: number
  nodeIds: string[]
}

export interface DesignReadiness {
  ready: boolean
  items: DesignReadinessItem[]
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}

function entityNodes(canvas: Pick<JsonCanvas, 'nodes'>, entityType: string): CanvasNode[] {
  return (canvas.nodes ?? []).filter((node) => (
    node.type === 'text' && getEntityMeta(node)?.entityType === entityType
  ))
}

function fieldText(node: CanvasNode, key: string): string {
  const value = getEntityMeta(node)?.fields[key]
  return value == null ? '' : String(value).trim()
}

function issueNodeIds(
  issue: CanvasProfileIssue,
  edgesById: Map<string, CanvasEdge>,
): string[] {
  if (issue.nodeId) return [issue.nodeId]
  const edge = issue.edgeId ? edgesById.get(issue.edgeId) : undefined
  return edge ? [edge.fromNode, edge.toNode] : []
}

function issuesWithCode(
  issues: CanvasProfileIssue[],
  code: ProfileIssueCode,
): CanvasProfileIssue[] {
  return issues.filter((issue) => issue.code === code)
}

function item(
  id: string,
  label: string,
  count: number,
  nodeIds: string[] = [],
): DesignReadinessItem {
  return {
    id,
    label,
    done: count === 0,
    count,
    nodeIds: unique(nodeIds),
  }
}

function edgeNodeIds(
  issues: CanvasProfileIssue[],
  edgesById: Map<string, CanvasEdge>,
): string[] {
  return issues.flatMap((issue) => issueNodeIds(issue, edgesById))
}

function errorItem(issues: CanvasProfileIssue[], label: string, edgesById: Map<string, CanvasEdge>): DesignReadinessItem {
  const errors = issues.filter((issue) => issue.severity === 'error')
  return item('errors', label, errors.length, errors.flatMap((issue) => issueNodeIds(issue, edgesById)))
}

function systemsReadiness(
  canvas: Pick<JsonCanvas, 'nodes' | 'edges' | 'app'>,
  issues: CanvasProfileIssue[],
  edgesById: Map<string, CanvasEdge>,
): DesignReadinessItem[] {
  const systems = entityNodes(canvas, 'system')
  const relationIssues = issuesWithCode(issues, 'missing_relation_type')
  const nameIssues = issues.filter((issue) => (
    issue.code === 'missing_required_field' && issue.fieldKey === 'name'
  ))
  const items = [
    {
      ...item('system-cards', 'At least one System card', systems.length === 0 ? 1 : 0, systems.map((node) => node.id)),
      done: systems.length > 0,
    },
    item(
      'named-cards',
      'Every card has a name',
      nameIssues.length,
      nameIssues.flatMap((issue) => issueNodeIds(issue, edgesById)),
    ),
    item(
      'relations',
      'Every line has a relation',
      relationIssues.length,
      edgeNodeIds(relationIssues, edgesById),
    ),
    errorItem(issues, 'No errors in Publish mode', edgesById),
  ]

  if (canvasPlatform(canvas) === 'aws') {
    const awsIssues = issues.filter((issue) => issue.code.startsWith('aws_'))
    items.push(item(
      'aws-errors',
      'No AWS errors',
      awsIssues.length,
      awsIssues.flatMap((issue) => issueNodeIds(issue, edgesById)),
    ))
  }

  if (canvasDistrictsEnabled(canvas)) {
    const ownershipIssues = issues.filter((issue) => (
      issue.code === 'unzoned_card' || issue.code === 'district_without_owner'
    ))
    if (districtNodes(canvas).length > 0) {
      items.push(item(
        'owned-groups',
        'Every System is in an owned group',
        ownershipIssues.length,
        ownershipIssues.flatMap((issue) => issueNodeIds(issue, edgesById)),
      ))
    } else {
      const unowned = systems.filter((node) => fieldText(node, 'kind') !== 'external')
      items.push(item(
        'owned-groups',
        'Every System is in an owned group',
        unowned.length,
        unowned.map((node) => node.id),
      ))
    }
  }

  return items
}

function apiReadiness(
  canvas: Pick<JsonCanvas, 'nodes' | 'edges'>,
  issues: CanvasProfileIssue[],
  edgesById: Map<string, CanvasEdge>,
): DesignReadinessItem[] {
  const apiCards = entityNodes(canvas, 'api_definition')
  const apiIds = new Set(apiCards.map((node) => node.id))
  const apiFieldIssues = issues.filter((issue) => (
    issue.code === 'missing_required_field'
    && issue.nodeId !== undefined
    && apiIds.has(issue.nodeId)
    && (issue.fieldKey === 'title' || issue.fieldKey === 'version')
  ))
  const apiProblems = apiCards.length === 0 ? 1 : apiFieldIssues.length
  const endpoints = entityNodes(canvas, 'endpoint')
  const successIssues = issuesWithCode(issues, 'response_success_missing')
  const securityIssues = entityNodes(canvas, 'security_scheme').length === 0
    ? []
    : issuesWithCode(issues, 'security_missing')

  return [
    item(
      'api-card',
      'API card has a title and version',
      apiProblems,
      apiCards.length === 0 ? [] : apiFieldIssues.flatMap((issue) => issueNodeIds(issue, edgesById)),
    ),
    item(
      'endpoints',
      'At least one endpoint',
      endpoints.length === 0 ? 1 : 0,
      endpoints.map((node) => node.id),
    ),
    item(
      'success-responses',
      'Every endpoint has a success response',
      successIssues.length,
      successIssues.flatMap((issue) => issueNodeIds(issue, edgesById)),
    ),
    item(
      'security',
      'Every endpoint is secured',
      securityIssues.length,
      securityIssues.flatMap((issue) => issueNodeIds(issue, edgesById)),
    ),
    errorItem(issues, 'No errors in Publish mode', edgesById),
  ]
}

function databaseReadiness(
  canvas: Pick<JsonCanvas, 'nodes' | 'edges' | 'app'>,
  issues: CanvasProfileIssue[],
  edgesById: Map<string, CanvasEdge>,
): DesignReadinessItem[] {
  const target = canvasDatabaseTarget(canvas)
  const tables = entityNodes(canvas, 'table')
  const withoutKey = tables.filter((node) => {
    const definition = nodeTableDefinition(node)
    return (definition?.primaryKey?.columns.length ?? 0) === 0
  })

  return [
    item('target', 'A database target is chosen', target ? 0 : 1),
    item(
      'tables',
      'At least one table',
      tables.length === 0 ? 1 : 0,
      tables.map((node) => node.id),
    ),
    item(
      'primary-keys',
      'Every table has a primary key',
      withoutKey.length,
      withoutKey.map((node) => node.id),
    ),
    errorItem(issues, 'No errors for this target', edgesById),
  ]
}

export function designReadiness(
  canvas: Pick<JsonCanvas, 'nodes' | 'edges' | 'app'>,
  profile: CanvasProfile,
  issues: CanvasProfileIssue[],
): DesignReadiness {
  const edgesById = new Map((canvas.edges ?? []).map((edge) => [edge.id, edge]))
  const items = profile.id === 'systems'
    ? systemsReadiness(canvas, issues, edgesById)
    : profile.id === 'api'
      ? apiReadiness(canvas, issues, edgesById)
      : profile.id === 'database'
        ? databaseReadiness(canvas, issues, edgesById)
        : []
  return { ready: items.every((entry) => entry.done), items }
}
