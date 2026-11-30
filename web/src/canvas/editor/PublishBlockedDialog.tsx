import { AlertTriangle, X } from 'lucide-react'
import { useState } from 'react'

import type { CanvasProfileIssue } from '@canvas/contract'

import { profileIssueCopy } from './validationPresentation'
import { IGNORE_REASONS, type IgnoreReason } from './validationSuppressions'

function BlockedIssue({
  issue,
  onFix,
  onIgnore,
}: {
  issue: CanvasProfileIssue
  onFix: () => void
  onIgnore: (reason: IgnoreReason) => void
}) {
  const [reason, setReason] = useState<IgnoreReason>(IGNORE_REASONS[0])
  const [moreOpen, setMoreOpen] = useState(false)
  const copy = profileIssueCopy(issue.code)
  return (
    <div className="publish-blocked-issue" data-issue-code={issue.code}>
      <div>
        <strong>{copy.label}</strong>
        <span>{copy.why}</span>
      </div>
      <div className="publish-blocked-actions">
        <button type="button" className="button primary" onClick={onFix}>Fix</button>
        <button
          type="button"
          className="validation-link-button"
          aria-expanded={moreOpen}
          aria-label={`More actions for ${copy.label}`}
          onClick={() => setMoreOpen((open) => !open)}
        >
          More
        </button>
      </div>
      {moreOpen && (
        <div className="publish-blocked-more">
          <select
            aria-label={`Ignore reason for ${copy.label}`}
            value={reason}
            onChange={(event) => setReason(event.target.value as IgnoreReason)}
          >
            {IGNORE_REASONS.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
          <button type="button" className="validation-link-button" onClick={() => onIgnore(reason)}>
            Ignore
          </button>
          <button type="button" className="validation-link-button muted" onClick={() => setMoreOpen(false)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}

export function PublishBlockedDialog({
  label,
  issues,
  onFix,
  onIgnore,
  onClose,
}: {
  label: string
  issues: CanvasProfileIssue[]
  onFix: (issue: CanvasProfileIssue) => void
  onIgnore: (issue: CanvasProfileIssue, reason: IgnoreReason) => void
  onClose: () => void
}) {
  const count = issues.length
  return (
    <div
      className="publish-blocked-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="publish-blocked-dialog" role="dialog" aria-modal="true" aria-label="Publish blocked">
        <header>
          <div>
            <span className="validation-panel-kicker">Publish</span>
            <h2>Export blocked</h2>
            <p>
              {count === 0
                ? 'No open items. Try the export again.'
                : `${count === 1 ? '1 item blocks' : `${count} items block`} ${label.toLowerCase()} export. Fix takes you to the card or line that needs attention.`}
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close export block">
            <X size={16} />
          </button>
        </header>
        <div className="publish-blocked-list">
          {issues.map((issue) => (
            <BlockedIssue
              key={`${issue.code}:${issue.nodeId ?? issue.edgeId ?? 'canvas'}:${issue.fieldKey ?? ''}`}
              issue={issue}
              onFix={() => onFix(issue)}
              onIgnore={(reason) => onIgnore(issue, reason)}
            />
          ))}
          {issues.length === 0 && (
            <div className="publish-blocked-empty">
              <AlertTriangle size={18} />
              <span>No open issues. Try the export again.</span>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
