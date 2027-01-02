import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { CommandMenuItem } from '@/stores/menuItemStore'
import { useMenuItemStore } from '@/stores/menuItemStore'

import ComfyMenuButton from './ComfyMenuButton.vue'

vi.mock(import('@comfyorg/telemetry'))

const NODES_2_LABEL = 'Nodes 2.0'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { g: { beta: 'BETA' } } },
})

async function openMenu({ vueNodesEnabled = false } = {}) {
  const user = userEvent.setup()
  const enabled = ref(vueNodesEnabled)
  const settingStore = useSettingStore()

  vi.mocked(settingStore.get).mockImplementation((key) =>
    key === 'Comfy.VueNodes.Enabled' ? enabled.value : undefined,
  )
  vi.mocked(settingStore.setInBackground).mockImplementation((key, value) => {
    if (key === 'Comfy.VueNodes.Enabled') enabled.value = Boolean(value)
  })
  vi.mocked(settingStore.set).mockResolvedValue({ status: 'saved' })

  render(ComfyMenuButton, {
    global: {
      plugins: [i18n],
    },
  })

  await user.click(screen.getByTestId('comfy-menu-button'))

  return {
    user,
    settingStore,
    row: screen.getByRole('menuitemcheckbox', { name: NODES_2_LABEL }),
    label: screen.getByText(NODES_2_LABEL),
  }
}

