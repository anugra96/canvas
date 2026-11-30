// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { UnsavedChangesDialog } from './UnsavedChangesDialog'

describe('UnsavedChangesDialog', () => {
  it('focuses Stay by default and closes with Escape', () => {
    const onStay = vi.fn()
    render(
      <UnsavedChangesDialog
        reason="Offline. The canvas was not saved."
        onTryAgain={vi.fn()}
        onDiscard={vi.fn()}
        onStay={onStay}
      />,
    )

    expect(screen.getByRole('dialog', { name: 'Unsaved changes' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Stay' })).toHaveFocus()

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(onStay).toHaveBeenCalledTimes(1)
  })
})
