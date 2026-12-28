import { expect, test } from '@playwright/test'

test('opens search and shows live matching task results', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Jag har sett detta' }).click()

  await page.getByRole('button', { name: 'Öppna sök' }).click()
  const searchInput = page.getByRole('searchbox', { name: 'Sök uppgifter, taggar eller listor' })
  await expect(searchInput).toBeVisible()

  await searchInput.fill('mobil')

  await expect(page).toHaveURL(/\/search\?q=mobil$/)
  await expect(page.getByRole('heading', { name: 'Resultat för “mobil”' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Uppgifter' })).toBeVisible()
  await expect(page.getByText('Kontrollera mobilvyn', { exact: true })).toBeVisible()
})

test('filters matching search results by priority', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Jag har sett detta' }).click()
  await page.getByRole('button', { name: 'Öppna sök' }).click()
  await page.getByRole('searchbox', { name: 'Sök uppgifter, taggar eller listor' }).fill('Testa dra')

  const result = page.getByRole('button', { name: /Testa dra och släppa uppgifter/ })
  await expect(result).toBeVisible()
  await page.getByLabel('Filtrera uppgifter efter prioritet').selectOption('urgent')
  await expect(result).toHaveCount(0)

  await page.getByLabel('Filtrera uppgifter efter prioritet').selectOption('high')
  await expect(result).toBeVisible()
})

test('searches matching subtasks and identifies them in task results', async ({ page }) => {
  await page.goto('/')
  const releaseCloseButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await releaseCloseButton.count()) await releaseCloseButton.click()

  const title = 'Sökbar huvuduppgift'
  const taskInput = page.getByPlaceholder('Lägg till en uppgift')
  await taskInput.fill(title)
  await taskInput.press('Enter')

  const task = page.getByRole('group', { name: `Uppgift: ${title}` })
  await task.click()
  const details = page.getByRole('dialog', { name: 'Uppgiftsdetaljer' })
  const matchingStep = 'Unikt sökbart delsteg'
  const stepInput = details.getByPlaceholder('Lägg till delsteg')
  await stepInput.fill(matchingStep)
  await stepInput.press('Enter')
  await details.getByRole('button', { name: 'Stäng uppgiftsdetaljer' }).click()

  await page.getByRole('button', { name: 'Öppna sök' }).click()
  await page.getByRole('searchbox', { name: 'Sök uppgifter, taggar eller listor' }).fill('sökbart delsteg')

  const result = page.getByRole('button', { name: new RegExp(title) })
  await expect(result).toBeVisible()
  await expect(result).toContainText(`Delsteg: ${matchingStep}`)
})

test('filters tasks by list, status and due date and keeps filters in the URL', async ({ page }) => {
  await page.goto('/')
  const releaseCloseButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await releaseCloseButton.count()) await releaseCloseButton.click()

  const task = page.getByRole('group', { name: 'Uppgift: Kontrollera mobilvyn' })
  await task.click()
  const details = page.getByRole('dialog', { name: 'Uppgiftsdetaljer' })
  const today = new Date()
  const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  await details.getByLabel('Uppgiftens förfallodatum').fill(todayString)
  await details.getByRole('button', { name: 'Stäng uppgiftsdetaljer' }).click()

  await page.getByRole('button', { name: 'Öppna sök' }).click()
  const searchInput = page.getByRole('searchbox', { name: 'Sök uppgifter, taggar eller listor' })
  await searchInput.fill('filter')
  await expect(page).toHaveURL(/\/search\?q=filter$/)
  await searchInput.fill('')

  await page.getByLabel('Filtrera på status').selectOption('todo')
  await page.getByLabel('Filtrera på lista').selectOption('__default__')
  await page.getByLabel('Filtrera på förfallodatum').selectOption('today')

  await expect(page).toHaveURL(/\/search\?.*status=todo.*list=__default__.*due=today/)
  await expect(page.getByRole('button', { name: /Kontrollera mobilvyn/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Testa dra och släppa uppgifter/ })).toHaveCount(0)
})

test('opens a task search result at its canonical task URL', async ({ page }) => {
  await page.goto('/')
  const releaseCloseButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await releaseCloseButton.count()) await releaseCloseButton.click()

  await page.getByRole('button', { name: 'Öppna sök' }).click()
  const searchInput = page.getByRole('searchbox', { name: 'Sök uppgifter, taggar eller listor' })
  await searchInput.fill('Förbered nästa release')
  const result = page.getByRole('button', { name: /Förbered nästa release/ })
  await expect(result).toBeVisible()
  await result.click()

  await expect(page).toHaveURL(/\/#\/tasks\/local-task-3(\?details=expanded)?$/)
  await expect(page.getByRole('dialog', { name: 'Uppgiftsdetaljer' }).getByRole('textbox', { name: 'Uppgiftens titel' })).toHaveValue('Förbered nästa release')
})

test('search can find a list and close back to the task view', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Jag har sett detta' }).click()
  await page.getByRole('button', { name: 'Öppna sök' }).click()

  await page.getByRole('searchbox', { name: 'Sök uppgifter, taggar eller listor' }).fill('Projekt')
  await expect(page.getByRole('heading', { name: 'Listor' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Projekt', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Stäng sök' }).click()
  await expect(page).toHaveURL(/\/todo\/#\/$/)
  await expect(page.getByRole('heading', { name: 'Att göra' })).toBeVisible()
})

test('persists the selected theme after reload', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Jag har sett detta' }).click()

  await page.getByRole('button', { name: 'Byt till mörkt läge' }).click()
  await expect(page.getByRole('button', { name: 'Byt till ljust läge' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('button', { name: 'Byt till ljust läge' })).toBeVisible()
})
