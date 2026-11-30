import { Boxes, Cable, Plus, Users } from 'lucide-react'

import { EmptyCanvasPanel } from '../editor/EmptyCanvasPanel'

export function SystemsStarterPanel({
  onAddSystem,
  onAddTeam,
}: {
  onAddSystem: () => void
  onAddTeam: () => void
}) {
  return (
    <EmptyCanvasPanel
      label="Design a system"
      title="Design a system"
      icon={<Boxes size={18} />}
      actions={(
        <>
          <button type="button" className="button primary" onClick={onAddSystem}>
            <Plus size={15} />
            Add a system
          </button>
          <button type="button" className="button" onClick={onAddTeam}>
            <Users size={15} />
            Add a team
          </button>
        </>
      )}
    >
      <p>Map the services, people, code, and contracts that make up one system.</p>
      <p>Connect cards to show who calls whom; group cards and choose an owner to show which team owns them.</p>
    </EmptyCanvasPanel>
  )
}

export function ApiStarterPanel({
  onAddApi,
  onAddResource,
}: {
  onAddApi: () => void
  onAddResource: () => void
}) {
  return (
    <EmptyCanvasPanel
      label="Design an API"
      title="Design an API"
      icon={<Cable size={18} />}
      actions={(
        <>
          <button type="button" className="button primary" onClick={onAddApi}>
            <Plus size={15} />
            Add API details
          </button>
          <button type="button" className="button" onClick={onAddResource}>
            <Boxes size={15} />
            Add resource
          </button>
        </>
      )}
    >
      <p>Describe one HTTP API: its endpoints, the bodies they use, and how it is secured.</p>
      <p>Each resource gets the endpoints you pick; Review tells you what each endpoint still needs.</p>
    </EmptyCanvasPanel>
  )
}
