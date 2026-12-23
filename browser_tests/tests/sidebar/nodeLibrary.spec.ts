import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

const bookmarksSettingId = 'Comfy.NodeLibrary.Bookmarks.V2'
const bookmarksCustomizationSettingId =
  'Comfy.NodeLibrary.BookmarksCustomization'

type BookmarkCustomizationMap = Record<
  string,
  {
    icon?: string
    color?: string
  }
>

async function expectBookmarks(comfyPage: ComfyPage, bookmarks: string[]) {
  await expect
    .poll(() => comfyPage.settings.getSetting<string[]>(bookmarksSettingId))
    .toEqual(bookmarks)
}

async function expectBookmarkCustomization(
  comfyPage: ComfyPage,
  customization: BookmarkCustomizationMap,
) {
  await expect
    .poll(() =>
      comfyPage.settings.getSetting<BookmarkCustomizationMap>(
        bookmarksCustomizationSettingId,
      ),
    )
    .toEqual(customization)
}

async function renameInlineFolder(comfyPage: ComfyPage, newName: string) {
  const renameInput = comfyPage.page.locator('input.editable-text')
  await expect(renameInput).toBeVisible()
  await renameInput.fill(newName)
  await renameInput.press('Enter')
}

async function holdNextBookmarksSave(page: Page) {
  let holdRoute: (route: Route) => void = () => {}
  const heldSave = new Promise<Route>((resolve) => {
    holdRoute = resolve
  })
  await page.route(
    `**/api/settings/${bookmarksSettingId}`,
    (route) => holdRoute(route),
    { times: 1 },
  )
  return { heldSave }
}

async function settingSaveAnswered(page: Page, settingId: string) {
  await page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().endsWith(`/api/settings/${settingId}`),
  )
}

async function startFolderRename(
  comfyPage: ComfyPage,
  folderName: string,
  newName: string,
) {
  await comfyPage.menu.nodeLibraryTab
    .getFolder(folderName)
    .click({ button: 'right' })
  await comfyPage.page
    .getByRole('menuitem', { name: 'Rename', exact: true })
    .click()
  await renameInlineFolder(comfyPage, newName)
}

