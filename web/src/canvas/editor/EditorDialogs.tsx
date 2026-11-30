import { getCanvasLinks, type MergeConflict } from '@canvas/contract'
import type { CanvasGraphState } from './graph/useCanvasGraph'
import type { CanvasCaptureState } from './capture/useCanvasCapture'
import type { CanvasLinksState } from './links/useCanvasLinks'
import { CanvasLinksDialog } from './CanvasLinksDialog'
import { CanvasNameDialog } from '../../CanvasNameDialog'
import { DerivedViewsDialog } from './DerivedViewsDialog'
import { KeyboardShortcutsDialog } from './KeyboardShortcutsDialog'
import { NodeSizeDialog } from './NodeSizeDialog'
import { ScreenshotDialog } from './ScreenshotDialog'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { nodeDimensions, type CanvasFlowEdge, type CanvasFlowNode } from '../model/adapter'
import type { CanvasCommand } from './commands'
import type { LevelNumber, Ontology } from '@canvas/contract'

const SETTING_CONFLICT_LABELS: Record<string, string> = {
  reviewMode: 'Review mode',
  districts: 'Ownership checks',
  platform: 'Platform',
  target: 'Database target',
  validationSuppressions: 'Ignored warnings',
}

function conflictLabel(conflict: MergeConflict): string {
  if (conflict.kind !== 'setting') return conflict.id
  return SETTING_CONFLICT_LABELS[conflict.id] ?? conflict.id
}

interface EditorDialogsProps {
  documentId: string
  title: string
  nodes: CanvasFlowNode[]
  edges: CanvasFlowEdge[]
  ontology: Ontology
  isSystems: boolean
  isApi: boolean
  trail: Array<{ id: string; label: string }>
  commands: CanvasCommand[]
  conflicts: MergeConflict[]
  leavePrompt: string | null
  onReloadLatest: () => void
  onKeepMine: () => void
  onRetryLeave: () => void
  onDiscardLeave: () => void
  onStayOnCanvas: () => void
  graph: CanvasGraphState
  capture: CanvasCaptureState
  links: CanvasLinksState
  helpOpen: boolean
  setHelpOpen: (open: boolean) => void
  viewsOpen: boolean
  setViewsOpen: (open: boolean) => void
  viewsLevel?: LevelNumber
  onShowInCanvas?: (id: string) => void
  guardExport?: (label: string, run: () => void) => void
  renameOpen: boolean
  setRenameOpen: (open: boolean) => void
  renameBusy: boolean
  renameCanvas: (title: string) => Promise<void>
}

export function EditorDialogs({
  documentId,
  title,
  nodes,
  edges,
  ontology,
  isSystems,
  isApi,
  trail,
  commands,
  conflicts,
  leavePrompt,
  onReloadLatest,
  onKeepMine,
  onRetryLeave,
  onDiscardLeave,
  onStayOnCanvas,
  graph,
  capture,
  links,
  helpOpen,
  setHelpOpen,
  viewsOpen,
  setViewsOpen,
  viewsLevel,
  onShowInCanvas,
  guardExport,
  renameOpen,
  setRenameOpen,
  renameBusy,
  renameCanvas,
}: EditorDialogsProps) {
  return (
    <>
      {conflicts.length > 0 && (
        <div className="conflict-bar" role="alertdialog" aria-label="Merge conflict">
          <div>
            <strong>Merge conflict</strong>
            <span>
              {conflicts.length} item{conflicts.length === 1 ? '' : 's'} changed in both places
              {conflicts.some((conflict) => conflict.kind === 'setting')
                ? `: ${[...new Set(conflicts
                  .filter((conflict) => conflict.kind === 'setting')
                  .map(conflictLabel))].join(', ')}`
                : ''}.
            </span>
          </div>
          <button className="button" onClick={onReloadLatest}>Reload latest</button>
          <button className="button primary" onClick={onKeepMine}>Keep my version</button>
        </div>
      )}

      {leavePrompt && (
        <UnsavedChangesDialog
          reason={leavePrompt}
          onTryAgain={onRetryLeave}
          onDiscard={onDiscardLeave}
          onStay={onStayOnCanvas}
        />
      )}

      {graph.singleSelectedNode && graph.sizeDialogOpen && (
        <NodeSizeDialog
          key={graph.singleSelectedNode.id}
          label={graph.singleSelectedNode.type === 'group' ? 'group' : 'card'}
          width={nodeDimensions(graph.singleSelectedNode).width}
          height={nodeDimensions(graph.singleSelectedNode).height}
          onApply={(width, height) => {
            graph.resizeNode(graph.singleSelectedNode!.id, width, height)
            graph.setSizeDialogOpen(false)
          }}
          onClose={() => graph.setSizeDialogOpen(false)}
        />
      )}

      <ScreenshotDialog
        open={capture.screenshotOpen}
        busy={capture.screenshotBusy}
        scale={capture.screenshotScale}
        error={capture.screenshotError}
        onScaleChange={capture.setScreenshotScale}
        onFull={() => { void capture.captureFull() }}
        onSelect={capture.beginAreaSelection}
        onClose={capture.closeScreenshot}
      />

      <KeyboardShortcutsDialog open={helpOpen} onClose={() => setHelpOpen(false)} commands={commands} />

      {isSystems && (
        <DerivedViewsDialog
          open={viewsOpen}
          title={title}
          nodes={nodes}
          edges={edges}
          ontology={ontology}
          profileId={isApi ? 'api' : 'systems'}
          initialLevel={viewsLevel}
          onShowInCanvas={onShowInCanvas}
          guardExport={guardExport}
          onClose={() => setViewsOpen(false)}
        />
      )}

      {links.canvasLinkNode && (
        <CanvasLinksDialog
          nodeName={links.canvasLinkNodeName}
          links={getCanvasLinks(links.canvasLinkNode.data.raw)}
          currentCanvasId={documentId}
          trailIds={trail.map((entry) => entry.id)}
          canvases={links.canvasOptions}
          loading={links.canvasOptionsLoading}
          error={links.canvasOptionsError}
          onClose={links.closeCanvasLinks}
          onOpen={links.openLinkedCanvas}
          onLinkExisting={links.linkExistingCanvas}
          onUnlink={links.unlinkCanvas}
          onLabel={links.relabelCanvas}
          onCreateNew={links.createLinkedCanvas}
        />
      )}

      {renameOpen && (
        <CanvasNameDialog
          heading="Rename canvas"
          initialValue={title}
          confirmLabel="Save"
          busy={renameBusy}
          onConfirm={(nextTitle) => void renameCanvas(nextTitle)}
          onCancel={() => setRenameOpen(false)}
        />
      )}
    </>
  )
}
