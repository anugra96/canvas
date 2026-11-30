import type { CanvasEdge, CanvasNode, JsonCanvas } from './jsonCanvas'

export type MergeEntityKind = 'node' | 'edge' | 'setting'

export interface MergeConflict {
  kind: MergeEntityKind
  id: string
  reason: 'both-changed' | 'both-added' | 'delete-vs-edit'
  local?: CanvasNode | CanvasEdge
  remote?: CanvasNode | CanvasEdge
}

export interface MergeResult {
  canvas: JsonCanvas
  conflicts: MergeConflict[]
}

type Identified = { id: string }

function asArray<T>(value: T[] | undefined): T[] {
  return Array.isArray(value) ? value : []
}

function indexById<T extends Identified>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]))
}

export function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (typeof left !== typeof right) return false
  if (left === null || right === null) return false
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false
    if (left.length !== right.length) return false
    return left.every((item, index) => deepEqual(item, right[index]))
  }
  if (typeof left === 'object' && typeof right === 'object') {
    const leftRecord = left as Record<string, unknown>
    const rightRecord = right as Record<string, unknown>
    const leftKeys = Object.keys(leftRecord)
    const rightKeys = Object.keys(rightRecord)
    if (leftKeys.length !== rightKeys.length) return false
    return leftKeys.every(
      (key) => Object.prototype.hasOwnProperty.call(rightRecord, key)
        && deepEqual(leftRecord[key], rightRecord[key]),
    )
  }
  return false
}

function mergeFields<T extends Identified>(
  kind: MergeEntityKind,
  base: T,
  local: T,
  remote: T,
  conflicts: MergeConflict[],
): T {
  const result: Record<string, unknown> = { ...remote }
  const keys = new Set([
    ...Object.keys(base),
    ...Object.keys(local),
    ...Object.keys(remote),
  ])
  let conflict = false

  for (const key of keys) {
    if (key === 'id') continue
    const baseValue = (base as Record<string, unknown>)[key]
    const localValue = (local as Record<string, unknown>)[key]
    const remoteValue = (remote as Record<string, unknown>)[key]
    const localChanged = !deepEqual(localValue, baseValue)
    const remoteChanged = !deepEqual(remoteValue, baseValue)

    if (!localChanged) continue
    if (!remoteChanged) {
      result[key] = localValue
      continue
    }
    if (deepEqual(localValue, remoteValue)) continue
    conflict = true
  }

  if (conflict) {
    conflicts.push({
      kind,
      id: base.id,
      reason: 'both-changed',
      local: local as CanvasNode | CanvasEdge,
      remote: remote as CanvasNode | CanvasEdge,
    })
  }

  return result as T
}

function mergeEntities<T extends Identified>(
  kind: MergeEntityKind,
  baseItems: T[],
  localItems: T[],
  remoteItems: T[],
  conflicts: MergeConflict[],
): T[] {
  const base = indexById(baseItems)
  const local = indexById(localItems)
  const remote = indexById(remoteItems)
  const result: T[] = []
  const resultIds = new Set<string>()

  const add = (item: T) => {
    if (resultIds.has(item.id)) return
    result.push(item)
    resultIds.add(item.id)
  }

  for (const remoteItem of remoteItems) {
    const id = remoteItem.id
    const baseItem = base.get(id)
    const localItem = local.get(id)

    if (!baseItem) {
      if (localItem) {
        if (deepEqual(localItem, remoteItem)) {
          add(remoteItem)
        } else {
          conflicts.push({
            kind,
            id,
            reason: 'both-added',
            local: localItem as CanvasNode | CanvasEdge,
            remote: remoteItem as CanvasNode | CanvasEdge,
          })
          add(remoteItem)
        }
      } else {
        add(remoteItem)
      }
      continue
    }

    if (!localItem) {
      if (deepEqual(baseItem, remoteItem)) continue
      conflicts.push({
        kind,
        id,
        reason: 'delete-vs-edit',
        remote: remoteItem as CanvasNode | CanvasEdge,
      })
      add(remoteItem)
      continue
    }

    if (deepEqual(localItem, baseItem)) {
      add(remoteItem)
      continue
    }
    if (deepEqual(remoteItem, baseItem)) {
      add(localItem)
      continue
    }
    if (deepEqual(localItem, remoteItem)) {
      add(remoteItem)
      continue
    }
    add(mergeFields(kind, baseItem, localItem, remoteItem, conflicts))
  }

  for (const localItem of localItems) {
    const id = localItem.id
    if (remote.has(id)) continue
    const baseItem = base.get(id)
    if (baseItem) {
      if (deepEqual(localItem, baseItem)) continue
      conflicts.push({
        kind,
        id,
        reason: 'delete-vs-edit',
        local: localItem as CanvasNode | CanvasEdge,
      })
    }
    add(localItem)
  }

  return result
}

