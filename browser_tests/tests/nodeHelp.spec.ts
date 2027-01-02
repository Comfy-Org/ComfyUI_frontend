import assert from 'node:assert/strict'

import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import type { NodeReference } from '@e2e/fixtures/utils/litegraphUtils'
import { assetPath } from '@e2e/fixtures/utils/paths'

test.beforeEach(async ({ page }) => {
  await page.route('https://example.com/image.png', (route) =>
    route.fulfill({ path: assetPath('image32x32.webp') }),
  )
  await page.route('https://example.com/video.webm', (route) =>
    route.fulfill({ path: assetPath('video/video-preview-wide.webm') }),
  )
})

async function selectNodeWithPan(comfyPage: ComfyPage, nodeRef: NodeReference) {
  const nodePos = await nodeRef.getPosition()

  await comfyPage.page.evaluate((pos) => {
    const app = window.app!
    const canvas = app.canvas
    canvas.ds.offset[0] = -pos.x + canvas.canvas.width / 2
    canvas.ds.offset[1] = -pos.y + canvas.canvas.height / 2 + 100
    canvas.setDirty(true, true)
  }, nodePos)

  await comfyPage.nextFrame()
  await nodeRef.click('title')
}

async function openSelectionToolboxHelp(
  comfyPage: ComfyPage,
  name = 'Node Info',
) {
  await expect(comfyPage.selectionToolbox).toBeVisible()

  const helpButton = comfyPage.selectionToolbox.getByRole('button', {
    name,
    exact: true,
  })
  await expect(helpButton).toBeVisible()
  await helpButton.click()
  await comfyPage.nextFrame()

  return comfyPage.page.getByTestId('properties-panel')
}

