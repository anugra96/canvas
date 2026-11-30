import { Copy, Download, X } from 'lucide-react'
import { useEffect } from 'react'

import type { DatabaseTarget, DesignReadiness, Platform } from '@canvas/contract'

import {
  exportFormats,
  type ExportFormatDescriptor,
  type ExportFormatId,
  type ExportSettingsAction,
} from './exportFormats'

export function ExportDialog({
  open,
  title,
  profileId,
  platform,
  databaseTarget,
  readiness,
  onClose,
  onReview,
  onSettings,
  onDownload,
  onCopy,
}: {
  open: boolean
  title: string
  profileId: string
  platform?: Platform
  databaseTarget?: DatabaseTarget
  readiness: DesignReadiness
  onClose: () => void
  onReview: () => void
  onSettings: (action: ExportSettingsAction) => void
  onDownload: (id: ExportFormatId) => void
  onCopy: (id: ExportFormatId) => void
}) {
  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose, open])

  if (!open) return null

  const formats = exportFormats({ profileId, platform, databaseTarget })
  const remaining = readiness.items.filter((item) => !item.done).length
  const state = readiness.ready ? 'Ready' : `${remaining} to finish`

  function actions(format: ExportFormatDescriptor) {
    if (format.disabledReason && format.settingsAction) {
      return (
        <button
          type="button"
          className="button"
          onClick={() => onSettings(format.settingsAction as ExportSettingsAction)}
        >
          {format.disabledReason}
        </button>
      )
    }
    return (
      <>
        <button
          type="button"
          className="button"
          aria-label={`Download ${format.label}`}
          disabled={Boolean(format.disabledReason)}
          onClick={() => {
            onDownload(format.id)
            onClose()
          }}
        >
          <Download size={14} />
          Download
        </button>
        {format.copyable && (
          <button
            type="button"
            className="button"
            aria-label={`Copy ${format.label}`}
            disabled={Boolean(format.disabledReason)}
            onClick={() => {
              onCopy(format.id)
              onClose()
            }}
          >
            <Copy size={14} />
            Copy
          </button>
        )}
      </>
    )
  }

  return (
    <div
      className="name-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="name-dialog export-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Export"
      >
        <header className="name-dialog-head">
          <div>
            <span className="name-dialog-kicker"><Download size={13} /> {title}</span>
            <h2>Export</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close export">
            <X size={16} />
          </button>
        </header>

        <ul className="export-list">
          {formats.map((format) => (
            <li key={format.id} className="export-row" aria-label={format.label}>
              <div className="export-row-copy">
                <strong>{format.label}</strong>
                <small>{format.description}</small>
              </div>
              <div className="export-row-state">
                {format.disabledReason ? (
                  <span className="export-state blocked">{format.disabledReason}</span>
                ) : format.readiness ? (
                  <>
                    <span className={`export-state ${readiness.ready ? 'ready' : 'pending'}`}>
                      {state}
                    </span>
                    {!readiness.ready && (
                      <button
                        type="button"
                        className="validation-link-button"
                        aria-label={`Review for ${format.label}`}
                        onClick={onReview}
                      >
                        Review
                      </button>
                    )}
                  </>
                ) : null}
              </div>
              <div className="export-row-actions">{actions(format)}</div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
