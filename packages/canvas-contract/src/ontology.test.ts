import { describe, expect, it } from 'vitest'

import {
  DEFAULT_ONTOLOGY,
  emptyEntityFields,
  entityTitle,
  findEntityType,
  getCanvasLinks,
  getEntityMeta,
  ontologyFieldVisible,
  renderEntityMarkdown,
} from './ontology'

describe('default ontology', () => {
  it('has unique entity, field, and relation identifiers', () => {
    const entityIds = DEFAULT_ONTOLOGY.entityTypes.map((entity) => entity.id)
    const relationIds = DEFAULT_ONTOLOGY.relationTypes.map((relation) => relation.id)
    expect(new Set(entityIds).size).toBe(entityIds.length)
    expect(new Set(relationIds).size).toBe(relationIds.length)

    for (const entity of DEFAULT_ONTOLOGY.entityTypes) {
      const fieldIds = entity.fields.map((field) => field.key)
      expect(new Set(fieldIds).size).toBe(fieldIds.length)
      expect(fieldIds).toContain(entity.fields.find((field) => field.primary)?.key)
    }
  })

  it('offers storage as a System kind', () => {
    const system = findEntityType(DEFAULT_ONTOLOGY, 'system')
    const kind = system?.fields.find((field) => field.key === 'kind')
    expect(kind?.options).toContain('storage')
  })

  it('shows Runs on and Schedule only for the job and compute kinds on an AWS canvas', () => {
    const system = findEntityType(DEFAULT_ONTOLOGY, 'system')
    const runsOn = system?.fields.find((field) => field.key === 'runsOn')
    expect(runsOn).toMatchObject({
      label: 'Runs on',
      options: ['ecs_fargate', 'lambda'],
      defaultValue: 'ecs_fargate',
      showWhen: {
        field: 'kind',
        values: ['service', 'api', 'worker', 'job'],
        platform: 'aws',
      },
    })
    const schedule = system?.fields.find((field) => field.key === 'schedule')
    expect(schedule).toMatchObject({
      label: 'Schedule',
      type: 'text',
      placeholder: 'rate(1 day) or cron(0 3 * * ? *)',
      showWhen: {
        field: 'kind',
        values: ['job'],
        platform: 'aws',
      },
    })
    if (!runsOn || !schedule) return

    const runsOnCases: Array<{ kind: string; platform?: 'aws'; visible: boolean }> = [
      { kind: 'database', platform: 'aws', visible: false },
      { kind: 'queue', platform: 'aws', visible: false },
      { kind: 'job', visible: false },
      { kind: 'job', platform: 'aws', visible: true },
      { kind: 'service', visible: false },
      { kind: 'service', platform: 'aws', visible: true },
      { kind: 'api', platform: 'aws', visible: true },
      { kind: 'worker', platform: 'aws', visible: true },
    ]

    for (const item of runsOnCases) {
      expect(
        ontologyFieldVisible(runsOn, { kind: item.kind }, item.platform),
        `Runs on for ${item.kind} on ${item.platform ?? 'no platform'}`,
      ).toBe(item.visible)
    }

    const scheduleCases: Array<{ kind: string; platform?: 'aws'; visible: boolean }> = [
      { kind: 'job', platform: 'aws', visible: true },
      { kind: 'job', visible: false },
      { kind: 'service', platform: 'aws', visible: false },
    ]

    for (const item of scheduleCases) {
      expect(
        ontologyFieldVisible(schedule, { kind: item.kind }, item.platform),
        `Schedule for ${item.kind} on ${item.platform ?? 'no platform'}`,
      ).toBe(item.visible)
    }
  })

  it('renders structured fields into an obsidian-friendly markdown summary', () => {
    const repository = findEntityType(DEFAULT_ONTOLOGY, 'repository')
    expect(repository).toBeTruthy()
    if (!repository) return

    const fields = emptyEntityFields(repository)
    fields.name = 'Canvas Engine'
    fields.owner = 'Forge'
    fields.url = 'https://github.com/Canvas-Wildfire/app-engine'

    expect(entityTitle(repository, fields)).toBe('Canvas Engine')
    const markdown = renderEntityMarkdown(repository, fields)
    expect(markdown).toContain('## Repository: Canvas Engine')
    expect(markdown).toContain('- **Owner:** Forge')
    expect(markdown).toContain('- **URL:** https://github.com/Canvas-Wildfire/app-engine')
  })

  it('keeps schema source out of the markdown summary', () => {
    const schema = findEntityType(DEFAULT_ONTOLOGY, 'schema')
    expect(schema).toBeTruthy()
    if (!schema) return
    const fields = emptyEntityFields(schema)
    fields.name = 'Order'
    fields.owner = 'Tower'
    fields.source = '{"type":"object","properties":{"id":{"type":"string"}}}'
    const markdown = renderEntityMarkdown(schema, fields)
    expect(markdown).toContain('## Schema: Order')
    expect(markdown).toContain('- **Owner:** Tower')
    expect(markdown).not.toContain('properties')
  })

  it('parses linked canvas metadata from any card extension', () => {
    expect(getCanvasLinks({
      app: {
        canvasLinks: [
          { id: 'link-1', canvasId: 'canvas-1', label: 'Process documentation' },
        ],
      },
    })).toEqual([
      { id: 'link-1', canvasId: 'canvas-1', label: 'Process documentation' },
    ])
    expect(getCanvasLinks({ app: { canvasLinks: [] } })).toEqual([])
    expect(getCanvasLinks({})).toEqual([])
  })

  it('parses entity metadata from a node extension', () => {
    const meta = getEntityMeta({
      app: {
        entityType: 'system',
        fields: { name: 'Postgres', environment: 'production' },
      },
    })
    expect(meta).toEqual({
      entityType: 'system',
      fields: { name: 'Postgres', environment: 'production' },
    })
  })
})
