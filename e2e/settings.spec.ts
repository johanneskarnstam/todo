import { expect, test } from '@playwright/test'

test('settings exposes preferences and data actions', async ({ page }) => {
  await page.goto('#/settings')
  const releaseCloseButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await releaseCloseButton.count()) await releaseCloseButton.click()

  await expect(page.getByRole('heading', { name: 'Inställningar', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Utseende' })).toBeVisible()
  await expect(page.getByLabel('Tema')).toHaveValue('light')
  await expect(page.getByText('Sortering och arbetsflöde ställs in per lista.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Exportera data' })).toBeVisible()
  await expect(page.getByText('Online', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Förändringshistorik' }).click()
  const historyDialog = page.getByRole('dialog', { name: 'Förändringar över tid' })
  await expect(historyDialog).toBeVisible()
  await expect(historyDialog).toContainText('Enhetliga ikoner och sidomeny')
  await expect(historyDialog).toContainText('v0.23.1')
  await historyDialog.getByRole('button', { name: 'Stäng ändringshistoriken' }).click()
  await expect(historyDialog).toHaveCount(0)

  await page.getByRole('button', { name: 'Appens funktioner' }).click()
  const featuresDialog = page.getByRole('dialog', { name: 'Appens funktioner' })
  await expect(featuresDialog).toBeVisible()
  await expect(featuresDialog).toContainText('Listor och planering')
  await expect(featuresDialog).toContainText('Google Kalender')
  await expect(featuresDialog).toContainText('Importera uppgifter från JSON')
  await featuresDialog.getByRole('button', { name: 'Stäng funktionsöversikten' }).click()
  await expect(featuresDialog).toHaveCount(0)

  await page.getByLabel('Tema').selectOption('dark')
  await expect(page.getByLabel('Tema')).toHaveValue('dark')
})

test('forces the latest app version from settings', async ({ page }) => {
  await page.goto('#/settings')
  const releaseCloseButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await releaseCloseButton.count()) await releaseCloseButton.click()

  const updateButton = page.getByRole('button', { name: 'Rensa cache och uppdatera appen' })

  await expect(updateButton).toBeVisible()
  await updateButton.click()
  await expect(page.getByRole('heading', { name: 'Inställningar', exact: true })).toBeVisible()
})

test('confirms before clearing local data', async ({ page }) => {
  await page.goto('#/settings')
  const releaseCloseButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await releaseCloseButton.count()) await releaseCloseButton.click()

  await page.getByRole('button', { name: 'Rensa lokala data' }).click()
  const confirmation = page.getByRole('dialog', { name: 'Rensa lokala data?' })
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button', { name: 'Avbryt' }).click()
  await expect(page.getByRole('status')).toHaveCount(0)

  await page.getByRole('button', { name: 'Rensa lokala data' }).click()
  await page.getByRole('dialog', { name: 'Rensa lokala data?' }).getByRole('button', { name: 'Rensa data' }).click()
  await expect(page.getByRole('status')).toContainText('Lokala data har rensats.')
})

test('imports JSON tasks into a selected list', async ({ page }) => {
  await page.goto('#/settings')
  const closeButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await closeButton.count()) await closeButton.click()

  await expect(page.getByRole('heading', { name: 'Importera uppgifter' })).toBeVisible()
  await page.getByText('Visa exempel på JSON-format och fält').click()
  await expect(page.getByText('Förbered rapport')).toBeVisible()
  await page.getByLabel('Importera till').selectOption('local-projects')
  await page.getByLabel('JSON-fil').setInputFiles({
    name: 'uppgifter.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([
      {
        title: 'Importerat från fil',
        note: 'Anteckning från importen',
        dueDate: '2026-10-01T14:30',
        dueTimeZone: 'Europe/Stockholm',
        reminder: { offsetMinutes: 60 },
        tags: ['Arbete Projekt', 'rapport'],
        important: true,
        priority: 'urgent',
        myDay: true,
        completed: false,
        status: 'todo',
      },
      { title: 'En till importerad uppgift' },
    ])),
  })
  await expect(page.getByLabel('Klistra in JSON')).toHaveValue(/Importerat från fil/)
  await page.getByRole('button', { name: 'Importera uppgifter' }).click()

  await expect(page.getByRole('status')).toContainText('2 uppgifter importerade till Projekt.')
  await page.goto('#/')
  await page.getByRole('button', { name: /^Projekt/ }).click()
  const importedTask = page.getByRole('group', { name: 'Uppgift: Importerat från fil' })
  await expect(importedTask).toBeVisible()
  await expect(importedTask.getByRole('button', { name: 'Visa uppgifter med taggen #arbete-projekt' })).toBeVisible()
  await expect(importedTask.getByRole('button', { name: 'Visa uppgifter med taggen #rapport' })).toBeVisible()
  await expect(importedTask.getByRole('img', { name: 'Stjärnmärkt' })).toBeVisible()
  await expect(importedTask.getByRole('img', { name: 'Brådskande prioritet' })).toBeVisible()
  await expect(importedTask.getByRole('img', { name: /^Påminnelse:/ })).toBeVisible()
  await expect(importedTask.getByRole('img', { name: /^Förfallodatum:/ })).toBeVisible()
  await importedTask.click()
  await expect(page.getByRole('textbox', { name: 'Anteckningar' })).toHaveValue('Anteckning från importen')
  await expect(page.getByLabel('Uppgiftens förfallotid')).toHaveValue('14:30')
  await expect(page.getByRole('group', { name: 'Uppgift: En till importerad uppgift' })).toBeVisible()
})

