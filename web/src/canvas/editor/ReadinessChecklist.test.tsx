// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { DesignReadiness } from '@canvas/contract'

import { ReadinessChecklist } from './ReadinessChecklist'

const readiness: DesignReadiness = {
  ready: false,
  items: [
    {
      id: 'done',
      label: 'Done item',
      done: true,
      count: 0,
      nodeIds: ['done-node'],
    },
    {
      id: 'pending',
      label: 'Pending item',
      done: false,
      count: 2,
      nodeIds: ['pending-node'],
    },
    {
      id: 'later',
      label: 'Later item',
      done: false,
      count: 1,
      nodeIds: ['later-node'],
    },
  ],
}

describe('readiness checklist', () => {
  it('puts unfinished items first and does not offer Show on a done item', () => {
    render(
      <ReadinessChecklist
        readiness={readiness}
        profileId="systems"
        onOpenItem={vi.fn()}
      />,
    )

    expect(screen.getAllByRole('listitem').map((item) => item.textContent))
      .toEqual([
        expect.stringContaining('Pending item'),
        expect.stringContaining('Later item'),
        expect.stringContaining('Done item'),
      ])
    expect(screen.queryByRole('button', { name: 'Show Done item' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Show Pending item' })).toBeVisible()
  })
})
