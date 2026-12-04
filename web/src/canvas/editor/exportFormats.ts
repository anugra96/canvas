import type { DatabaseTarget, Platform } from '@canvas/contract'

export type ExportFormatId =
  | 'canvas'
  | 'image'
  | 'terraform'
  | 'openapi-yaml'
  | 'openapi-json'
  | 'sql'
  | 'dbml'
  | 'dictionary'

export type ExportSettingsAction = 'platform' | 'target'

export interface ExportFormatDescriptor {
  id: ExportFormatId
  label: string
  description: string
  copyable: boolean
  readiness: boolean
  fileName: (title: string) => string
  disabledReason?: string
  settingsAction?: ExportSettingsAction
}

function fileSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'canvas'
}

function fileFormat(
  id: ExportFormatId,
  label: string,
  description: string,
  extension: string,
  copyable = true,
  readiness = true,
): ExportFormatDescriptor {
  return {
    id,
    label,
    description,
    copyable,
    readiness,
    fileName: (title) => `${fileSlug(title)}${extension}`,
  }
}

const CANVAS_FILE = fileFormat(
  'canvas',
  'Canvas file',
  'The design file; opens in Canvas and Obsidian.',
  '.canvas',
  true,
  false,
)

const IMAGE_FILE = fileFormat(
  'image',
  'Image (PNG)',
  'A screenshot of the canvas; paste it into docs or a design tool.',
  '.png',
  false,
  false,
)

export function exportFormats({
  profileId,
  platform,
  databaseTarget,
}: {
  profileId: string
  platform?: Platform
  databaseTarget?: DatabaseTarget
}): ExportFormatDescriptor[] {
  if (profileId === 'systems') {
    const terraform = fileFormat(
      'terraform',
      'Terraform (AWS)',
      'AWS main.tf; you provide the VPC, subnets, container images, and HTTPS certificates.',
      '.tf',
    )
    return [
      platform === 'aws'
        ? terraform
        : {
          ...terraform,
          disabledReason: 'Choose AWS in Settings',
          settingsAction: 'platform' as const,
        },
      CANVAS_FILE,
      IMAGE_FILE,
    ]
  }

  if (profileId === 'api') {
    return [
      fileFormat(
        'openapi-yaml',
        'OpenAPI 3.1 YAML',
        'OpenAPI YAML; Swagger UI, Postman, and code generators.',
        '.yaml',
      ),
      fileFormat(
        'openapi-json',
        'OpenAPI 3.1 JSON',
        'OpenAPI JSON; the same tools as YAML.',
        '.json',
      ),
      CANVAS_FILE,
      IMAGE_FILE,
    ]
  }

  if (profileId === 'database') {
    const sql = fileFormat(
      'sql',
      'SQL DDL',
      'CREATE TABLE DDL for the target; psql, sqlite3, or a migration tool.',
      '.sql',
    )
    return [
      databaseTarget === 'postgres' || databaseTarget === 'sqlite'
        ? sql
        : {
          ...sql,
          disabledReason: 'Choose a target in Settings',
          settingsAction: 'target' as const,
        },
      fileFormat(
        'dbml',
        'DBML',
        'Database markup; dbdiagram, ChartDB, and DrawDB.',
        '.dbml',
      ),
      fileFormat(
        'dictionary',
        'Data dictionary',
        'Markdown with a Mermaid ER diagram; read it in Git or a wiki.',
        '-dictionary.md',
      ),
      CANVAS_FILE,
      IMAGE_FILE,
    ]
  }

  return [CANVAS_FILE, IMAGE_FILE]
}
