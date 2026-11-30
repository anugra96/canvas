import { readFileSync } from 'node:fs'

import { expect, test, type Page } from '@playwright/test'

import { createCanvas } from './helpers'

const orderFixture = readFileSync(
  new URL('../../../packages/canvas-contract/src/database/fixtures/order-erd.sql', import.meta.url),
  'utf8',
)

async function dismissNotice(page: Page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss', exact: true })
  if (await dismiss.count() > 0) await dismiss.first().click()
}

async function addTable(page: Page, name: string, schema?: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Table', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add table' })
  await dialog.getByLabel('Table name').fill(name)
  if (schema) await dialog.getByLabel('Schema').fill(schema)
  await dialog.getByRole('button', { name: 'Add table', exact: true }).click()
  await expect(page.locator('.db-table-card').filter({ hasText: name })).toBeVisible()
  await dismissNotice(page)
}

test('reviews SQLite issues from the live target before any save', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Canvas type').selectOption('database')
  await createCanvas(page, 'Live target review')
  await expect(page.locator('.canvas-flow')).toBeVisible()

  await page.getByRole('button', { name: 'Import DDL', exact: true }).click()
  const importDialog = page.getByRole('dialog', { name: 'Import DDL' })
  await importDialog.getByRole('textbox', { name: 'PostgreSQL DDL' }).fill(orderFixture)
  await importDialog.getByRole('button', { name: 'Read DDL' }).click()
  await expect(importDialog).toContainText('Tables3')
  await importDialog.getByRole('button', { name: 'Import into canvas' }).click()
  await expect(page.getByRole('group', { name: /^Table public\./ })).toHaveCount(3)
  await dismissNotice(page)

  // Keep the SQLite choice unsaved: Review must read the live target, not the stored one.
  await page.route('**/v1/canvases/*', async (route) => {
    if (route.request().method() === 'PUT') await route.abort('failed')
    else await route.continue()
  })
  await addTable(page, 'audit_log', 'app')
  await page.getByRole('button', { name: 'More canvas actions' }).click()
  await page.getByRole('menuitem', { name: 'Database settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Database settings' })
  await settings.getByRole('combobox', { name: 'Target', exact: true }).selectOption('sqlite')
  await settings.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(settings).toBeHidden()

  await page.getByRole('button', { name: /^Review:/ }).click()
  const review = page.getByRole('complementary', { name: 'Review' })
  await expect(review).toBeVisible()
  await expect(review.getByRole('button', { name: /SQLite/ }).first()).toBeVisible()
})
