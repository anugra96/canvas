import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'

export function UnsavedChangesDialog({
  reason,
  onTryAgain,
  onDiscard,
  onStay,
}: {
  reason: string
  onTryAgain: () => void
  onDiscard: () => void
  onStay: () => void
}) {
  const stayRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    stayRef.current?.focus()
  }, [])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onStay()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onStay])

  return (
    <div
      className="publish-blocked-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onStay()
      }}
    >
      <section className="publish-blocked-dialog" role="dialog" aria-modal="true" aria-label="Unsaved changes">
        <header>
          <div>
            <span className="validation-panel-kicker">Save</span>
            <h2>Unsaved changes</h2>
            <p>{reason}</p>
          </div>
          <button type="button" className="icon-button" onClick={onStay} aria-label="Close unsaved changes">
            <X size={16} />
          </button>
        </header>
        <div className="publish-blocked-list">
          <div className="publish-blocked-actions">
            <button type="button" className="button" onClick={onTryAgain}>Try again</button>
            <button type="button" className="button" onClick={onDiscard}>Leave without saving</button>
            <button ref={stayRef} type="button" className="button primary" onClick={onStay}>Stay</button>
          </div>
        </div>
      </section>
    </div>
  )
}
