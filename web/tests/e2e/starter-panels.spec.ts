import { expect, test } from '@playwright/test'

import { createCanvas } from './helpers'

test('empty Systems and API canvases show a starter panel that adds the first card', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Canvas type').selectOption('systems')
  await createCanvas(page, 'Starter systems')
  await expect(page.locator('.canvas-flow')).toBeVisible()

  const systemsPanel = page.getByRole('region', { name: 'Design a system' })
  await expect(systemsPanel).toBeVisible()
  await systemsPanel.getByRole('button', { name: 'Add a system', exact: true }).click()
  await expect(page.getByRole('group', { name: 'System', exact: true })).toBeVisible()
  await expect(systemsPanel).toHaveCount(0)

  await page.getByRole('button', { name: 'All canvases' }).click()
  await page.getByLabel('Canvas type').selectOption('api')
  await createCanvas(page, 'Starter API')
  await expect(page.locator('.canvas-flow')).toBeVisible()

  await expect(page.getByRole('region', { name: 'Design an API' })).toBeVisible()
})
