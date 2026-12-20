import { expect } from '@playwright/test'

import type { Settings, SettingParams } from '@comfyorg/settings-core/types'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

/**
 * Type helper for test settings with arbitrary IDs.
 * Extensions can register settings with any ID, but SettingParams.id
 * is typed as keyof Settings for autocomplete. This helper allows
 * arbitrary IDs in tests while keeping type safety for other fields.
 */
type TestSettingId = keyof Settings

test.describe('Topbar commands', () => {
  test('Should allow registering topbar commands', async ({ comfyPage }) => {
    await comfyPage.page.evaluate(() => {
      window.app!.registerExtension({
        name: 'TestExtension1',
        commands: [
          {
            id: 'foo',
            label: 'foo-command',
            function: () => {},
          },
        ],
        menuCommands: [
          {
            path: ['ext'],
            commands: ['foo'],
          },
        ],
      })
    })
    await comfyPage.command.mockCommand('foo')

    await comfyPage.menu.topbar.triggerTopbarCommand(['ext', 'foo-command'])
    await expect.poll(() => comfyPage.command.getExecutionCount('foo')).toBe(1)
  })

  test('Should not allow register command defined in other extension', async ({
    comfyPage,
  }) => {
    await comfyPage.command.registerCommand('foo', () => alert(1))
    await comfyPage.page.evaluate(() => {
      window.app!.registerExtension({
        name: 'TestExtension1',
        menuCommands: [
          {
            path: ['ext'],
            commands: ['foo'],
          },
        ],
      })
    })

    const menuItem = comfyPage.menu.topbar.getMenuItem('ext')
    await expect(menuItem).toHaveCount(0)
  })

  test('Should allow registering keybindings', async ({ comfyPage }) => {
    await comfyPage.page.evaluate(() => {
      const app = window.app!
      app.registerExtension({
        name: 'TestExtension1',
        commands: [
          {
            id: 'TestCommand',
            function: () => {},
          },
        ],
        keybindings: [
          {
            combo: { key: 'k' },
            commandId: 'TestCommand',
          },
        ],
      })
    })
    await comfyPage.command.mockCommand('TestCommand')

    await comfyPage.page.keyboard.press('k')
    await expect
      .poll(() => comfyPage.command.getExecutionCount('TestCommand'))
      .toBe(1)
  })

  test.describe('Settings', () => {
    test('Should allow adding settings', async ({ comfyPage }) => {
      await comfyPage.page.evaluate(() => {
        window.app!.registerExtension({
          name: 'TestExtension1',
          settings: [
            {
              // Extensions can register arbitrary setting IDs
              id: 'TestSetting' as TestSettingId,
              name: 'Test Setting',
              type: 'text',
              defaultValue: 'Hello, world!',
              onChange: () => {
                window.changeCount = (window.changeCount ?? 0) + 1
              },
            },
          ],
        })
      })
      // onChange is called when the setting is first added
      await expect
        .poll(() => comfyPage.page.evaluate(() => window.changeCount))
        .toBe(1)
      await expect
        .poll(() => comfyPage.settings.getSetting('TestSetting'))
        .toBe('Hello, world!')

      await comfyPage.settings.setSetting('TestSetting', 'Hello, universe!')
      await expect
        .poll(() => comfyPage.settings.getSetting('TestSetting'))
        .toBe('Hello, universe!')
      await expect
        .poll(() => comfyPage.page.evaluate(() => window.changeCount))
        .toBe(2)
    })

    test('Should allow setting boolean settings', async ({ comfyPage }) => {
      await comfyPage.page.evaluate(() => {
        window.app!.registerExtension({
          name: 'TestExtension1',
          settings: [
            {
              // Extensions can register arbitrary setting IDs
              id: 'Comfy.TestSetting' as TestSettingId,
              name: 'Test Setting',
              type: 'boolean',
              defaultValue: false,
              onChange: () => {
                window.changeCount = (window.changeCount ?? 0) + 1
              },
            },
          ],
        })
      })

      await expect
        .poll(() => comfyPage.settings.getSetting('Comfy.TestSetting'))
        .toBe(false)
      await expect
        .poll(() => comfyPage.page.evaluate(() => window.changeCount))
        .toBe(1)

      await comfyPage.settingDialog.open()
      await comfyPage.settingDialog.toggleBooleanSetting('Comfy.TestSetting')
      await expect
        .poll(() => comfyPage.settings.getSetting('Comfy.TestSetting'))
        .toBe(true)
      await expect
        .poll(() => comfyPage.page.evaluate(() => window.changeCount))
        .toBe(2)
    })

    test.describe('Passing through attrs to setting components', () => {
      const testCases: Array<{
        config: {
          type: Extract<SettingParams['type'], string>
          defaultValue: string | number | boolean
          options?: string[]
        }
        selector: string
      }> = [
        {
          config: {
            type: 'boolean',
            defaultValue: true,
          },
          selector: 'button[role="switch"]',
        },
        {
          config: {
            type: 'number',
            defaultValue: 10,
          },
          selector: 'input[inputmode="decimal"]',
        },
        {
          config: {
            type: 'slider',
            defaultValue: 10,
          },
          selector: '[data-slot="slider"]',
        },
        {
          config: {
            type: 'combo',
            defaultValue: 'foo',
            options: ['foo', 'bar', 'baz'],
          },
          selector: '[role="combobox"]',
        },
        {
          config: {
            type: 'text',
            defaultValue: 'Hello',
          },
          selector: 'input',
        },
        {
          config: {
            type: 'color',
            defaultValue: '#000000',
          },
          selector: '.color-picker-wrapper > button',
        },
      ] as const

      for (const { config, selector } of testCases) {
        test(`${config.type} component should respect disabled attr`, async ({
          comfyPage,
        }) => {
          await comfyPage.page.evaluate((config) => {
            window.app!.registerExtension({
              name: 'TestExtension1',
              settings: [
                {
                  // Extensions can register arbitrary setting IDs
                  id: 'Comfy.TestSetting' as TestSettingId,
                  name: 'Test',
                  attrs: { disabled: true },
                  ...config,
                },
              ],
            })
          }, config)

          await comfyPage.settingDialog.open()
          const component = comfyPage.settingDialog.root
            .getByText('TestSetting Test')
            .locator(selector)

          if (config.type === 'slider') {
            await expect(component).toHaveAttribute('aria-disabled', 'true')
          } else {
            await expect(component).toBeDisabled()
          }
        })
      }
    })
  })

  test.describe('About panel', () => {
    test('Should allow adding badges', async ({ comfyPage }) => {
      await comfyPage.page.evaluate(() => {
        window.app!.registerExtension({
          name: 'TestExtension1',
          aboutPageBadges: [
            {
              label: 'Test Badge',
              url: 'https://example.com',
              icon: 'pi pi-box',
            },
          ],
        })
      })

      await comfyPage.settingDialog.open()
      await comfyPage.settingDialog.goToAboutPanel()
      const badge = comfyPage.page.locator('.about-badge').last()
      expect(badge).toBeDefined()
      await expect(badge).toContainText('Test Badge')
    })
  })

  test.describe('Dialog', () => {
    test('Should allow showing a prompt dialog', async ({ comfyPage }) => {
      await comfyPage.page.evaluate(() => {
        void window
          .app!.extensionManager.dialog.prompt({
            title: 'Test Prompt',
            message: 'Test Prompt Message',
          })
          .then((value: string | null) => {
            ;(window as unknown as Record<string, unknown>)['value'] = value
          })
      })

      await comfyPage.nodeOps.fillPromptDialog('Hello, world!')
      await expect
        .poll(() =>
          comfyPage.page.evaluate(
            () => (window as unknown as Record<string, unknown>)['value'],
          ),
        )
        .toBe('Hello, world!')
    })

    test('Should allow showing a confirmation dialog', async ({
      comfyPage,
    }) => {
      await comfyPage.page.evaluate(() => {
        void window
          .app!.extensionManager.dialog.confirm({
            title: 'Test Confirm',
            message: 'Test Confirm Message',
          })
          .then((value: boolean | null) => {
            ;(window as unknown as Record<string, unknown>)['value'] = value
          })
      })

      await comfyPage.confirmDialog.click('confirm')
      await expect
        .poll(() =>
          comfyPage.page.evaluate(
            () => (window as unknown as Record<string, unknown>)['value'],
          ),
        )
        .toBe(true)
    })

    for (const className of ['comfy-dialog comfyui-dialog comfy-modal', '']) {
      test(`Should center a native ${className ? 'legacy' : 'extension-owned'} modal over Settings and let it take clicks`, async ({
        comfyPage,
      }) => {
        await comfyPage.settingDialog.open()
        await comfyPage.page.evaluate((className) => {
          const dialog = document.createElement('dialog')
          dialog.className = className
          dialog.style.display = 'flex'
          const option = document.createElement('input')
          option.type = 'checkbox'
          option.setAttribute('aria-label', 'Extension option')
          dialog.append(option)
          document.body.append(dialog)
          dialog.showModal()
        }, className)
        const option = comfyPage.page.getByRole('checkbox', {
          name: 'Extension option',
        })
        const dialog = comfyPage.page
          .getByRole('dialog')
          .filter({ has: option })

        await expect
          .poll(() =>
            dialog.evaluate((element) => {
              const bounds = element.getBoundingClientRect()
              return Math.max(
                Math.abs(bounds.x + bounds.width / 2 - window.innerWidth / 2),
                Math.abs(bounds.y + bounds.height / 2 - window.innerHeight / 2),
              )
            }),
          )
          .toBeLessThan(1)

        await option.click()

        await expect(option).toBeChecked()
      })
    }

    test('Should allow dismissing a dialog', async ({ comfyPage }) => {
      await comfyPage.page.evaluate(() => {
        ;(window as unknown as Record<string, unknown>)['value'] = 'foo'
        void window
          .app!.extensionManager.dialog.confirm({
            title: 'Test Confirm',
            message: 'Test Confirm Message',
          })
          .then((value: boolean | null) => {
            ;(window as unknown as Record<string, unknown>)['value'] = value
          })
      })

      await comfyPage.confirmDialog.click('reject')
      await expect
        .poll(() =>
          comfyPage.page.evaluate(
            () => (window as unknown as Record<string, unknown>)['value'],
          ),
        )
        .toBeNull()
    })
  })

  test.describe('Selection Toolbox', () => {
    test.use({ initialSettings: { 'Comfy.Canvas.SelectionToolbox': true } })

    test('Should allow adding commands to selection toolbox', async ({
      comfyPage,
    }) => {
      // Register an extension with a selection toolbox command
      await comfyPage.page.evaluate(() => {
        window.app!.registerExtension({
          name: 'TestExtension1',
          commands: [
            {
              id: 'test.selection.command',
              label: 'Test Command',
              icon: 'pi pi-star',
              function: () => {},
            },
          ],
          getSelectionToolboxCommands: () => ['test.selection.command'],
        })
      })
      await comfyPage.command.mockCommand('test.selection.command')

      await comfyPage.nodeOps.selectNodes(['CLIP Text Encode (Prompt)'])

      // Click the command button in the selection toolbox
      const toolboxButton = comfyPage.page.locator(
        '.selection-toolbox button:has(.pi-star)',
      )
      await toolboxButton.click()

      await expect
        .poll(() =>
          comfyPage.command.getExecutionCount('test.selection.command'),
        )
        .toBe(1)
    })
  })
})