test('pastes JSON into a newly created list', async ({ page }) => {
  await page.goto('#/settings')
  const closeButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await closeButton.count()) await closeButton.click()

  await page.getByLabel('Importera till').selectOption('__create_new_import_list__')
  await page.getByLabel('Namn på ny lista').fill('Import från text')
  await page.getByLabel('Klistra in JSON').fill(JSON.stringify([
    {
      title: 'Klistrad uppgift',
      note: 'Texten följer med',
      dueDate: '2026-10-02T09:15',
    },
  ]))
  await page.getByRole('button', { name: 'Importera uppgifter' }).click()

  await expect(page.getByRole('status')).toContainText('1 uppgift importerad till Import från text.')
  await page.goto('#/')
  await page.getByRole('button', { name: /^Import från text/ }).click()
  const importedTask = page.getByRole('group', { name: 'Uppgift: Klistrad uppgift' })
  await expect(importedTask).toBeVisible()
  await importedTask.click()
  await expect(page.getByRole('textbox', { name: 'Anteckningar' })).toHaveValue('Texten följer med')
  await expect(page.getByLabel('Uppgiftens förfallotid')).toHaveValue('09:15')
})

test('previews and restores a full backup with task metadata and subtasks', async ({ page }) => {
  await page.goto('#/settings')
  const closeButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await closeButton.count()) await closeButton.click()

  await page.getByLabel('Importtyp').selectOption('backup')
  await page.getByLabel('Klistra in JSON').fill(JSON.stringify({
    formatVersion: 3,
    preferences: { theme: 'dark', notifications: false, taskSort: 'priority', confirmDeletes: false },
    folders: [{ id: 'backup-folder', name: 'Återställd mapp', order: 0 }],
    lists: [{
      id: 'backup-list',
      folderId: 'backup-folder',
      name: 'Återställd lista',
      icon: 'star',
      order: 0,
      createdAt: { type: 'firestore/timestamp/1.0', seconds: 1_765_000_000, nanoseconds: 0 },
      viewMode: 'compact',
      showCompletedTasks: false,
      sortMode: 'dueDate',
    }],
    tasks: [
      {
        id: 'backup-task',
        listId: 'backup-list',
        title: 'Återställd uppgift',
        completed: false,
        status: 'inProgress',
        important: true,
        priority: 'urgent',
        myDay: true,
        dueDate: '2027-01-02T09:30',
        dueTimeZone: 'Europe/Stockholm',
        reminders: [
          { mode: 'relative', offsetMinutes: 60 },
          { mode: 'absolute', at: '2027-01-02T08:30', timeZone: 'Europe/Stockholm' },
        ],
        note: 'Säkerhetskopierad anteckning',
        externalUrls: ['https://example.com/plan'],
        relatedTaskIds: ['backup-task-2'],
        tags: ['arbete'],
        createdAt: { type: 'firestore/timestamp/1.0', seconds: 1_765_000_000, nanoseconds: 0 },
        order: 2,
        archived: false,
      },
      {
        id: 'backup-task-2',
        listId: 'backup-list',
        title: 'Relaterad återställd uppgift',
        completed: false,
        important: false,
        priority: 'low',
        myDay: false,
        relatedTaskIds: ['backup-task'],
        createdAt: { type: 'firestore/timestamp/1.0', seconds: 1_765_000_001, nanoseconds: 0 },
      },
    ],
    steps: [{
      id: 'backup-step',
      taskId: 'backup-task',
      title: 'Återställt delsteg',
      completed: true,
      createdAt: { type: 'firestore/timestamp/1.0', seconds: 1_765_000_002, nanoseconds: 0 },
      order: 0,
    }],
  }))
  await page.getByRole('button', { name: 'Importera uppgifter' }).click()
  const preview = page.getByRole('status').filter({ hasText: 'Förhandsgranska säkerhetskopian' })
  await expect(preview).toContainText('1 mapp, 1 lista, 2 uppgifter och 1 delsteg')
  await expect(page.getByLabel('Tema')).toHaveValue('light')
  await page.getByRole('button', { name: 'Återställ säkerhetskopia' }).click()

  await expect(page.getByRole('status')).toContainText('Säkerhetskopian återställd: 1 mapp, 1 lista, 2 uppgifter och 1 delsteg.')
  await page.goto('#/')
  await page.getByRole('button', { name: 'Återställd mapp', exact: true }).click()
  await page.getByRole('button', { name: /^Återställd lista/ }).click()
  const restoredTask = page.getByRole('group', { name: 'Uppgift: Återställd uppgift' })
  await expect(restoredTask).toBeVisible()
  await expect(restoredTask.getByRole('img', { name: 'Brådskande prioritet' })).toBeVisible()
  await restoredTask.click()
  const details = page.getByRole('dialog', { name: 'Uppgiftsdetaljer' })
  await expect(details.getByRole('textbox', { name: 'Anteckningar' })).toHaveValue('Säkerhetskopierad anteckning')
  await expect(details.getByRole('list', { name: 'Aktiva påminnelser' }).getByRole('listitem')).toHaveCount(2)
  await expect(details.getByRole('link', { name: 'Öppna extern länk: https://example.com/plan' })).toBeVisible()
  await expect(details.getByRole('button', { name: 'Öppna länkad uppgift: Relaterad återställd uppgift' })).toBeVisible()
  await expect(page.getByText('Återställt delsteg', { exact: true })).toBeVisible()
  await page.goto('#/settings')
  await expect(page.getByLabel('Tema')).toHaveValue('dark')
})

