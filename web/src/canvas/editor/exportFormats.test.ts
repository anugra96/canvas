import { describe, expect, it } from 'vitest'

import { exportFormats } from './exportFormats'

type RowExpectation = {
  id: string
  copyable: boolean
  disabledReason?: string
  settingsAction?: string
}

const cases: Array<{
  name: string
  profileId: string
  platform?: 'aws'
  databaseTarget?: 'postgres' | 'sqlite'
  rows: RowExpectation[]
}> = [
  {
    name: 'raw canvas has only the file and image rows',
    profileId: 'raw',
    rows: [
      { id: 'canvas', copyable: true },
      { id: 'image', copyable: false },
    ],
  },
  {
    name: 'Systems without a platform disables Terraform with the settings reason',
    profileId: 'systems',
    rows: [
      {
        id: 'terraform',
        copyable: true,
        disabledReason: 'Choose AWS in Settings',
        settingsAction: 'platform',
      },
      { id: 'canvas', copyable: true },
      { id: 'image', copyable: false },
    ],
  },
  {
    name: 'Systems with AWS enables Terraform and still offers the file and image rows',
    profileId: 'systems',
    platform: 'aws',
    rows: [
      { id: 'terraform', copyable: true },
      { id: 'canvas', copyable: true },
      { id: 'image', copyable: false },
    ],
  },
  {
    name: 'API lists both OpenAPI formats, the file, and the image',
    profileId: 'api',
    rows: [
      { id: 'openapi-yaml', copyable: true },
      { id: 'openapi-json', copyable: true },
      { id: 'canvas', copyable: true },
      { id: 'image', copyable: false },
    ],
  },
  {
    name: 'Database without a target disables SQL with the settings reason',
    profileId: 'database',
    rows: [
      {
        id: 'sql',
        copyable: true,
        disabledReason: 'Choose a target in Settings',
        settingsAction: 'target',
      },
      { id: 'dbml', copyable: true },
      { id: 'dictionary', copyable: true },
      { id: 'canvas', copyable: true },
      { id: 'image', copyable: false },
    ],
  },
  {
    name: 'Database with PostgreSQL enables SQL and keeps DBML and the dictionary',
    profileId: 'database',
    databaseTarget: 'postgres',
    rows: [
      { id: 'sql', copyable: true },
      { id: 'dbml', copyable: true },
      { id: 'dictionary', copyable: true },
      { id: 'canvas', copyable: true },
      { id: 'image', copyable: false },
    ],
  },
  {
    name: 'Database with SQLite enables SQL',
    profileId: 'database',
    databaseTarget: 'sqlite',
    rows: [
      { id: 'sql', copyable: true },
      { id: 'dbml', copyable: true },
      { id: 'dictionary', copyable: true },
      { id: 'canvas', copyable: true },
      { id: 'image', copyable: false },
    ],
  },
]

describe('export format descriptors', () => {
  it.each(cases)('$name', ({ profileId, platform, databaseTarget, rows }) => {
    const formats = exportFormats({ profileId, platform, databaseTarget })
    expect(formats.map((format) => ({
      id: format.id,
      copyable: format.copyable,
      ...(format.disabledReason ? { disabledReason: format.disabledReason } : {}),
      ...(format.settingsAction ? { settingsAction: format.settingsAction } : {}),
    }))).toEqual(rows)
    for (const format of formats) {
      expect(format.label.trim()).not.toBe('')
      expect(format.description.trim()).not.toBe('')
      expect(format.fileName('Payments platform')).toMatch(/\.[a-z0-9]+$/)
    }
  })

  it('names files after the canvas title', () => {
    const names = Object.fromEntries(exportFormats({
      profileId: 'database',
      platform: 'aws',
      databaseTarget: 'postgres',
    }).map((format) => [format.id, format.fileName('Payments platform')]))

    expect(names).toEqual({
      sql: 'payments-platform.sql',
      dbml: 'payments-platform.dbml',
      dictionary: 'payments-platform-dictionary.md',
      canvas: 'payments-platform.canvas',
      image: 'payments-platform.png',
    })
    expect(exportFormats({ profileId: 'systems', platform: 'aws' })
      .find((format) => format.id === 'terraform')?.fileName('Payments platform'))
      .toBe('payments-platform.tf')
    expect(exportFormats({ profileId: 'api' })
      .find((format) => format.id === 'openapi-yaml')?.fileName('Payments API'))
      .toBe('payments-api.yaml')
  })
})

describe('export readiness', () => {
  it.each([
    {
      name: 'Systems with AWS shows readiness for Terraform only',
      profileId: 'systems',
      platform: 'aws' as const,
      expected: { terraform: true, canvas: false, image: false },
    },
    {
      name: 'API shows readiness for OpenAPI only',
      profileId: 'api',
      expected: { 'openapi-yaml': true, 'openapi-json': true, canvas: false, image: false },
    },
    {
      name: 'Database with PostgreSQL shows readiness for build formats only',
      profileId: 'database',
      databaseTarget: 'postgres' as const,
      expected: { sql: true, dbml: true, dictionary: true, canvas: false, image: false },
    },
  ])('$name', ({ profileId, platform, databaseTarget, expected }) => {
    const formats = exportFormats({ profileId, platform, databaseTarget })
    expect(Object.fromEntries(formats.map((format) => [format.id, format.readiness]))).toEqual(expected)
  })
})
