import {
  DEFAULT_ONTOLOGY,
  findEntityType,
  getEntityMeta,
  getGroupMembers,
  type CanvasNode,
  type Ontology,
} from '@canvas/contract'

import type { CanvasFlowEdge, CanvasFlowNode } from '../../model/adapter'

export interface DuplicateSelectionInput {
  nodes: CanvasFlowNode[]
  edges: CanvasFlowEdge[]
  createId: () => string
  ontology?: Ontology
}

export interface DuplicateSelectionResult {
  nodes: CanvasFlowNode[]
  edges: CanvasFlowEdge[]
  groupUpdates: CanvasFlowNode[]
}

function entityName(node: CanvasFlowNode): string {
  const value = node.data.entity?.fields.name
  return typeof value === 'string' ? value.trim() : ''
}

function allNames(nodes: CanvasFlowNode[]): Set<string> {
  const names = new Set<string>()
  for (const node of nodes) {
    const name = entityName(node)
    if (name) names.add(name)
  }
  return names
}

function copyNameFor(
  node: CanvasFlowNode,
  ontology: Ontology,
  usedNames: Set<string>,
): string | undefined {
  const entity = node.data.entity
  if (!entity) return undefined
  const definition = findEntityType(ontology, entity.entityType)
  if (!definition?.fields.some((field) => field.key === 'name')) return undefined
  const base = entityName(node)
  if (!base) return undefined
  let candidate = `${base} copy`
  let suffix = 2
  while (usedNames.has(candidate)) {
    candidate = `${base} copy ${suffix}`
    suffix += 1
  }
  usedNames.add(candidate)
  return candidate
}

function renameClone(raw: CanvasNode, name: string): CanvasNode {
  const app = (raw.app && typeof raw.app === 'object' ? raw.app : {}) as Record<string, unknown>
  const fields = (app.fields && typeof app.fields === 'object' ? app.fields : {}) as Record<string, unknown>
  return { ...raw, app: { ...app, fields: { ...fields, name } } }
}

function withEntity(node: CanvasFlowNode, raw: CanvasNode): CanvasFlowNode {
  const entity = getEntityMeta(raw)
  return {
    ...node,
    data: { ...node.data, raw, ...(entity ? { entity } : {}) },
  }
}

export function duplicateSelection({
  nodes,
  edges,
  createId,
  ontology = DEFAULT_ONTOLOGY,
}: DuplicateSelectionInput): DuplicateSelectionResult {
  const selectedNodes = nodes.filter((node) => node.selected)
  if (selectedNodes.length === 0) return { nodes: [], edges: [], groupUpdates: [] }

  const idMap = new Map(selectedNodes.map((node) => [node.id, createId()]))
  const usedNames = allNames(nodes)
  const nodeClones = selectedNodes.map((node) => {
    const id = idMap.get(node.id) as string
    let raw = { ...node.data.raw, id } as CanvasNode
    const copyName = copyNameFor(node, ontology, usedNames)
    if (copyName) raw = renameClone(raw, copyName)
    if (raw.type === 'group') {
      const members = getGroupMembers(raw)
      if (members) {
        raw.app = {
          ...(raw.app ?? {}),
          groupMembers: members
            .map((memberId) => idMap.get(memberId))
            .filter((memberId): memberId is string => Boolean(memberId)),
        }
      }
    }
    return {
      ...withEntity(node, raw),
      id,
      position: { x: node.position.x + 40, y: node.position.y + 40 },
      selected: true,
    }
  })

  const groupUpdates: CanvasFlowNode[] = []
  for (const group of nodes) {
    if (group.type !== 'group' || idMap.has(group.id)) continue
    const members = getGroupMembers(group.data.raw)
    if (!members) continue
    const additions = selectedNodes
      .filter((node) => node.type !== 'group' && members.includes(node.id))
      .map((node) => idMap.get(node.id))
      .filter((id): id is string => Boolean(id))
    if (additions.length === 0) continue
    const raw = {
      ...group.data.raw,
      app: {
        ...(group.data.raw.app ?? {}),
        groupMembers: [...members, ...additions],
      },
    } as CanvasNode
    groupUpdates.push({ ...withEntity(group, raw), selected: false })
  }

  const edgeClones: CanvasFlowEdge[] = []
  for (const edge of edges) {
    const source = idMap.get(edge.source) ?? (edge.selected ? edge.source : undefined)
    const target = idMap.get(edge.target) ?? (edge.selected ? edge.target : undefined)
    if (!source || !target) continue
    if (!edge.selected && !(idMap.has(edge.source) && idMap.has(edge.target))) continue
    const raw = edge.data?.raw
    if (!raw) continue
    const id = createId()
    edgeClones.push({
      ...edge,
      id,
      source,
      target,
      selected: true,
      data: { ...edge.data, raw: { ...raw, id, fromNode: source, toNode: target } },
    })
  }

  return { nodes: nodeClones, edges: edgeClones, groupUpdates }
}
