import { FileCode2, ListTree, Plus } from 'lucide-react'

import { EmptyCanvasPanel } from '../editor/EmptyCanvasPanel'

export function DatabaseEmptyPanel({
  onAddTable,
  onAddEnum,
  onImportDdl,
}: {
  onAddTable: () => void
  onAddEnum: () => void
  onImportDdl: () => void
}) {
  return (
    <EmptyCanvasPanel
      label="Design a database"
      title="Design a database"
      icon={<Plus size={18} />}
      actions={(
        <>
          <button type="button" className="button primary" onClick={onAddTable}>
            <Plus size={15} />
            Add table
          </button>
          <button type="button" className="button" onClick={onAddEnum}>
            <ListTree size={15} />
            Add enum
          </button>
          <button type="button" className="button" onClick={onImportDdl}>
            <FileCode2 size={15} />
            Import DDL
          </button>
        </>
      )}
    >
      <p>Tables hold columns, keys, and indexes. Double-click a table to edit it.</p>
      <p>Choose a target later in Database settings.</p>
    </EmptyCanvasPanel>
  )
}