test.describe('Node library sidebar', () => {
  test.use({
    initialSettings: {
      'Comfy.NodeLibrary.NewDesign': false,
      [bookmarksSettingId]: [],
      [bookmarksCustomizationSettingId]: {},
    },
  })

  test.beforeEach(async ({ comfyPage }) => {
    // Open the sidebar
    const tab = comfyPage.menu.nodeLibraryTab
    await tab.open()
  })

  test('Node preview and drag to canvas', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTab
    await tab.getFolder('model').click()
    await tab.getFolder('sampling').click()

    // Hover over a node to display the preview
    const node = tab.getNode('KSampler (Advanced)')
    await node.hover()

    // Verify the preview is displayed
    await expect(tab.nodePreview).toBeVisible()

    const count = await comfyPage.nodeOps.getGraphNodesCount()
    // Drag the node onto the canvas
    const canvasSelector = '#graph-canvas'

    // Get the bounding box of the canvas element
    const canvasBoundingBox = (await comfyPage.page
      .locator(canvasSelector)
      .boundingBox())!

    // Calculate the center position of the canvas
    const targetPosition = {
      x: canvasBoundingBox.x + canvasBoundingBox.width / 2,
      y: canvasBoundingBox.y + canvasBoundingBox.height / 2,
    }

    await node.dragTo(comfyPage.page.locator(canvasSelector), {
      targetPosition,
    })
    await comfyPage.nextFrame()

    // Verify the node is added to the canvas
    await comfyPage.expectNodeCount(count + 1)
  })

  test('Bookmark node', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTab
    await tab.getFolder('model').click()
    await tab.getFolder('sampling').click()

    // Bookmark the node
    await tab
      .getNode('KSampler (Advanced)')
      .getByRole('button', { name: 'Bookmark' })
      .click()

    // Verify the bookmark is added to the bookmarks tab
    await expectBookmarks(comfyPage, ['KSamplerAdvanced'])
    // Verify the bookmark node with the same name is added to the tree.
    await expect(tab.getNode('KSampler (Advanced)')).toHaveCount(2)

    // Hover on the bookmark node to display the preview
    await tab.getBookmarkedNode('KSampler (Advanced)').hover()
    await expect(tab.nodePreview).toBeVisible()
  })

  test('Ignores unrecognized node', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo'])
    await expectBookmarks(comfyPage, ['foo'])
    await comfyPage.nextFrame()

    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('model')).toHaveCount(1)
    await expect(tab.getNode('foo')).toHaveCount(0)
  })

  test('Displays empty bookmarks folder', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toHaveCount(1)
  })

  test('Can add new bookmark folder', async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTab
    await tab.newFolderButton.click()
    const textInput = comfyPage.page.locator('input.editable-text')
    await textInput.waitFor({ state: 'visible' })
    await textInput.fill('New Folder')
    await textInput.press('Enter')
    await expect(tab.getFolder('New Folder')).toHaveCount(1)
    await expectBookmarks(comfyPage, ['New Folder/'])
  })

  test('Can add nested bookmark folder', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toBeVisible()

    await tab.getFolder('foo').click({ button: 'right' })
    await comfyPage.page.getByRole('menuitem', { name: 'New Folder' }).click()
    const textInput = comfyPage.page.locator('input.editable-text')
    await textInput.waitFor({ state: 'visible' })
    await textInput.fill('bar')
    await textInput.press('Enter')

    await expect(tab.getFolder('bar')).toHaveCount(1)
    await expectBookmarks(comfyPage, ['foo/', 'foo/bar/'])
  })

  test('Can delete bookmark folder', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toBeVisible()

    await tab.getFolder('foo').click({ button: 'right' })
    await comfyPage.page.getByLabel('Delete').click()

    await expectBookmarks(comfyPage, [])
  })

  test('Can rename bookmark folder', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toBeVisible()

    await tab.getFolder('foo').click({ button: 'right' })
    await comfyPage.page
      .getByRole('menuitem', { name: 'Rename', exact: true })
      .click()
    await renameInlineFolder(comfyPage, 'bar')

    await expectBookmarks(comfyPage, ['bar/'])
  })

  test.describe('Refused bookmark rename', () => {
    test.use({
      initialSettings: {
        'Comfy.NodeLibrary.NewDesign': false,
        [bookmarksSettingId]: ['foo/', 'bar/'],
        [bookmarksCustomizationSettingId]: {},
      },
    })

    test.describe('Refuses invalid folder names without mutating', () => {
      const cases = [
        {
          name: 'slash',
          newName: 'bad/name',
          error: 'Folder names cannot contain "/".',
        },
        {
          name: 'duplicate',
          newName: 'bar',
          error: 'A folder named "bar" already exists.',
        },
      ]

      for (const { name, newName, error } of cases) {
        test(`${name} bookmark folder name`, async ({ comfyPage }) => {
          const tab = comfyPage.menu.nodeLibraryTab
          await tab.getFolder('foo').click({ button: 'right' })
          await comfyPage.contextMenu.clickMenuItem('Rename')
          await renameInlineFolder(comfyPage, newName)

          await expect(comfyPage.toast.toastErrors).toContainText(error)
          await expect(
            comfyPage.page.locator('.editable-text input'),
          ).toHaveCount(0)
          await expectBookmarks(comfyPage, ['foo/', 'bar/'])
        })
      }
    })
  })

  test.describe('Unchanged bookmark name', () => {
    test.use({
      initialSettings: {
        'Comfy.NodeLibrary.NewDesign': false,
        [bookmarksSettingId]: ['foo/'],
        [bookmarksCustomizationSettingId]: {},
      },
    })

    test('Closes the bookmark rename editor when the name is unchanged', async ({
      comfyPage,
    }) => {
      await test.step('Submit the existing folder name', async () => {
        await comfyPage.menu.nodeLibraryTab
          .getFolder('foo')
          .click({ button: 'right' })
        await comfyPage.contextMenu.clickMenuItem('Rename')
        await renameInlineFolder(comfyPage, 'foo')
      })

      await expect(comfyPage.page.locator('.editable-text input')).toHaveCount(
        0,
      )
      await expect(comfyPage.toast.visibleToasts).toHaveCount(0)
      await expectBookmarks(comfyPage, ['foo/'])
    })
  })

  test('Can add bookmark by dragging node to bookmark folder', async ({
    comfyPage,
  }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toBeVisible()
    await tab.getFolder('model').click()
    await tab.getFolder('sampling').click()
    await tab.getNode('KSampler (Advanced)').dragTo(tab.getFolder('foo'))
    await expectBookmarks(comfyPage, ['foo/', 'foo/KSamplerAdvanced'])
    await expect(tab.getFolder('foo')).toHaveAttribute('aria-expanded', 'true')
  })

  test('Can add bookmark by clicking bookmark button', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.nodeLibraryTab
    await tab.getFolder('model').click()
    await tab.getFolder('sampling').click()
    await tab
      .getNode('KSampler (Advanced)')
      .getByRole('button', { name: 'Bookmark' })
      .click()
    await expectBookmarks(comfyPage, ['KSamplerAdvanced'])
  })

  test('Can unbookmark node (Top level bookmark)', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, [
      'KSamplerAdvanced',
    ])
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getNode('KSampler (Advanced)')).toHaveCount(1)
    await tab
      .getNode('KSampler (Advanced)')
      .getByRole('button', { name: 'Bookmark' })
      .click()
    await expectBookmarks(comfyPage, [])
  })

  test('Can unbookmark node (Library node bookmark)', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, [
      'KSamplerAdvanced',
    ])
    const tab = comfyPage.menu.nodeLibraryTab
    await tab.getFolder('model').click()
    await tab.getFolder('sampling').click()
    await expect(tab.getNode('KSampler (Advanced)')).toHaveCount(2)
    await tab
      .getNodeInParentFolder('KSampler (Advanced)', 'sampling')
      .getByRole('button', { name: 'Bookmark' })
      .click()
    await expectBookmarks(comfyPage, [])
  })

  test('Can customize icon', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toBeVisible()
    await tab.getFolder('foo').click({ button: 'right' })
    await comfyPage.page.getByLabel('Customize').click()
    const dialog = comfyPage.page.getByRole('dialog', {
      name: 'Customize Folder',
    })
    // Select Folder icon (2nd button in Icon group)
    const iconGroup = dialog.getByText('Icon').locator('..').getByRole('group')
    await iconGroup.getByRole('button').nth(1).click()
    // Select Blue color (2nd button in Color group)
    const colorGroup = dialog
      .getByText('Color')
      .locator('..')
      .getByRole('group')
    await colorGroup.getByRole('button').nth(1).click()
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await comfyPage.nextFrame()
    await expectBookmarkCustomization(comfyPage, {
      'foo/': {
        icon: 'pi-folder',
        color: '#007bff',
      },
    })
    await expect(tab.getFolderIcon('foo')).toHaveCSS(
      'color',
      'rgb(0, 123, 255)',
    )
  })

  // If color is left as default, it should not be saved
  test('Can customize icon (default field)', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toBeVisible()
    await tab.getFolder('foo').click({ button: 'right' })
    await comfyPage.page.getByLabel('Customize').click()
    const dialog = comfyPage.page.getByRole('dialog', {
      name: 'Customize Folder',
    })
    // Select Folder icon (2nd button in Icon group)
    const iconGroup = dialog.getByText('Icon').locator('..').getByRole('group')
    await iconGroup.getByRole('button').nth(1).click()
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await comfyPage.nextFrame()
    await expectBookmarkCustomization(comfyPage, {
      'foo/': {
        icon: 'pi-folder',
      },
    })
  })

  test('Can customize bookmark color after interacting with color options', async ({
    comfyPage,
  }) => {
    // Open customization dialog
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toBeVisible()
    await tab.getFolder('foo').click({ button: 'right' })
    await comfyPage.page.getByLabel('Customize').click()

    // Click a color option multiple times
    const customColorOption = comfyPage.page.getByRole('button', {
      name: 'Custom',
      exact: true,
    })
    await customColorOption.click()
    await customColorOption.click()

    const dialog = comfyPage.page.getByRole('dialog', {
      name: 'Customize Folder',
    })
    await dialog
      .locator('.color-customization-selector-container > button')
      .last()
      .click()
    await comfyPage.page
      .getByLabel('Color saturation and brightness')
      .click({ position: { x: 10, y: 10 } })

    // Select Folder icon (2nd button in Icon group)
    const iconGroup = dialog.getByText('Icon').locator('..').getByRole('group')
    await iconGroup.getByRole('button').nth(1).click()
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await comfyPage.nextFrame()

    // Verify the color selection is saved
    await expect
      .poll(async () => {
        return (
          (
            await comfyPage.settings.getSetting<BookmarkCustomizationMap>(
              bookmarksCustomizationSettingId,
            )
          )['foo/']?.color ?? ''
        )
      })
      .toMatch(/^#.+/)
  })

  test('Can rename customized bookmark folder', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    await comfyPage.settings.setSetting(bookmarksCustomizationSettingId, {
      'foo/': {
        icon: 'pi-folder',
        color: '#007bff',
      },
    })
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toBeVisible()
    await tab.getFolder('foo').click({ button: 'right' })
    await comfyPage.page
      .getByRole('menuitem', { name: 'Rename', exact: true })
      .click()
    await renameInlineFolder(comfyPage, 'bar')
    await comfyPage.nextFrame()
    await expect
      .poll(async () => {
        return {
          bookmarks:
            await comfyPage.settings.getSetting<string[]>(bookmarksSettingId),
          customization:
            await comfyPage.settings.getSetting<BookmarkCustomizationMap>(
              bookmarksCustomizationSettingId,
            ),
        }
      })
      .toEqual({
        bookmarks: ['bar/'],
        customization: {
          'bar/': {
            icon: 'pi-folder',
            color: '#007bff',
          },
        },
      })
  })

  test('Can delete customized bookmark folder', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, ['foo/'])
    await comfyPage.settings.setSetting(bookmarksCustomizationSettingId, {
      'foo/': {
        icon: 'pi-folder',
        color: '#007bff',
      },
    })
    const tab = comfyPage.menu.nodeLibraryTab
    await expect(tab.getFolder('foo')).toBeVisible()
    await tab.getFolder('foo').click({ button: 'right' })
    await comfyPage.page.getByLabel('Delete').click()
    await comfyPage.nextFrame()
    await expectBookmarks(comfyPage, [])
    await expectBookmarkCustomization(comfyPage, {})
  })

  test('Can filter nodes in both trees', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting(bookmarksSettingId, [
      'foo/',
      'foo/KSamplerAdvanced',
      'KSampler',
    ])

    const tab = comfyPage.menu.nodeLibraryTab
    await tab.nodeLibrarySearchBoxInput.fill('KSampler')
    await expect(tab.getNode('KSampler (Advanced)')).toHaveCount(2)
  })
})

