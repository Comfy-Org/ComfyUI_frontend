import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, ref } from 'vue'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useUserStore } from '@/platform/localUsers/userStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import type { SidebarTabExtension } from '@/types/extensionTypes'

import SideToolbar from './SideToolbar.vue'
vi.mock(import('firebase/auth'))

beforeEach(() => {
  useSettingStore().$patch({
    settingValues: {
      'Comfy.Sidebar.Size': 'normal',
      'Comfy.Sidebar.Location': 'left',
    },
  })
  useCommandStore().registerCommand({
    id: 'Workspace.ToggleSidebarTab.assets',
    function: spies.toggleAssets,
  })
})

const spies = vi.hoisted(() => ({
  toggleAssets: vi.fn(),
}))

const distribution = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  isDesktop: false,
  isNightly: false,
}))

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/composables/useFeatureFlags'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
})

type SideToolbarProps = ComponentProps<typeof SideToolbar>

function renderToolbar(props: SideToolbarProps = {}) {
  return render(SideToolbar, {
    props,
    global: {
      plugins: [i18n],
      stubs: {
        ComfyMenuButton: { template: '<div />' },
        SidebarTemplatesButton: { template: '<div />' },
        SidebarLogoutIcon: { template: '<div data-testid="logout" />' },
        SidebarHelpCenterIcon: { template: '<div />' },
        SidebarSettingsButton: { template: '<div />' },
        CurrentUserButton: {
          props: ['side'],
          template:
            '<div data-testid="current-user-button" :data-side="side" />',
        },
        LoginButton: {
          props: ['side'],
          template: '<div data-testid="login-button" :data-side="side" />',
        },
        HelpCenterPopups: { template: '<div />' },
        SidebarBottomPanelToggleButton: {
          template: '<div data-testid="bottom-panel-toggle" />',
        },
        SidebarShortcutsToggleButton: {
          template: '<div data-testid="shortcuts-toggle" />',
        },
      },
    },
  })
}

const assetsTab: SidebarTabExtension = {
  type: 'custom',
  render: () => {},
  id: 'assets',
  icon: 'pi pi-image',
  tooltip: 'Assets',
  label: 'Assets',
  title: 'Assets',
}

const workflowsTab: SidebarTabExtension = {
  type: 'custom',
  render: () => {},
  id: 'workflows',
  icon: 'pi pi-folder',
  tooltip: 'Workflows',
  label: 'Workflows',
  title: 'Workflows',
}

