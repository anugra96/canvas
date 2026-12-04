import { readFileSync } from 'node:fs'

import { expect, test } from '@playwright/test'

import { addCanvasItem, createCanvas } from './helpers'

test('finishes a Systems design from the checklist and an issue Fix', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Canvas type').selectOption('systems')
  await createCanvas(page, 'Readiness systems')
  await expect(page.locator('.canvas-flow')).toBeVisible()
  await addCanvasItem(page, 'System')

  await page.getByRole('button', { name: 'More canvas actions' }).click()
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Systems settings' })
  await settings.getByLabel('Ownership checks', { exact: true }).uncheck()
  await settings.getByRole('button', { name: 'Save', exact: true }).click()

  const review = page.getByRole('button', { name: /^Review: \d+ to finish$/ })
  await expect(review).toBeVisible()
  await review.click()
  const panel = page.getByRole('complementary', { name: 'Review' })
  await expect(panel.getByRole('region', { name: 'Export readiness' })).toBeVisible()

  await panel.getByLabel('Review mode').selectOption('Publish')
  const showName = panel.getByRole('button', { name: 'Show Every card has a name', exact: true })
  await expect(showName).toBeVisible()
  await showName.click()

  const fieldGroup = panel.locator('.validation-group').filter({ hasText: 'Missing required field' })
  await fieldGroup.locator('.validation-group-toggle').click()
  const fieldRow = fieldGroup.locator('.validation-item').first()
  await fieldRow.getByRole('button', { name: 'Fix', exact: true }).click()

  const editor = page.getByRole('dialog', { name: 'Edit System' })
  await expect(editor).toBeVisible()
  const nameField = editor.locator('[data-field-key="name"]')
  await expect(nameField).toBeFocused()
  await nameField.fill('Payments service')
  await editor.getByRole('button', { name: 'Done' }).click()

  await expect(
    page.getByRole('button', { name: 'Review: Ready to export', exact: true }),
  ).toBeVisible()
  await expect(panel.getByText('Ready to export', { exact: true })).toBeVisible()
})

test('shows the Database target in the top row and opens settings', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Canvas type').selectOption('database')
  await createCanvas(page, 'Target badge')
  await expect(page.locator('.canvas-flow')).toBeVisible()

  const badge = page.getByRole('button', { name: 'Database target: No target', exact: true })
  await expect(badge).toBeVisible()
  await badge.click()

  const settings = page.getByRole('dialog', { name: 'Database settings' })
  await expect(settings).toBeVisible()
  await settings.getByRole('combobox', { name: 'Target', exact: true }).selectOption('postgres')
  await settings.getByRole('button', { name: 'Save', exact: true }).click()

  await expect(page.getByRole('button', { name: 'Database target: PostgreSQL', exact: true }))
    .toBeVisible()
})

test('chooses AWS in Settings, schedules a job, and exports Terraform', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Canvas type').selectOption('systems')
  await createCanvas(page, 'AWS export')
  await expect(page.locator('.canvas-flow')).toBeVisible()
  await addCanvasItem(page, 'System')
  await page.locator('.react-flow__node.selected').dblclick()
  const editor = page.getByRole('dialog', { name: 'Edit System' })
  await editor.getByLabel('Name', { exact: true }).fill('Payments service')
  await editor.getByRole('button', { name: 'Done' }).click()

  await page.getByRole('button', { name: 'Platform: No platform', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Systems settings' })
  await settings.getByRole('combobox', { name: 'Platform', exact: true }).selectOption('aws')
  await settings.getByLabel('Ownership checks', { exact: true }).uncheck()
  await settings.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Platform: AWS', exact: true })).toBeVisible()

  await page.locator('.react-flow__node.selected').dblclick()
  const reopened = page.getByRole('dialog', { name: 'Edit System' })
  const runsOn = reopened.getByRole('combobox', { name: 'Runs on', exact: true })
  await expect(runsOn).toHaveValue('ecs_fargate')
  await expect(runsOn.locator('option')).toHaveText(['—', 'ECS Fargate', 'Lambda'])
  await reopened.getByRole('button', { name: 'Done' }).click()

  await addCanvasItem(page, 'System')
  await page.locator('.react-flow__node.selected').dblclick()
  const jobEditor = page.getByRole('dialog', { name: 'Edit System' })
  await jobEditor.getByLabel('Name', { exact: true }).fill('Nightly job')
  await jobEditor.getByRole('combobox', { name: 'Kind', exact: true }).selectOption('job')
  await jobEditor.getByRole('button', { name: 'Done' }).click()

  await page.getByRole('button', { name: /^Review: \d+ to finish$/ }).click()
  const panel = page.getByRole('complementary', { name: 'Review' })
  const scheduleGroup = panel.locator('.validation-group').filter({ hasText: 'Invalid job schedule' })
  await scheduleGroup.locator('.validation-group-toggle').click()
  await scheduleGroup.locator('.validation-item').first()
    .getByRole('button', { name: 'Fix', exact: true }).click()
  const scheduleEditor = page.getByRole('dialog', { name: 'Edit System' })
  const scheduleField = scheduleEditor.locator('[data-field-key="schedule"]')
  await expect(scheduleField).toBeFocused()
  await scheduleField.fill('rate(1 day)')
  await scheduleEditor.getByRole('button', { name: 'Done' }).click()
  await expect(panel.getByText('Invalid job schedule')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Close review' }).click()

  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const exportDialog = page.getByRole('dialog', { name: 'Export', exact: true })
  await expect(exportDialog.getByRole('listitem', { name: 'Terraform (AWS)', exact: true }))
    .toContainText('Ready')
  const downloadPromise = page.waitForEvent('download')
  await exportDialog.getByRole('button', { name: 'Download Terraform (AWS)', exact: true }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/\.tf$/)
  const path = await download.path()
  if (!path) throw new Error('Missing downloaded Terraform file')
  const terraform = readFileSync(path, 'utf8')
  expect(terraform).toContain('resource "aws_ecs_service"')
  expect(terraform).toContain('resource "aws_scheduler_schedule"')
})