function pruneDanglingEdges(nodes: CanvasNode[], edges: CanvasEdge[]): CanvasEdge[] {
  const nodeIds = new Set(nodes.map((node) => node.id))
  return edges.filter((edge) => nodeIds.has(edge.fromNode) && nodeIds.has(edge.toNode))
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function setMergedValue(result: Record<string, unknown>, key: string, value: unknown): void {
  if (value === undefined) delete result[key]
  else result[key] = value
}

function suppressionFingerprint(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const fingerprint = (value as Record<string, unknown>).fingerprint
  return typeof fingerprint === 'string' ? fingerprint : undefined
}

function suppressionIdentity(value: unknown): string | undefined {
  const fingerprint = suppressionFingerprint(value)
  if (fingerprint === undefined) return undefined
  const record = value as Record<string, unknown>
  return JSON.stringify([fingerprint, record.code, record.targetId, record.reason])
}

function sameSuppression(left: unknown, right: unknown): boolean {
  return suppressionIdentity(left) === suppressionIdentity(right)
}

function mergeSuppressions(
  baseValue: unknown,
  localValue: unknown,
  remoteValue: unknown,
): { value: unknown[]; conflict: boolean } {
  const base = new Map<string, unknown>()
  const local = new Map<string, unknown>()
  const remote = new Map<string, unknown>()
  const order: string[] = []
  const addTo = (target: Map<string, unknown>, value: unknown) => {
    if (!Array.isArray(value)) return
    for (const item of value) {
      const fingerprint = suppressionFingerprint(item)
      if (!fingerprint) continue
      target.set(fingerprint, item)
      if (!order.includes(fingerprint)) order.push(fingerprint)
    }
  }
  addTo(base, baseValue)
  addTo(local, localValue)
  addTo(remote, remoteValue)

  const result: unknown[] = []
  let conflict = false
  for (const fingerprint of order) {
    const baseItem = base.get(fingerprint)
    const localItem = local.get(fingerprint)
    const remoteItem = remote.get(fingerprint)
    const localChanged = !sameSuppression(localItem, baseItem)
    const remoteChanged = !sameSuppression(remoteItem, baseItem)
    let item = remoteItem
    if (localChanged && !remoteChanged) {
      item = localItem
    } else if (localChanged && remoteChanged && !sameSuppression(localItem, remoteItem)) {
      conflict = true
    }
    if (item !== undefined) result.push(item)
  }
  return { value: result, conflict }
}

function mergeApp(
  base: JsonCanvas['app'],
  local: JsonCanvas['app'],
  remote: JsonCanvas['app'],
  conflicts: MergeConflict[],
): JsonCanvas['app'] | undefined {
  if (!base && !local && !remote) return undefined
  const baseApp = asRecord(base)
  const localApp = asRecord(local)
  const remoteApp = asRecord(remote)
  const result: Record<string, unknown> = { ...remoteApp }
  const keys = new Set([
    ...Object.keys(baseApp),
    ...Object.keys(localApp),
    ...Object.keys(remoteApp),
  ])

  for (const key of keys) {
    if (key === 'validationSuppressions') {
      const merged = mergeSuppressions(baseApp[key], localApp[key], remoteApp[key])
      setMergedValue(result, key, merged.value.length > 0 ? merged.value : undefined)
      if (merged.conflict) {
        conflicts.push({ kind: 'setting', id: key, reason: 'both-changed' })
      }
      continue
    }

    const baseValue = baseApp[key]
    const localValue = localApp[key]
    const remoteValue = remoteApp[key]
    const localChanged = !deepEqual(localValue, baseValue)
    const remoteChanged = !deepEqual(remoteValue, baseValue)
    if (localChanged && !remoteChanged) {
      setMergedValue(result, key, localValue)
    } else if (!localChanged && remoteChanged) {
      setMergedValue(result, key, remoteValue)
    } else if (localChanged && remoteChanged && !deepEqual(localValue, remoteValue)) {
      conflicts.push({ kind: 'setting', id: key, reason: 'both-changed' })
    }
  }

  return Object.keys(result).length > 0 ? result as JsonCanvas['app'] : undefined
}

function mergeTopLevel(
  base: JsonCanvas,
  local: JsonCanvas,
  remote: JsonCanvas,
  conflicts: MergeConflict[],
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...remote }
  const keys = new Set([
    ...Object.keys(base),
    ...Object.keys(local),
    ...Object.keys(remote),
  ])
  for (const key of keys) {
    if (key === 'nodes' || key === 'edges') continue
    if (key === 'app') {
      const app = mergeApp(base.app, local.app, remote.app, conflicts)
      setMergedValue(result, key, app)
      continue
    }
    const baseValue = base[key]
    const localValue = local[key]
    const remoteValue = remote[key]
    const localChanged = !deepEqual(localValue, baseValue)
    const remoteChanged = !deepEqual(remoteValue, baseValue)
    if (localChanged && !remoteChanged) result[key] = localValue
    else if (!localChanged && remoteChanged) result[key] = remoteValue
  }
  return result
}

export function mergeCanvas(
  base: JsonCanvas,
  local: JsonCanvas,
  remote: JsonCanvas,
): MergeResult {
  const conflicts: MergeConflict[] = []
  const baseNodes = asArray(base.nodes)
  const localNodes = asArray(local.nodes)
  const remoteNodes = asArray(remote.nodes)
  const baseEdges = asArray(base.edges)
  const localEdges = asArray(local.edges)
  const remoteEdges = asArray(remote.edges)

  const nodes = mergeEntities('node', baseNodes, localNodes, remoteNodes, conflicts)
  const mergedEdges = mergeEntities('edge', baseEdges, localEdges, remoteEdges, conflicts)
  const edges = pruneDanglingEdges(nodes, mergedEdges)

  return {
    canvas: {
      ...mergeTopLevel(base, local, remote, conflicts),
      nodes,
      edges,
    } as JsonCanvas,
    conflicts,
  }
}
