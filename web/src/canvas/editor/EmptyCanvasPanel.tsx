import type { ReactNode } from 'react'

export function EmptyCanvasPanel({
  label,
  title,
  icon,
  children,
  actions,
}: {
  label: string
  title: string
  icon: ReactNode
  children: ReactNode
  actions: ReactNode
}) {
  return (
    <section className="db-empty-panel" aria-label={label}>
      <div className="db-empty-icon">{icon}</div>
      <h2>{title}</h2>
      {children}
      <div className="db-empty-actions">{actions}</div>
    </section>
  )
}
