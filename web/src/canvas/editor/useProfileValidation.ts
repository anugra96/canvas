import { useMemo } from 'react'

import {
  levelReadiness,
  levelReadinessIssues,
  validateApiDesign,
  validateEndpointLinks,
  validateProfileCanvas,
  withCanvasDatabaseTarget,
  withCanvasDistricts,
  withCanvasPlatform,
  type CanvasProfile,
  type DatabaseTarget,
  type JsonCanvas,
  type Ontology,
  type Platform,
} from '@canvas/contract'

import { fromFlowCanvas, type CanvasFlowEdge, type CanvasFlowNode } from '../model/adapter'
import { validateApiExamples, validateApiOperations, validateSchemaContracts } from '../schema/jsonSchema'
import { validateSemanticRules } from '../semantics/semanticRules'

export function useProfileValidation({
  nodes,
  edges,
  baseCanvas,
  profile,
  ontology,
  isSystems,
  isApi,
  linkedEndpoints = new Map(),
  districtsEnabled = true,
  databaseTarget,
  platform,
}: {
  nodes: CanvasFlowNode[]
  edges: CanvasFlowEdge[]
  baseCanvas: JsonCanvas
  profile: CanvasProfile
  ontology: Ontology
  isSystems: boolean
  isApi: boolean
  linkedEndpoints?: ReadonlyMap<string, readonly string[]>
  districtsEnabled?: boolean
  databaseTarget?: DatabaseTarget
  platform?: Platform
}) {
  return useMemo(() => {
    if (!isSystems) {
      return { issues: [], levelReadiness: [], canvas: fromFlowCanvas(nodes, edges, baseCanvas) }
    }
    // The saved base canvas may hold older settings; validate with the current ones.
    const canvas = withCanvasPlatform(
      withCanvasDatabaseTarget(
        withCanvasDistricts(fromFlowCanvas(nodes, edges, baseCanvas), districtsEnabled),
        databaseTarget,
      ),
      platform,
    )
    const readiness = isApi || profile.id === 'database'
      ? []
      : levelReadiness(canvas.nodes ?? [], canvas.edges ?? [])
    return {
      issues: [
        ...validateProfileCanvas(canvas, profile, ontology),
        ...validateSchemaContracts(canvas.nodes ?? [], canvas.edges ?? [], new Date(), isApi ? 'api' : 'systems'),
        ...(isApi ? validateApiExamples(canvas.nodes ?? []) : []),
        ...(isApi ? validateApiOperations(canvas.nodes ?? []) : []),
        ...(isApi ? validateApiDesign(canvas) : []),
        ...validateEndpointLinks(canvas, linkedEndpoints),
        ...validateSemanticRules(canvas.nodes ?? [], canvas.edges ?? []),
        ...levelReadinessIssues(readiness),
      ],
      levelReadiness: readiness,
      canvas,
    }
  }, [baseCanvas, databaseTarget, districtsEnabled, edges, isApi, isSystems, linkedEndpoints, nodes, ontology, platform, profile])
}