test.describe('Node library bookmark folder edits while saving', () => {
  const customization: BookmarkCustomizationMap = {
    'foo/': { icon: 'pi-folder', color: '#007bff' },
  }

  test.use({
    initialSettings: {
      'Comfy.NodeLibrary.NewDesign': false,
      [bookmarksSettingId]: ['foo/', 'baz/'],
      [bookmarksCustomizationSettingId]: customization,
    },
  })

  test.beforeEach(async ({ comfyPage }) => {
    const tab = comfyPage.menu.nodeLibraryTab
    await tab.open()
    await expect(tab.getFolder('foo')).toBeVisible()
    await expect(tab.getFolder('baz')).toBeVisible()
  })

  test('Refuses a second folder edit until the pending save settles', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.nodeLibraryTab
    const { heldSave } = await holdNextBookmarksSave(comfyPage.page)

    await startFolderRename(comfyPage, 'foo', 'bar')
    const renameSave = await heldSave

    await test.step('Deleting another folder is refused with a toast', async () => {
      await tab.getFolder('baz').click({ button: 'right' })
      await comfyPage.page.getByLabel('Delete').click()

      await expect(
        comfyPage.toast.withText(
          'Your bookmarks are still saving. Try again in a moment.',
        ),
      ).toBeVisible()
      await expect(tab.getFolder('baz')).toBeVisible()
      await expectBookmarks(comfyPage, ['bar/', 'baz/'])
    })

    await test.step('The same delete succeeds once the rename is saved', async () => {
      const renameSaved = Promise.all([
        settingSaveAnswered(comfyPage.page, bookmarksSettingId),
        settingSaveAnswered(comfyPage.page, bookmarksCustomizationSettingId),
      ])
      await renameSave.fallback()
      await renameSaved

      await tab.getFolder('baz').click({ button: 'right' })
      await comfyPage.page.getByLabel('Delete').click()

      await expect(tab.getFolder('baz')).toHaveCount(0)
      await expectBookmarks(comfyPage, ['bar/'])
    })
  })

  test('Reverts a folder rename the server refuses and keeps its customization', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.nodeLibraryTab
    const { heldSave } = await holdNextBookmarksSave(comfyPage.page)

    await startFolderRename(comfyPage, 'foo', 'bar')
    const renameSave = await heldSave

    await test.step('A 413 answer restores the old folder name', async () => {
      const refusalReceived = settingSaveAnswered(
        comfyPage.page,
        bookmarksSettingId,
      )
      await renameSave.fulfill({ status: 413 })
      await refusalReceived

      await expect(tab.getFolder('foo')).toBeVisible()
      await expect(tab.getFolder('bar')).toHaveCount(0)
      await expect(tab.getFolderIcon('foo')).toHaveCSS(
        'color',
        'rgb(0, 123, 255)',
      )
      await expectBookmarks(comfyPage, ['foo/', 'baz/'])
      await expectBookmarkCustomization(comfyPage, customization)
    })

    await test.step('Retrying the rename succeeds', async () => {
      await startFolderRename(comfyPage, 'foo', 'bar')

      await expect(tab.getFolder('bar')).toBeVisible()
      await expect(tab.getFolderIcon('bar')).toHaveCSS(
        'color',
        'rgb(0, 123, 255)',
      )
      await expectBookmarks(comfyPage, ['bar/', 'baz/'])
      await expectBookmarkCustomization(comfyPage, {
        'bar/': { icon: 'pi-folder', color: '#007bff' },
      })
    })
  })
})
