import { expect, test, type Page } from '@playwright/test'

import { addCanvasItem, createCanvas } from './helpers'

test.use({
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
})

type Profile = 'systems' | 'api' | 'database'

async function fillProfile(page: Page, profile: Profile) {
  await page.goto('/')
  await page.getByLabel('Canvas type').selectOption(profile)
  await createCanvas(page, `${profile} phone canvas`)
  await expect(page.locator('.canvas-flow')).toBeVisible()

  if (profile === 'systems') {
    await addCanvasItem(page, 'System')
    await addCanvasItem(page, 'System')
    await addCanvasItem(page, 'Actor')
    return
  }

  if (profile === 'api') {
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'API details', exact: true }).click()
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Resource', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Add resource' })
    await dialog.getByLabel('Singular', { exact: true }).fill('payment')
    await dialog.getByRole('button', { name: 'Add resource', exact: true }).click()
    await expect(page.getByRole('group', { name: /^Resource payments$/ })).toBeVisible()
    return
  }

  for (const name of ['customers', 'payments']) {
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Table', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Add table' })
    await dialog.getByLabel('Table name').fill(name)
    await dialog.getByRole('button', { name: 'Add table', exact: true }).click()
    await expect(page.getByRole('group', { name: `Table public.${name}`, exact: true })).toBeVisible()
    const dismiss = page.getByRole('button', { name: 'Dismiss', exact: true })
    if (await dismiss.count() > 0) await dismiss.first().click()
  }
}

test.describe('phone canvases at 375px', () => {
  for (const profile of ['systems', 'api', 'database'] as const) {
    test(`${profile} fits the viewport and reaches Review from the sheet`, async ({ page }) => {
      await fillProfile(page, profile)
      expect(await page.evaluate(() => (
        document.documentElement.scrollWidth <= document.documentElement.clientWidth
      ))).toBe(true)

      await page.getByRole('button', { name: 'More canvas actions' }).click()
      const sheet = page.getByRole('dialog', { name: 'Canvas actions' })
      await expect(sheet).toBeVisible()
      const reviewItem = sheet.getByRole('menuitem', { name: /^Review: (Ready to export|\d+ to finish)$/ })
      await expect(reviewItem).toBeVisible()
      await reviewItem.click()
      await expect(page.getByRole('complementary', { name: 'Review' })).toBeVisible()
    })
  }
})