describe('SideToolbar', () => {
  beforeEach(() => {
    distribution.isCloud = false
    Object.assign(useUserStore(), { isMultiUserServer: false })
    useSidebarTabStore().sidebarTabs = [assetsTab, workflowsTab]
    useSidebarTabStore().activeSidebarTabId = null
  })

  it('renders only the tabs listed in visibleTabIds', () => {
    renderToolbar({ visibleTabIds: ['assets'] })

    expect(screen.getByRole('button', { name: 'Assets' })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Workflows' }),
    ).not.toBeInTheDocument()
  })

  it('renders all sidebar tabs when visibleTabIds is omitted', () => {
    renderToolbar()

    expect(screen.getByRole('button', { name: 'Assets' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Workflows' }),
    ).toBeInTheDocument()
  })

  it('renders bottom-placed tabs in the bottom group and the rest in the top group', () => {
    useSidebarTabStore().sidebarTabs = [
      assetsTab,
      { ...workflowsTab, placement: 'bottom' },
    ]
    renderToolbar()

    const top = screen.getByTestId('sidebar-top-group')
    const bottom = screen.getByTestId('sidebar-bottom-group')
    expect(within(top).getByRole('button', { name: 'Assets' })).toBeVisible()
    expect(
      within(top).queryByRole('button', { name: 'Workflows' }),
    ).not.toBeInTheDocument()
    expect(
      within(bottom).getByRole('button', { name: 'Workflows' }),
    ).toBeVisible()
  })

  it('marks the toolbar as connected when forceConnected is true', () => {
    renderToolbar({ forceConnected: true })

    // connected-sidebar is a behavioral hook: it drives the global
    // :root:has() sidebar width variables.
    expect(screen.getByTestId('side-toolbar')).toHaveClass('connected-sidebar')
  })

  it('shows the shortcuts and bottom panel toggles by default', () => {
    renderToolbar()

    expect(screen.getByTestId('shortcuts-toggle')).toBeInTheDocument()
    expect(screen.getByTestId('bottom-panel-toggle')).toBeInTheDocument()
  })

  it('hides the shortcuts and bottom panel toggles when hideWorkspaceToggles is set', () => {
    renderToolbar({ hideWorkspaceToggles: true })

    expect(screen.queryByTestId('shortcuts-toggle')).not.toBeInTheDocument()
    expect(screen.queryByTestId('bottom-panel-toggle')).not.toBeInTheDocument()
  })

  it('reports telemetry and runs the toggle command when a tab is clicked', async () => {
    const user = userEvent.setup()
    renderToolbar({ visibleTabIds: ['assets'] })

    await user.click(screen.getByRole('button', { name: 'Assets' }))

    expect(useTelemetry()?.trackUiButtonClicked).toHaveBeenCalledWith({
      button_id: 'sidebar_tab_assets_media_selected',
      element_group: 'sidebar',
    })
    expect(spies.toggleAssets).toHaveBeenCalled()
  })

  it('renders the logout icon only on a multi-user server', () => {
    const { unmount } = renderToolbar()
    expect(screen.queryByTestId('logout')).not.toBeInTheDocument()
    unmount()

    Object.assign(useUserStore(), { isMultiUserServer: true })
    renderToolbar()
    expect(screen.getByTestId('logout')).toBeInTheDocument()
  })

  it('rechecks overflow when the Comfy menu moves into the sidebar', async () => {
    let containerHeight = 10_000
    const clientHeight = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(() => containerHeight)
    onTestFinished(() => clientHeight.mockRestore())
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const { rerender } = renderToolbar({ hideMenuButton: true })
    const toolbar = screen.getByTestId('side-toolbar')
    await vi.runAllTimersAsync()
    expect(toolbar).not.toHaveClass('overflowing-sidebar')

    containerHeight = 0
    await rerender({ hideMenuButton: false })
    await vi.runAllTimersAsync()

    expect(toolbar).toHaveClass('overflowing-sidebar')
  })

  describe('profile button', () => {
    beforeEach(() => {
      useCurrentUser().isLoggedIn = computed(() => true)
    })

    it('stays out of the sidebar while billing_new_ux_enabled is off', () => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = false
      renderToolbar()

      expect(
        screen.queryByTestId('current-user-button'),
      ).not.toBeInTheDocument()
    })

    it('mounts at the bottom of the sidebar while billing_new_ux_enabled is on', () => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      renderToolbar()

      expect(screen.getByTestId('current-user-button')).toBeInTheDocument()
    })

    it('stays out of the sidebar when signed out', () => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      useCurrentUser().isLoggedIn = computed(() => false)
      renderToolbar()

      expect(
        screen.queryByTestId('current-user-button'),
      ).not.toBeInTheDocument()
    })

    it('rechecks overflow when the profile button mounts after sign-in on Cloud', async () => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      distribution.isCloud = true
      const loggedIn = ref(false)
      useCurrentUser().isLoggedIn = computed(() => loggedIn.value)
      const itemHeight = 50
      const clientHeight = vi
        .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
        .mockReturnValue(280)
      const scrollHeight = vi
        .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
        .mockImplementation(function (this: HTMLElement) {
          return this.children.length * itemHeight
        })
      onTestFinished(() => {
        clientHeight.mockRestore()
        scrollHeight.mockRestore()
      })
      renderToolbar({ visibleTabIds: [] })
      const toolbar = screen.getByTestId('side-toolbar')
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(toolbar).not.toHaveClass('overflowing-sidebar')

      loggedIn.value = true

      await waitFor(() => expect(toolbar).toHaveClass('overflowing-sidebar'))
    })

    it.for([
      { location: 'left', side: 'right' },
      { location: 'right', side: 'left' },
    ] as const)(
      'opens the menu toward the canvas when the sidebar is on the $location',
      ({ location, side }) => {
        vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
        useSettingStore().settingValues['Comfy.Sidebar.Location'] = location
        renderToolbar()

        expect(screen.getByTestId('current-user-button')).toHaveAttribute(
          'data-side',
          side,
        )
      },
    )
  })

  describe('sign-in button', () => {
    beforeEach(() => {
      useCurrentUser().isLoggedIn = computed(() => false)
    })

    it('mounts in the profile slot when signed out with billing_new_ux_enabled on', () => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      renderToolbar()

      expect(screen.getByTestId('login-button')).toBeInTheDocument()
      expect(
        screen.queryByTestId('current-user-button'),
      ).not.toBeInTheDocument()
    })

    it('stays out of the sidebar while billing_new_ux_enabled is off', () => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = false
      renderToolbar()

      expect(screen.queryByTestId('login-button')).not.toBeInTheDocument()
    })

    it('gives way to the profile button once signed in', () => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      useCurrentUser().isLoggedIn = computed(() => true)
      renderToolbar()

      expect(screen.queryByTestId('login-button')).not.toBeInTheDocument()
      expect(screen.getByTestId('current-user-button')).toBeInTheDocument()
    })

    it('stays out of the sidebar on Cloud', () => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      distribution.isCloud = true
      renderToolbar()

      expect(screen.queryByTestId('login-button')).not.toBeInTheDocument()
    })

    it.for([
      { location: 'left', side: 'right' },
      { location: 'right', side: 'left' },
    ] as const)(
      'shows its tooltip toward the canvas when the sidebar is on the $location',
      ({ location, side }) => {
        vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
        useSettingStore().settingValues['Comfy.Sidebar.Location'] = location
        renderToolbar()

        expect(screen.getByTestId('login-button')).toHaveAttribute(
          'data-side',
          side,
        )
      },
    )
  })
})
