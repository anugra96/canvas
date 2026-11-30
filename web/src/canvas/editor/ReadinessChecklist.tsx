import { AlertTriangle, CheckCircle2 } from 'lucide-react'

import type {
  DatabaseTarget,
  DesignReadiness,
  DesignReadinessItem,
} from '@canvas/contract'

const TARGET_LABELS: Record<DatabaseTarget, string> = {
  postgres: 'PostgreSQL',
  sqlite: 'SQLite',
  dynamodb: 'DynamoDB',
}

function nextStep(profileId: string, databaseTarget: DatabaseTarget | undefined): string {
  if (profileId === 'api') {
    return 'Open Export to download OpenAPI YAML or JSON.'
  }
  if (profileId === 'database') {
    if (databaseTarget === 'postgres' || databaseTarget === 'sqlite') {
      return `Open Export to download ${TARGET_LABELS[databaseTarget]} DDL, DBML, or the data dictionary.`
    }
    return 'Open Export to download DBML, the data dictionary, or the .canvas file.'
  }
  return 'Open Export to download Terraform, the .canvas file, or an image.'
}

export function ReadinessChecklist({
  readiness,
  profileId,
  databaseTarget,
  onOpenItem,
}: {
  readiness: DesignReadiness
  profileId: string
  databaseTarget?: DatabaseTarget
  onOpenItem: (item: DesignReadinessItem) => void
}) {
  const remaining = readiness.items.filter((item) => !item.done)
  const ordered = [...readiness.items].sort((left, right) => Number(left.done) - Number(right.done))
  return (
    <section className="review-readiness" aria-label="Export readiness">
      <header className="review-readiness-head">
        <h3>Before export</h3>
        <span className={`review-readiness-state ${readiness.ready ? 'ready' : 'pending'}`}>
          {readiness.ready ? 'Ready to export' : `${remaining.length} to finish`}
        </span>
      </header>
      <ul className="review-readiness-list">
        {ordered.map((item) => (
          <li key={item.id} className={`review-readiness-item${item.done ? ' done' : ''}`}>
            <span className="review-readiness-icon">
              {item.done ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
            </span>
            <span className="review-readiness-copy">
              <strong>{item.label}</strong>
              {!item.done && (
                <small>{item.count === 1 ? '1 left' : `${item.count} left`}</small>
              )}
            </span>
            {!item.done && (item.nodeIds.length > 0 || item.id === 'target') && (
              <button
                type="button"
                className="validation-link-button"
                aria-label={`Show ${item.label}`}
                onClick={() => onOpenItem(item)}
              >
                Show
              </button>
            )}
          </li>
        ))}
      </ul>
      {readiness.ready && (
        <p className="review-readiness-next">{nextStep(profileId, databaseTarget)}</p>
      )}
    </section>
  )
}