test.describe('Node Help', { tag: ['@slow', '@ui'] }, () => {
  test.use({ initialSettings: { 'Comfy.NodeLibrary.NewDesign': false } })

  test.describe('Selection Toolbox', () => {
    test('Should open help menu for selected node', async ({ comfyPage }) => {
      await comfyPage.settings.setSetting('Comfy.Canvas.SelectionToolbox', true)
      await comfyPage.workflow.loadWorkflow('default')

      const ksamplerNodes =
        await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      assert(
        ksamplerNodes.length !== 0,
        'No KSampler nodes found in the workflow',
      )

      await selectNodeWithPan(comfyPage, ksamplerNodes[0])

      const helpPage = await openSelectionToolboxHelp(comfyPage)
      await expect(helpPage).toContainText('KSampler')
      await expect(helpPage.locator('.node-help-content')).toBeVisible()
    })
  })

  test.describe('Node Library Sidebar', () => {
    test('Should open help menu from node library', async ({ comfyPage }) => {
      await comfyPage.menu.nodeLibraryTab.open()

      await expect(comfyPage.menu.nodeLibraryTab.nodeLibraryTree).toBeVisible()

      await comfyPage.menu.nodeLibraryTab.nodeLibrarySearchBoxInput.fill(
        'KSampler',
      )

      const ksamplerNode = comfyPage.menu.nodeLibraryTab.getNode('KSampler')
      await expect(ksamplerNode).toBeVisible()

      await ksamplerNode.hover()

      const helpButton = ksamplerNode.getByRole('button', {
        name: /learn more/i,
      })
      await expect(helpButton).toBeVisible()
      await helpButton.click()

      const helpPage = comfyPage.page.locator('.sidebar-content-container')
      await expect(helpPage).toContainText('KSampler')
      await expect(helpPage.locator('.node-help-content')).toBeVisible()
    })

    test('Should show node library tab when clicking back from help page', async ({
      comfyPage,
    }) => {
      await comfyPage.menu.nodeLibraryTab.open()

      await expect(comfyPage.menu.nodeLibraryTab.nodeLibraryTree).toBeVisible()

      await comfyPage.menu.nodeLibraryTab.nodeLibrarySearchBoxInput.fill(
        'KSampler',
      )

      const ksamplerNode = comfyPage.menu.nodeLibraryTab.getNode('KSampler')
      await ksamplerNode.hover()
      const helpButton = ksamplerNode.getByRole('button', {
        name: /learn more/i,
      })
      await helpButton.click()

      const helpPage = comfyPage.page.locator('.sidebar-content-container')
      await expect(helpPage).toContainText('KSampler')

      const backButton = helpPage.getByRole('button', { name: /back/i })
      await backButton.click()

      await expect(comfyPage.menu.nodeLibraryTab.nodeLibraryTree).toBeVisible()
      await expect(
        comfyPage.menu.nodeLibraryTab.nodeLibrarySearchBoxInput,
      ).toBeVisible()

      await expect(helpPage.locator('.node-help-content')).toBeHidden()
    })
  })

  test.describe('Help Content', () => {
    test.use({
      initialSettings: {
        'Comfy.NodeLibrary.NewDesign': false,
        'Comfy.Canvas.SelectionToolbox': true,
      },
    })

    test('Should display loading state while fetching help', async ({
      comfyPage,
    }) => {
      let releaseResponse = () => {}
      const responseGate = new Promise<void>((resolve) => {
        releaseResponse = resolve
      })
      await comfyPage.page.route('**/docs/**/*.md', async (route) => {
        await responseGate
        await route.fulfill({
          status: 200,
          body: '# Test Help Content\nThis is test help content.',
        })
      })

      await comfyPage.workflow.loadWorkflow('default')
      const ksamplerNodes =
        await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      await selectNodeWithPan(comfyPage, ksamplerNodes[0])

      const helpPage = await openSelectionToolboxHelp(comfyPage)
      try {
        await expect(
          helpPage.getByRole('progressbar', { name: 'Loading' }),
        ).toBeVisible()
      } finally {
        releaseResponse()
      }

      await expect(helpPage).toContainText('Test Help Content')
    })

    test('Should display fallback content when help file not found', async ({
      comfyPage,
    }) => {
      await comfyPage.page.route('**/docs/**/*.md', async (route) => {
        await route.fulfill({
          status: 404,
          body: 'Not Found',
        })
      })

      await comfyPage.workflow.loadWorkflow('default')
      const ksamplerNodes =
        await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      await selectNodeWithPan(comfyPage, ksamplerNodes[0])

      const helpPage = await openSelectionToolboxHelp(comfyPage)
      await expect(helpPage).toContainText('Description')
      await expect(helpPage).toContainText('Inputs')
      await expect(helpPage).toContainText('Outputs')
    })

    test('Should render markdown with images correctly', async ({
      comfyPage,
    }) => {
      await comfyPage.page.route('**/docs/KSampler/en.md', async (route) => {
        await route.fulfill({
          status: 200,
          body: `# KSampler Documentation

![Example Image](example.jpg)
![External Image](https://example.com/image.png)

## Parameters
- **steps**: Number of steps
`,
        })
      })

      await comfyPage.workflow.loadWorkflow('default')
      const ksamplerNodes =
        await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      await selectNodeWithPan(comfyPage, ksamplerNodes[0])

      const helpPage = await openSelectionToolboxHelp(comfyPage)
      await expect(helpPage).toContainText('KSampler Documentation')

      const relativeImage = helpPage.locator('img[alt="Example Image"]')
      await expect(relativeImage).toBeVisible()
      await expect(relativeImage).toHaveAttribute(
        'src',
        /.*\/docs\/KSampler\/example\.jpg/,
      )

      const externalImage = helpPage.locator('img[alt="External Image"]')
      await expect(externalImage).toHaveAttribute(
        'src',
        'https://example.com/image.png',
      )
    })

    test('Should render video elements with source tags in markdown', async ({
      comfyPage,
    }) => {
      await comfyPage.page.route('**/docs/KSampler/en.md', async (route) => {
        await route.fulfill({
          status: 200,
          body: `# KSampler Demo

<video src="demo.mp4" controls autoplay></video>
<video src="/absolute/video.mp4" controls></video>

<video controls>
  <source src="video.mp4" type="video/mp4">
  <source src="https://example.com/video.webm" type="video/webm">
</video>
`,
        })
      })

      await comfyPage.workflow.loadWorkflow('default')
      const ksamplerNodes =
        await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      await selectNodeWithPan(comfyPage, ksamplerNodes[0])

      const helpPage = await openSelectionToolboxHelp(comfyPage)

      const relativeVideo = helpPage.locator('video[src*="demo.mp4"]')
      await expect(relativeVideo).toBeVisible()
      await expect(relativeVideo).toHaveAttribute(
        'src',
        /.*\/docs\/KSampler\/demo\.mp4/,
      )
      await expect(relativeVideo).toHaveAttribute('controls', '')
      await expect(relativeVideo).toHaveAttribute('autoplay', '')

      const absoluteVideo = helpPage.locator('video[src="/absolute/video.mp4"]')
      await expect(absoluteVideo).toHaveAttribute('src', '/absolute/video.mp4')

      const relativeVideoSource = helpPage.locator('source[src*="video.mp4"]')
      await expect(relativeVideoSource).toHaveAttribute(
        'src',
        /.*\/docs\/KSampler\/video\.mp4/,
      )

      const externalVideoSource = helpPage.locator(
        'source[src="https://example.com/video.webm"]',
      )
      await expect(externalVideoSource).toHaveAttribute(
        'src',
        'https://example.com/video.webm',
      )
    })

    test('Should sanitize dangerous HTML content', async ({ comfyPage }) => {
      await comfyPage.page.route('**/docs/KSampler/en.md', async (route) => {
        await route.fulfill({
          status: 200,
          body: `# Safe Content

<script>alert('XSS')</script>
<img src="x" onerror="alert('XSS')">
<a href="javascript:alert('XSS')">Dangerous Link</a>
<iframe src="evil.com"></iframe>

<!-- Safe content -->
<video src="safe.mp4" controls></video>
<img src="safe.jpg" alt="Safe Image">
`,
        })
      })

      await comfyPage.workflow.loadWorkflow('default')
      const ksamplerNodes =
        await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      await selectNodeWithPan(comfyPage, ksamplerNodes[0])

      const helpPage = await openSelectionToolboxHelp(comfyPage)

      await expect(helpPage.locator('script')).toHaveCount(0)
      await expect(helpPage.locator('iframe')).toHaveCount(0)

      const images = helpPage.locator('img')
      const imageCount = await images.count()
      for (let i = 0; i < imageCount; i++) {
        const img = images.nth(i)
        await expect(img).not.toHaveAttribute('onerror')
      }

      const links = helpPage.locator('a')
      const linkCount = await links.count()
      for (let i = 0; i < linkCount; i++) {
        const link = links.nth(i)
        await expect(link).not.toHaveAttribute('href', /^javascript:/i)
      }

      await expect(helpPage.locator('video[src*="safe.mp4"]')).toBeVisible()
      await expect(helpPage.locator('img[alt="Safe Image"]')).toBeVisible()
    })

    test.describe('Locale-specific documentation', () => {
      test.use({
        initialSettings: {
          'Comfy.NodeLibrary.NewDesign': false,
          'Comfy.Canvas.SelectionToolbox': true,
          'Comfy.Locale': 'ja',
        },
      })

      test('Should handle locale-specific documentation', async ({
        comfyPage,
      }) => {
        await comfyPage.page.route('**/docs/KSampler/ja.md', async (route) => {
          await route.fulfill({
            status: 200,
            body: `# KSamplerノード

これは日本語のドキュメントです。
`,
          })
        })

        await comfyPage.page.route('**/docs/KSampler/en.md', async (route) => {
          await route.fulfill({
            status: 200,
            body: `# KSampler Node

This is English documentation.
`,
          })
        })

        await comfyPage.workflow.loadWorkflow('default')
        const ksamplerNodes =
          await comfyPage.nodeOps.getNodeRefsByType('KSampler')
        await selectNodeWithPan(comfyPage, ksamplerNodes[0])

        const helpPage = await openSelectionToolboxHelp(comfyPage, 'ノード情報')
        await expect(helpPage).toContainText('KSamplerノード')
        await expect(helpPage).toContainText('これは日本語のドキュメントです')
      })
    })

    test('Should handle network errors gracefully', async ({ comfyPage }) => {
      let releaseResponse = () => {}
      const responseGate = new Promise<void>((resolve) => {
        releaseResponse = resolve
      })
      await comfyPage.page.route('**/docs/**/*.md', async (route) => {
        await responseGate
        await route.abort('failed')
      })

      await comfyPage.workflow.loadWorkflow('default')
      const ksamplerNodes =
        await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      await selectNodeWithPan(comfyPage, ksamplerNodes[0])

      const helpPage = await openSelectionToolboxHelp(comfyPage)
      const spinner = helpPage.getByRole('progressbar', { name: 'Loading' })
      try {
        await expect(spinner).toBeVisible()
      } finally {
        releaseResponse()
      }

      await expect(helpPage).toBeVisible()
      await expect(spinner).toBeHidden()

      await expect(helpPage).not.toHaveText('')
    })

    test('Should update help content when switching between nodes', async ({
      comfyPage,
    }) => {
      await comfyPage.page.route('**/docs/KSampler/en.md', async (route) => {
        await route.fulfill({
          status: 200,
          body: '# KSampler Help\n\nThis is KSampler documentation.',
        })
      })

      await comfyPage.page.route(
        '**/docs/CheckpointLoaderSimple/en.md',
        async (route) => {
          await route.fulfill({
            status: 200,
            body: '# Checkpoint Loader Help\n\nThis is Checkpoint Loader documentation.',
          })
        },
      )

      await comfyPage.workflow.loadWorkflow('default')
      await fitToViewInstant(comfyPage)

      const ksamplerNodes =
        await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      await selectNodeWithPan(comfyPage, ksamplerNodes[0])

      const helpPage = await openSelectionToolboxHelp(comfyPage)
      await expect(helpPage).toContainText('KSampler Help')
      await expect(helpPage).toContainText('This is KSampler documentation')

      const checkpointNodes = await comfyPage.nodeOps.getNodeRefsByType(
        'CheckpointLoaderSimple',
      )
      await selectNodeWithPan(comfyPage, checkpointNodes[0])

      await expect(helpPage).toContainText('Checkpoint Loader Help')
      await expect(helpPage).toContainText(
        'This is Checkpoint Loader documentation',
      )
      await expect(helpPage).not.toContainText('KSampler documentation')
    })
  })
})
