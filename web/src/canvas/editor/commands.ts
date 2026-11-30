import {
  AlertTriangle,
  ArrowLeft,
  Boxes,
  Box,
  Copy,
  Download,
  GitCompareArrows,
  Group as GroupIcon,
  Keyboard,
  LayoutGrid,
  Maximize2,
  MousePointer2,
  Move,
  PanelsTopLeft,
  PenLine,
  Settings as SettingsIcon,
  ShieldAlert,
  Redo2,
  Save,
  ShieldCheck,
  StickyNote,
  Type,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react'

import type { ShortcutBinding } from './commandShortcuts'
import type { DatabaseTarget, DesignReadiness } from '@canvas/contract'

type CommandSurface = 'bar' | 'add' | 'overflow' | 'shortcut'

export interface CanvasCommand {
  id: string
  label: string
  ariaLabel?: string
  icon: LucideIcon
  surface: CommandSurface
  shortcut?: string[]
  bindings?: ShortcutBinding[]
  available: boolean
  disabled?: boolean
  description?: string
  tone?: 'warning' | 'error' | 'valid'
  section?: 'layout' | 'export' | 'help'
  run: (event?: { key?: string; shiftKey?: boolean }) => void
}

interface CanvasCommandInput {
  backLabel: string
  isSystems: boolean
  profileId: string
  databaseTarget: DatabaseTarget | undefined
  readiness: DesignReadiness
  errorCount: number
  canUndo: boolean
  canRedo: boolean
  resourceCount: number
  availableEntityTypes: Array<{ id: string; label: string }>
  onBack: () => void
  onRename: () => void
  onAddCard: () => void
  onAddEntity: (entityTypeId: string) => void
  onViews: () => void
  onReview: () => void
  onUndo: () => void
  onRedo: () => void
  onSave: () => void
  onReplan: () => void
  onTidyApi: () => void
  onTidyDatabase: () => void
  onFitCards: () => void
  onFitView: () => void
  onExport: () => void
  onAddResource: () => void
  onStandardErrors: () => void
  selectedEndpointCount: number
  onSettings: () => void
  onCompare: () => void
  onHelp: () => void
  onDuplicate: () => void
  onSelectAll: () => void
  onGroup: () => void
  onNudge: (dx: number, dy: number) => void
  onZoomSelection: () => void
  onDismiss: () => void
}

function profileHasReview(profileId: string): boolean {
  return profileId === 'systems' || profileId === 'api' || profileId === 'database'
}

function reviewCommand(input: CanvasCommandInput): CanvasCommand {
  const remaining = input.readiness.items.filter((item) => !item.done).length
  const label = input.readiness.ready ? 'Ready to export' : `${remaining} to finish`
  return {
    id: 'review',
    label,
    ariaLabel: `Review: ${label}`,
    icon: input.readiness.ready ? ShieldCheck : AlertTriangle,
    surface: 'bar',
    available: profileHasReview(input.profileId),
    tone: input.readiness.ready ? 'valid' : input.errorCount > 0 ? 'error' : 'warning',
    run: input.onReview,
  }
}

const ADD_ORDER: Record<string, string[]> = {
  systems: ['system', 'actor', 'repository', 'artifact', 'schema', 'note'],
  api: ['resource', 'endpoint', 'schema', 'security_scheme', 'api_definition', 'note'],
  database: ['table', 'db_enum', 'db_schema', 'note'],
}

const ADD_LABELS: Record<string, string> = {
  api_definition: 'API details',
  db_schema: 'Schema (namespace)',
}

function addDescription(profileId: string, entityTypeId: string): string | undefined {
  if (entityTypeId === 'schema') {
    return profileId === 'api'
      ? 'A JSON Schema request or response body.'
      : 'A JSON Schema contract shared between systems'
  }
  return {
    system: 'A service, API, database, queue, worker, or job.',
    actor: 'A person, role, or team that uses or owns the system.',
    repository: 'The code that builds and ships a system.',
    artifact: 'A versioned image, manifest, or other deliverable.',
    note: 'A decision, risk, or question to remember.',
    table: 'Rows and columns with keys, indexes, and relationships.',
    db_enum: 'A named list of allowed values.',
    db_schema: 'A PostgreSQL namespace that groups tables.',
    resource: 'A group of endpoints for one thing, like payments.',
    endpoint: 'One HTTP method and path.',
    security_scheme: 'An OpenAPI security scheme for the API.',
    api_definition: 'The OpenAPI title, version, servers, and owner.',
  }[entityTypeId]
}

function addEntityCommand(
  input: CanvasCommandInput,
  entityType: { id: string; label: string },
): CanvasCommand {
  const needsResource = input.profileId === 'api'
    && entityType.id === 'endpoint'
    && input.resourceCount === 0
  return {
    id: `add.entity.${entityType.id}`,
    label: ADD_LABELS[entityType.id] ?? entityType.label,
    icon: entityType.id === 'note' ? StickyNote : Box,
    surface: 'add',
    available: true,
    disabled: needsResource,
    description: needsResource ? 'Add a resource first' : addDescription(input.profileId, entityType.id),
    run: () => input.onAddEntity(entityType.id),
  }
}

function addCommands(input: CanvasCommandInput): CanvasCommand[] {
  if (!(input.profileId in ADD_ORDER)) {
    return [
      {
        id: 'add.card',
        label: 'Text card',
        icon: Type,
        surface: 'add',
        available: true,
        run: input.onAddCard,
      },
      ...input.availableEntityTypes.map((entityType) => addEntityCommand(input, entityType)),
    ]
  }
  return ADD_ORDER[input.profileId]!.flatMap((entityTypeId) => {
    if (input.profileId === 'api' && entityTypeId === 'resource') {
      return [{
        id: 'add.api-resource',
        label: 'Resource',
        icon: Boxes,
        surface: 'add' as const,
        available: true,
        description: addDescription(input.profileId, 'resource'),
        run: input.onAddResource,
      }]
    }
    const entityType = input.availableEntityTypes.find((candidate) => candidate.id === entityTypeId)
    return entityType ? [addEntityCommand(input, entityType)] : []
  })
}

export function useCanvasCommands(input: CanvasCommandInput): CanvasCommand[] {
  return [
    {
      id: 'back',
      label: input.backLabel,
      icon: ArrowLeft,
      surface: 'bar',
      available: true,
      run: input.onBack,
    },
    {
      id: 'rename',
      label: 'Rename canvas',
      icon: PenLine,
      surface: 'bar',
      available: true,
      run: input.onRename,
    },
    ...addCommands(input),
    {
      id: 'settings',
      label: 'Settings',
      icon: SettingsIcon,
      surface: 'overflow',
      available: input.profileId === 'systems' || input.profileId === 'database',
      run: input.onSettings,
    },
    {
      id: 'views',
      label: 'Views',
      icon: PanelsTopLeft,
      surface: 'bar',
      available: input.isSystems && input.profileId !== 'database',
      run: input.onViews,
    },
    reviewCommand(input),
    {
      id: 'undo',
      label: 'Undo',
      icon: Undo2,
      surface: 'bar',
      shortcut: ['⌘/Ctrl', 'Z'],
      bindings: [{ key: 'z', primary: true, shift: false }],
      available: true,
      disabled: !input.canUndo,
      run: input.onUndo,
    },
    {
      id: 'redo',
      label: 'Redo',
      icon: Redo2,
      surface: 'bar',
      shortcut: ['⌘/Ctrl', 'Shift', 'Z'],
      bindings: [
        { key: 'z', primary: true, shift: true },
        { key: 'y', primary: true, shift: false },
      ],
      available: true,
      disabled: !input.canRedo,
      run: input.onRedo,
    },
    {
      id: 'save',
      label: 'Save now',
      icon: Save,
      surface: 'shortcut',
      shortcut: ['⌘/Ctrl', 'S'],
      bindings: [{ key: 's', primary: true, allowInEditable: true }],
      available: true,
      run: input.onSave,
    },
    {
      id: 'api.standard-errors',
      label: 'Standard errors',
      icon: ShieldAlert,
      surface: 'overflow',
      available: input.profileId === 'api',
      disabled: input.selectedEndpointCount === 0,
      run: input.onStandardErrors,
    },
    {
      id: 'layout.replan',
      label: 'Replan layout',
      icon: LayoutGrid,
      surface: 'overflow',
      section: 'layout',
      available: input.profileId !== 'api' && input.profileId !== 'database',
      run: input.onReplan,
    },
    {
      id: 'layout.tidy-api',
      label: 'Tidy API layout',
      icon: LayoutGrid,
      surface: 'overflow',
      section: 'layout',
      available: input.profileId === 'api',
      run: input.onTidyApi,
    },
    {
      id: 'layout.tidy-database',
      label: 'Tidy database layout',
      icon: LayoutGrid,
      surface: 'overflow',
      section: 'layout',
      available: input.profileId === 'database',
      run: input.onTidyDatabase,
    },
    {
      id: 'layout.fit-cards',
      label: 'Fit cards to content',
      icon: Maximize2,
      surface: 'overflow',
      section: 'layout',
      available: true,
      run: input.onFitCards,
    },
    {
      id: 'view.fit',
      label: 'Zoom to fit',
      icon: Maximize2,
      surface: 'overflow',
      shortcut: ['Shift', '1'],
      bindings: [{ code: 'Digit1', shift: true }],
      available: true,
      run: input.onFitView,
    },
    {
      id: 'api.compare',
      label: 'Compare…',
      icon: GitCompareArrows,
      surface: 'overflow',
      section: 'export',
      available: input.profileId === 'api',
      run: input.onCompare,
    },
    {
      id: 'export',
      label: 'Export',
      icon: Download,
      surface: 'bar',
      available: true,
      run: input.onExport,
    },
    {
      id: 'help.shortcuts',
      label: 'Keyboard shortcuts',
      icon: Keyboard,
      surface: 'overflow',
      section: 'help',
      shortcut: ['?'],
      bindings: [{ key: '?' }],
      available: true,
      run: input.onHelp,
    },
    {
      id: 'selection.duplicate',
      label: 'Duplicate selection',
      icon: Copy,
      surface: 'shortcut',
      shortcut: ['⌘/Ctrl', 'D'],
      bindings: [{ key: 'd', primary: true }],
      available: true,
      run: input.onDuplicate,
    },
    {
      id: 'selection.all',
      label: 'Select all',
      icon: MousePointer2,
      surface: 'shortcut',
      shortcut: ['⌘/Ctrl', 'A'],
      bindings: [{ key: 'a', primary: true }],
      available: true,
      run: input.onSelectAll,
    },
    {
      id: 'selection.group',
      label: 'Group selection',
      icon: GroupIcon,
      surface: 'shortcut',
      shortcut: ['⌘/Ctrl', 'G'],
      bindings: [{ key: 'g', primary: true }],
      available: true,
      run: input.onGroup,
    },
    {
      id: 'selection.nudge',
      label: 'Nudge selection (Shift = 1 px)',
      icon: Move,
      surface: 'shortcut',
      shortcut: ['Arrow'],
      bindings: [{ key: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] }],
      available: true,
      run: (event) => {
        const step = event?.shiftKey ? 1 : 10
        if (event?.key === 'ArrowLeft') input.onNudge(-step, 0)
        if (event?.key === 'ArrowRight') input.onNudge(step, 0)
        if (event?.key === 'ArrowUp') input.onNudge(0, -step)
        if (event?.key === 'ArrowDown') input.onNudge(0, step)
      },
    },
    {
      id: 'view.selection',
      label: 'Zoom to selection',
      icon: Maximize2,
      surface: 'shortcut',
      shortcut: ['Shift', '2'],
      bindings: [{ code: 'Digit2', shift: true }],
      available: true,
      run: input.onZoomSelection,
    },
    {
      id: 'editor.dismiss',
      label: 'Clear selection or close menu',
      icon: X,
      surface: 'shortcut',
      shortcut: ['Esc'],
      bindings: [{ key: 'Escape' }],
      available: true,
      run: input.onDismiss,
    },
  ]
}
