import { Settings, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import type { Platform } from '@canvas/contract'

export function SystemsSettingsDialog({
  initialPlatform,
  initialDistrictsEnabled,
  onSave,
  onClose,
}: {
  initialPlatform?: Platform
  initialDistrictsEnabled: boolean
  onSave: (platform: Platform | undefined, districtsEnabled: boolean) => void
  onClose: () => void
}) {
  const [platform, setPlatform] = useState<Platform | undefined>(initialPlatform)
  const [districtsEnabled, setDistrictsEnabled] = useState(initialDistrictsEnabled)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onCloseRef.current()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <div
      className="name-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <form
        className="name-dialog systems-settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Systems settings"
        onSubmit={(event) => {
          event.preventDefault()
          onSave(platform, districtsEnabled)
        }}
      >
        <header className="name-dialog-head">
          <div>
            <span className="name-dialog-kicker"><Settings size={13} /> Systems</span>
            <h2>Systems settings</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close systems settings">
            <X size={16} />
          </button>
        </header>

        <div className="database-settings-fields">
          <label className="entity-field">
            <span>Platform</span>
            <select
              value={platform ?? ''}
              onChange={(event) => setPlatform((event.target.value || undefined) as Platform | undefined)}
            >
              <option value="">Not chosen</option>
              <option value="aws">AWS</option>
            </select>
          </label>
          <p className="database-editor-hint">
            The platform adds deployable Review checks and the Terraform export.
          </p>
          <label className="entity-field systems-settings-check">
            <span>Ownership checks</span>
            <input
              type="checkbox"
              checked={districtsEnabled}
              onChange={(event) => setDistrictsEnabled(event.target.checked)}
            />
          </label>
          <p className="database-editor-hint">
            Group owners and ownership warnings apply when this is on.
          </p>
        </div>

        <div className="name-dialog-actions">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary">Save</button>
        </div>
      </form>
    </div>
  )
}