test('rejects an invalid backup without changing tasks, lists, or preferences', async ({ page }) => {
  await page.goto('#/settings')
  const closeButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await closeButton.count()) await closeButton.click()

  await page.getByLabel('Tema').selectOption('dark')
  await page.getByLabel('Importtyp').selectOption('backup')
  await page.getByLabel('Klistra in JSON').fill(JSON.stringify({
    formatVersion: 3,
    preferences: { theme: 'light' },
    folders: [{ id: 'invalid-folder', name: 'Ogiltig mapp', order: 0 }],
    lists: [{ id: 'invalid-list', folderId: 'invalid-folder', name: 'Ogiltig lista' }],
    tasks: [{
      id: 'invalid-task',
      listId: 'invalid-list',
      title: 'Ogiltig uppgift',
      relatedTaskIds: ['missing-task'],
    }],
  }))
  await page.getByRole('button', { name: 'Importera uppgifter' }).click()

  await expect(page.getByRole('alert')).toContainText('ogiltig relaterad uppgift')
  await expect(page.getByLabel('Tema')).toHaveValue('dark')
  await expect(page.getByRole('status').filter({ hasText: 'Förhandsgranska säkerhetskopian' })).toHaveCount(0)
  await page.goto('#/')
  await expect(page.getByRole('button', { name: 'Ogiltig mapp' })).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Uppgift: Ogiltig uppgift' })).toHaveCount(0)
})

test('navigates to settings from the user profile avatar', async ({ page }) => {
  await page.goto('#/')
  const releaseCloseButton = page.getByRole('button', { name: 'Jag har sett detta' })
  if (await releaseCloseButton.count()) await releaseCloseButton.click()

  const profileLink = page.getByRole('link', { name: 'Öppna användarprofil' }).first()
  await expect(profileLink).toBeVisible()
  await profileLink.click()

  await expect(page).toHaveURL(/.*#\/settings/)
  await expect(page.getByRole('heading', { name: 'Inställningar', exact: true })).toBeVisible()
})