describe('ComfyMenuButton', () => {
  describe.for(['row', 'label'] as const)('clicking the %s', (target) => {
    it('toggles Nodes 2.0 exactly once', async () => {
      const menu = await openMenu()

      await menu.user.click(menu[target])

      expect(menu.settingStore.setInBackground).toHaveBeenCalledExactlyOnceWith(
        'Comfy.VueNodes.Enabled',
        true,
      )
    })
  })

  it('saves the Nodes 2.0 switch in the background', async () => {
    const menu = await openMenu()

    await menu.user.click(menu.row)

    expect(menu.settingStore.set).not.toHaveBeenCalled()
  })

  describe.for([
    { enabled: false, written: true },
    { enabled: true, written: false },
  ])('while Nodes 2.0 is $enabled', ({ enabled, written }) => {
    it('writes the opposite value and shows it on the switch', async () => {
      const menu = await openMenu({ vueNodesEnabled: enabled })

      await menu.user.click(menu.row)

      expect(menu.settingStore.setInBackground).toHaveBeenCalledExactlyOnceWith(
        'Comfy.VueNodes.Enabled',
        written,
      )
      await nextTick()
      expect(
        screen.getByRole('menuitemcheckbox', { name: NODES_2_LABEL }),
      ).toHaveAttribute('aria-checked', String(written))
    })
  })

  function reportedEvents() {
    return vi
      .mocked(useTelemetry()?.trackUiButtonClicked)
      ?.mock.calls.map(([event]) => event)
  }

  const MENU_OPENED = {
    button_id: 'sidebar_comfy_menu_opened',
    element_group: 'sidebar',
  }

  function registerCommand(id: string, source: string) {
    useCommandStore().registerCommand({
      id,
      label: id,
      function: () => undefined,
      source,
    })
  }

  it.for([
    {
      role: 'menuitem',
      name: 'New',
      expected: [
        MENU_OPENED,
        {
          button_id: 'comfy_menu_comfy_new_blank_workflow_clicked',
          element_group: 'comfy_menu',
        },
      ],
    },
    {
      role: 'menuitem',
      name: 'Fit View',
      expected: [
        MENU_OPENED,
        {
          button_id: 'comfy_menu_comfy_canvas_fit_view_clicked',
          element_group: 'comfy_menu',
        },
      ],
    },
    {
      role: 'menuitem',
      name: 'Do thing',
      expected: [
        MENU_OPENED,
        {
          button_id: 'comfy_menu_extension_command_clicked',
          element_group: 'comfy_menu',
        },
      ],
    },
    {
      role: 'menuitem',
      name: 'g.settings',
      expected: [
        MENU_OPENED,
        { button_id: 'sidebar_settings_menu_opened', element_group: 'sidebar' },
      ],
    },
    {
      role: 'menuitem',
      name: 'menuLabels.Browse Templates',
      expected: [
        MENU_OPENED,
        {
          button_id: 'comfy_menu_browse_templates_clicked',
          element_group: 'comfy_menu',
        },
      ],
    },
    {
      role: 'menuitem',
      name: 'menu.manageExtensions',
      expected: [
        MENU_OPENED,
        {
          button_id: 'comfy_menu_manage_extensions_clicked',
          element_group: 'comfy_menu',
        },
      ],
    },
    {
      role: 'menuitemcheckbox',
      name: NODES_2_LABEL,
      expected: [
        MENU_OPENED,
        {
          button_id: 'menu_nodes_2.0_toggle_enabled',
          element_group: 'sidebar',
        },
      ],
    },
  ] as const)(
    'reports the button ids for a click on $name',
    async ({ role, name, expected }) => {
      registerCommand('Comfy.NewBlankWorkflow', 'System')
      registerCommand('Comfy.Canvas.FitView', 'System')
      registerCommand('MyExtension.DoThing', 'MyExtension')
      useMenuItemStore().menuItems = [
        {
          label: 'New',
          commandId: 'Comfy.NewBlankWorkflow',
          command: () => undefined,
        },
        {
          label: 'Fit View',
          commandId: 'Comfy.Canvas.FitView',
          command: () => undefined,
        },
        {
          label: 'Do thing',
          commandId: 'MyExtension.DoThing',
          command: () => undefined,
        },
      ]
      const menu = await openMenu()

      await menu.user.click(screen.getByRole(role, { name }))

      expect(reportedEvents()).toEqual(expected)
    },
  )

  it.for([
    {
      submenu: 'File',
      menuItems: [
        {
          key: 'File',
          label: 'File',
          items: [
            {
              label: 'Save',
              commandId: 'Comfy.SaveWorkflow',
              command: () => undefined,
            } satisfies CommandMenuItem,
          ],
        },
      ],
      expected: {
        button_id: 'comfy_menu_comfy_save_workflow_clicked',
        element_group: 'comfy_menu',
      },
    },
    {
      submenu: 'menu.theme',
      menuItems: [],
      expected: {
        button_id: 'comfy_menu_theme_clicked',
        element_group: 'comfy_menu',
      },
    },
  ])(
    'reports $expected.button_id when the first $submenu submenu item is activated',
    async ({ submenu, menuItems, expected }) => {
      registerCommand('Comfy.SaveWorkflow', 'System')
      useMenuItemStore().menuItems = menuItems
      const menu = await openMenu()

      await menu.user.hover(screen.getByRole('menuitem', { name: submenu }))
      await screen.findByRole('menu', { name: submenu })
      await menu.user.keyboard('{ArrowRight}{Enter}')

      expect(reportedEvents()).toEqual([MENU_OPENED, expected])
    },
  )

  it('saves a theme picked from the menu even when it is already showing', async () => {
    const menu = await openMenu()

    await menu.user.hover(screen.getByRole('menuitem', { name: 'menu.theme' }))
    await screen.findByRole('menu', { name: 'menu.theme' })
    await menu.user.keyboard('{ArrowRight}')
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Dark (Default)' }),
    ).toHaveFocus()
    await menu.user.keyboard('{Enter}')

    expect(menu.settingStore.set).toHaveBeenCalledExactlyOnceWith(
      'Comfy.ColorPalette',
      'dark',
    )
  })

  describe('Back home', () => {
    it('opens Desktop Home from the first menu item', async () => {
      const showHome = vi.fn()
      vi.stubGlobal('__comfyDesktop2', { showHome })
      const menu = await openMenu()

      const [firstItem] = screen.getAllByRole('menuitem')
      expect(firstItem).toHaveAccessibleName(/menu\.backHome/)
      await menu.user.click(firstItem)

      expect(showHome).toHaveBeenCalledOnce()
      expect(reportedEvents()).toEqual([
        MENU_OPENED,
        {
          button_id: 'comfy_menu_back_home_clicked',
          element_group: 'comfy_menu',
        },
      ])
    })

    it('follows a live language change', async () => {
      vi.stubGlobal('__comfyDesktop2', { showHome: vi.fn() })
      const liveI18n = createI18n({
        legacy: false,
        locale: 'en',
        messages: {
          en: { menu: { backHome: 'Back home' } },
          es: { menu: { backHome: 'Volver' } },
        },
      })
      render(ComfyMenuButton, { global: { plugins: [liveI18n] } })
      await userEvent.setup().click(screen.getByTestId('comfy-menu-button'))

      liveI18n.global.locale.value = 'es'
      await nextTick()

      expect(screen.getAllByRole('menuitem')[0]).toHaveAccessibleName(/Volver/)
    })

    it('is absent where there is no home to go back to', async () => {
      await openMenu()

      expect(
        screen.queryByRole('menuitem', { name: /menu\.backHome/ }),
      ).not.toBeInTheDocument()
    })
  })

  it('does not advertise Nodes 2.0 as beta', async () => {
    await openMenu()

    expect(screen.queryByText('BETA')).not.toBeInTheDocument()
  })
})
