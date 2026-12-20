import { getActivePinia } from 'pinia'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { usePartnerNodeGovernanceStore } from '@/platform/workspace/stores/partnerNodeGovernanceStore'
import { useDialogStore } from '@/stores/dialogStore'
import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'
import type { PartnerNodePolicy } from '@/platform/workspace/api/partnerNodePolicyApi'
import { useWorkspaceUI } from '@/platform/workspace/composables/useWorkspaceUI'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'

import PartnerNodeAccessPanel from './PartnerNodeAccessPanel.vue'

const { mockShowConfirmDialog, mockWorkspaceRole } = vi.hoisted(() => {
  // oxlint-disable-next-line typescript/no-require-imports, typescript/consistent-type-imports
  const { ref } = require('vue') as typeof import('vue')
  return {
    mockShowConfirmDialog: vi.fn(),
    mockWorkspaceRole: ref<'owner' | 'member'>('owner'),
  }
})

vi.mock(import('@/components/dialog/confirm/confirmDialog'), () => ({
  showConfirmDialog: mockShowConfirmDialog,
}))

vi.mock(import('@/platform/workspace/api/partnerNodePolicyApi'), () => ({
  getPartnerNodePolicy: vi.fn(() => new Promise<never>(() => {})),
  getPartnerProviders: vi.fn(() => new Promise<never>(() => {})),
}))

vi.mock(import('@/platform/workspace/composables/useWorkspaceUI'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function nodeDef(
  name: string,
  displayName: string,
  category: string,
): ComfyNodeDefImpl {
  return {
    name,
    display_name: displayName,
    category,
    api_node: true,
  } as ComfyNodeDefImpl
}

function renderComponent() {
  return render(PartnerNodeAccessPanel, {
    global: { plugins: [getActivePinia()!, i18n] },
  })
}

function restrictPolicy(
  entries: PartnerNodePolicy['providers'] = [
    { providerId: 'openai', enabled: true },
  ],
) {
  Object.assign(usePartnerNodeGovernanceStore(), {
    policy: {
      enforcementEnabled: true,
      providers: entries,
    },
  })
}

const allowAllSwitchName = 'Allow all partner models'

async function openBulkMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Disable all' }))
}

beforeEach(() => {
  const workspaceUI = vi.mocked(useWorkspaceUI())
  workspaceUI.workspaceRole = computed(() => mockWorkspaceRole.value)
  vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
})

beforeEach(async () => {
  vi.mocked(usePartnerNodeGovernanceStore().isProviderEnabled).mockReturnValue(
    false,
  )
  vi.mocked(usePartnerNodeGovernanceStore().loadPolicy).mockResolvedValue(
    undefined,
  )
  vi.mocked(
    usePartnerNodeGovernanceStore().setAllProvidersEnabled,
  ).mockResolvedValue(undefined)
  vi.mocked(
    usePartnerNodeGovernanceStore().setEnforcementEnabled,
  ).mockResolvedValue(undefined)
  vi.mocked(
    usePartnerNodeGovernanceStore().setProviderEnabled,
  ).mockResolvedValue(undefined)
  vi.mocked(
    usePartnerNodeGovernanceStore().setProvidersEnabled,
  ).mockResolvedValue(undefined)
  Object.assign(usePartnerNodeGovernanceStore(), {
    governedWorkspaceId: 'workspace-one',
  })
  await nextTick()
})

describe('PartnerNodeAccessPanel', () => {
  beforeEach(() => {
    vi.useRealTimers()
    Object.assign(usePartnerNodeGovernanceStore(), {
      governedWorkspaceId: 'workspace-one',
    })
    Object.assign(usePartnerNodeGovernanceStore(), { status: 'configured' })
    mockWorkspaceRole.value = 'owner'
    Object.assign(usePartnerNodeGovernanceStore(), { isSaving: false })
    Object.assign(usePartnerNodeGovernanceStore(), { policy: null })
    Object.assign(usePartnerNodeGovernanceStore(), {
      providers: [
        {
          id: 'openai',
          displayName: 'OpenAI (inc. Sora)',
          nodeCategories: ['OpenAI', 'Sora'],
        },
        {
          id: 'route-only',
          displayName: 'Route only',
          nodeCategories: [],
        },
      ],
    })
    Object.assign(useNodeDefStore(), {
      nodeDefsByName: {
        ImageNode: nodeDef('ImageNode', 'Create image', 'partner/image/OpenAI'),
        VideoNode: nodeDef('VideoNode', 'Create video', 'partner/video/Sora'),
      },
    })
    vi.mocked(
      usePartnerNodeGovernanceStore().isProviderEnabled,
    ).mockReturnValue(true)
    vi.mocked(
      usePartnerNodeGovernanceStore().setAllProvidersEnabled,
    ).mockResolvedValue(undefined)
    vi.mocked(
      usePartnerNodeGovernanceStore().setEnforcementEnabled,
    ).mockResolvedValue(undefined)
    vi.mocked(
      usePartnerNodeGovernanceStore().setProviderEnabled,
    ).mockResolvedValue(undefined)
    vi.mocked(
      usePartnerNodeGovernanceStore().setProvidersEnabled,
    ).mockResolvedValue(undefined)
    mockShowConfirmDialog.mockReturnValue({ key: 'disable-all-dialog' })
  })

  it('groups object-info nodes under visible catalog providers', async () => {
    const user = userEvent.setup()
    renderComponent()

    expect(screen.getByText('OpenAI (inc. Sora)')).toBeTruthy()
    expect(screen.getByText('2 models')).toBeTruthy()
    expect(screen.queryByText('Route only')).toBeNull()
    expect(screen.queryByText('Create image')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'OpenAI (inc. Sora)' }))

    expect(screen.getByText('Create image')).toBeTruthy()
    expect(screen.getByText('Create video')).toBeTruthy()
  })

  it('sorts providers from the Provider column header', async () => {
    const user = userEvent.setup()
    restrictPolicy([
      { providerId: 'openai', enabled: true },
      { providerId: 'acme', enabled: true },
    ])
    Object.assign(usePartnerNodeGovernanceStore(), {
      providers: [
        ...usePartnerNodeGovernanceStore().providers,
        {
          id: 'acme',
          displayName: 'Acme',
          nodeCategories: ['Acme'],
        },
      ],
    })
    renderComponent()

    const table = screen.getByRole('table', {
      name: 'Partner model providers',
    })
    const providerHeader = within(table).getByRole('columnheader', {
      name: 'Provider',
    })
    expect(providerHeader).toHaveAttribute('aria-sort', 'ascending')
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Acme')

    await user.click(within(providerHeader).getByRole('button'))

    expect(providerHeader).toHaveAttribute('aria-sort', 'descending')
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent(
      'OpenAI (inc. Sora)',
    )
  })

  it('sorts providers by model count', async () => {
    const user = userEvent.setup()
    restrictPolicy([
      { providerId: 'openai', enabled: true },
      { providerId: 'acme', enabled: true },
    ])
    Object.assign(usePartnerNodeGovernanceStore(), {
      providers: [
        ...usePartnerNodeGovernanceStore().providers,
        {
          id: 'acme',
          displayName: 'Acme',
          nodeCategories: ['Acme'],
        },
      ],
    })
    useNodeDefStore().nodeDefsByName.AcmeNode = nodeDef(
      'AcmeNode',
      'Enhance image',
      'partner/image/Acme',
    )
    renderComponent()

    const table = screen.getByRole('table', {
      name: 'Partner model providers',
    })
    const modelsHeader = within(table).getByRole('columnheader', {
      name: 'Models',
    })
    expect(modelsHeader).toHaveAttribute('aria-sort', 'none')

    await user.click(within(modelsHeader).getByRole('button'))

    expect(modelsHeader).toHaveAttribute('aria-sort', 'descending')
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent(
      'OpenAI (inc. Sora)',
    )
  })

  it('sorts providers from the State column header', async () => {
    const user = userEvent.setup()
    restrictPolicy([
      { providerId: 'openai', enabled: false },
      { providerId: 'acme', enabled: true },
    ])
    vi.mocked(
      usePartnerNodeGovernanceStore().isProviderEnabled,
    ).mockImplementation((providerId: string) => providerId !== 'openai')
    Object.assign(usePartnerNodeGovernanceStore(), {
      providers: [
        ...usePartnerNodeGovernanceStore().providers,
        {
          id: 'acme',
          displayName: 'Acme',
          nodeCategories: ['Acme'],
        },
      ],
    })
    renderComponent()

    const table = screen.getByRole('table', {
      name: 'Partner model providers',
    })
    const stateHeader = within(table).getByRole('columnheader', {
      name: 'State',
    })

    await user.click(within(stateHeader).getByRole('button'))

    expect(stateHeader).toHaveAttribute('aria-sort', 'descending')
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Acme')
  })

  it('searches both provider and model names', async () => {
    const user = userEvent.setup()
    Object.assign(usePartnerNodeGovernanceStore(), {
      providers: [
        ...usePartnerNodeGovernanceStore().providers,
        {
          id: 'acme',
          displayName: 'Acme',
          nodeCategories: ['Acme'],
        },
      ],
    })
    useNodeDefStore().nodeDefsByName.AcmeNode = nodeDef(
      'AcmeNode',
      'Enhance image',
      'partner/image/Acme',
    )
    useNodeDefStore().nodeDefsByName.AcmeResize = nodeDef(
      'AcmeResize',
      'Resize video',
      'partner/video/Acme',
    )
    renderComponent()

    await user.type(
      screen.getByRole('combobox', {
        name: 'Search providers and partner models...',
      }),
      'Enhance',
    )

    expect(screen.getByText('Acme')).toBeTruthy()
    expect(screen.getByText('1 of 2 matches')).toBeTruthy()
    expect(screen.queryByText('Enhance image')).toBeNull()
    expect(screen.queryByText('OpenAI (inc. Sora)')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Acme' }))
    expect(screen.getByText('Enhance image')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Acme' }))
    expect(screen.queryByText('Enhance image')).toBeNull()
  })

  it('keeps provider-name matches collapsed while searching', async () => {
    const user = userEvent.setup()
    Object.assign(usePartnerNodeGovernanceStore(), {
      providers: [
        ...usePartnerNodeGovernanceStore().providers,
        {
          id: 'acme',
          displayName: 'Acme',
          nodeCategories: ['Acme'],
        },
      ],
    })
    useNodeDefStore().nodeDefsByName.AcmeNode = nodeDef(
      'AcmeNode',
      'Enhance image',
      'partner/image/Acme',
    )
    renderComponent()
    const search = screen.getByRole('combobox', {
      name: 'Search providers and partner models...',
    })

    await user.type(search, 'Acme')
    expect(screen.queryByText('Enhance image')).toBeNull()
    expect(screen.getByText('1 model')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Acme' }))
    expect(screen.getByText('Enhance image')).toBeTruthy()
  })

  it('keeps name-matched providers without loaded nodes', async () => {
    const user = userEvent.setup()
    Object.assign(usePartnerNodeGovernanceStore(), {
      providers: [
        ...usePartnerNodeGovernanceStore().providers,
        {
          id: 'acme',
          displayName: 'Acme',
          nodeCategories: ['Acme'],
        },
      ],
    })
    renderComponent()
    const search = screen.getByRole('combobox', {
      name: 'Search providers and partner models...',
    })

    await user.type(search, 'Acme')

    expect(screen.getByText('Acme')).toBeTruthy()
    expect(screen.getByText('0 models')).toBeTruthy()

    await user.clear(search)
    await user.type(search, 'Missing')

    expect(
      screen.getByText('No providers or partner models found'),
    ).toBeTruthy()
  })

  it('shows stored disabled state while restricted', () => {
    restrictPolicy([{ providerId: 'openai', enabled: false }])
    vi.mocked(
      usePartnerNodeGovernanceStore().isProviderEnabled,
    ).mockReturnValue(false)
    renderComponent()

    expect(
      screen
        .getByRole('switch', { name: allowAllSwitchName })
        .getAttribute('aria-checked'),
    ).toBe('false')
    expect(screen.getByText('2 models')).toBeTruthy()
    expect(
      screen
        .getByRole('switch', { name: 'Set access for OpenAI (inc. Sora)' })
        .getAttribute('aria-checked'),
    ).toBe('false')
  })

  it('hides provider controls while access is unrestricted', () => {
    Object.assign(usePartnerNodeGovernanceStore(), {
      policy: {
        enforcementEnabled: false,
        providers: [{ providerId: 'openai', enabled: false }],
      },
    })
    vi.mocked(
      usePartnerNodeGovernanceStore().isProviderEnabled,
    ).mockReturnValue(false)
    renderComponent()

    expect(
      screen.getByText(
        'Turn off to choose which partner models users can run.',
      ),
    ).toBeTruthy()
    expect(screen.getByText('2 models')).toBeTruthy()
    expect(
      screen.queryByRole('switch', {
        name: 'Set access for OpenAI (inc. Sora)',
      }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Disable all' }),
    ).not.toBeInTheDocument()
  })

  it('summarizes allowed models under the table', async () => {
    const summary = (expected: string) =>
      screen.getByText(
        (_, element) =>
          element?.tagName === 'SPAN' && element.textContent === expected,
      )
    renderComponent()

    expect(summary('All partner models allowed')).toBeInTheDocument()

    restrictPolicy([{ providerId: 'openai', enabled: true }])
    await nextTick()

    expect(summary('2 partner models allowed')).toBeInTheDocument()
  })

  it('warns about future partner models while restricted', () => {
    restrictPolicy()
    renderComponent()

    expect(
      screen.getByText(
        'Users can only run the models allowed below. New models are disabled by default.',
      ),
    ).toBeTruthy()
  })

  it('applies bulk enable to every provider from the menu', async () => {
    const user = userEvent.setup()
    restrictPolicy([{ providerId: 'openai', enabled: false }])
    vi.mocked(
      usePartnerNodeGovernanceStore().isProviderEnabled,
    ).mockReturnValue(false)
    renderComponent()

    await openBulkMenu(user)
    await user.click(
      screen.getByRole('menuitem', { name: 'Enable all 1 provider' }),
    )

    expect(
      usePartnerNodeGovernanceStore().setProvidersEnabled,
    ).toHaveBeenCalledWith(['openai'], true)
  })

  it('disables no-op bulk actions in the menu', async () => {
    const user = userEvent.setup()
    restrictPolicy([{ providerId: 'openai', enabled: true }])
    renderComponent()

    await openBulkMenu(user)

    expect(
      screen.getByRole('menuitem', { name: 'Disable all 1 provider' }),
    ).not.toHaveAttribute('aria-disabled', 'true')
    expect(
      screen.getByRole('menuitem', { name: 'Enable all 1 provider' }),
    ).toHaveAttribute('aria-disabled', 'true')
  })

  it('scopes bulk actions to matching providers while searching', async () => {
    const user = userEvent.setup()
    restrictPolicy([
      { providerId: 'openai', enabled: true },
      { providerId: 'acme', enabled: true },
    ])
    Object.assign(usePartnerNodeGovernanceStore(), {
      providers: [
        ...usePartnerNodeGovernanceStore().providers,
        {
          id: 'acme',
          displayName: 'Acme',
          nodeCategories: ['Acme'],
        },
      ],
    })
    renderComponent()

    await user.type(
      screen.getByRole('combobox', {
        name: 'Search providers and partner models...',
      }),
      'Acme',
    )
    await openBulkMenu(user)
    await user.click(
      screen.getByRole('menuitem', { name: 'Disable 1 matching provider' }),
    )

    expect(mockShowConfirmDialog).not.toHaveBeenCalled()
    expect(
      usePartnerNodeGovernanceStore().setProvidersEnabled,
    ).toHaveBeenCalledWith(['acme'], false)
  })

  it('surfaces save failures', async () => {
    const user = userEvent.setup()
    restrictPolicy()
    vi.mocked(
      usePartnerNodeGovernanceStore().setProviderEnabled,
    ).mockRejectedValueOnce(new Error('Save failed'))
    renderComponent()

    await user.click(
      screen.getByRole('switch', {
        name: 'Set access for OpenAI (inc. Sora)',
      }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Partner model access couldn't be updated. Try again.",
    )
  })

  it('keeps a provider on the server state when its save fails', async () => {
    const user = userEvent.setup()
    restrictPolicy()
    vi.mocked(
      usePartnerNodeGovernanceStore().isProviderEnabled,
    ).mockReturnValue(true)
    vi.mocked(
      usePartnerNodeGovernanceStore().setProviderEnabled,
    ).mockRejectedValueOnce(new Error('Save failed'))
    renderComponent()
    const providerSwitch = screen.getByRole('switch', {
      name: 'Set access for OpenAI (inc. Sora)',
    })

    expect(providerSwitch.getAttribute('aria-checked')).toBe('true')

    await user.click(providerSwitch)
    await screen.findByRole('alert')

    expect(
      usePartnerNodeGovernanceStore().setProviderEnabled,
    ).toHaveBeenCalledWith('openai', false)
    expect(providerSwitch.getAttribute('aria-checked')).toBe('true')
  })

  it('locks provider controls while saving', () => {
    restrictPolicy()
    Object.assign(usePartnerNodeGovernanceStore(), { isSaving: true })
    renderComponent()

    expect(
      screen.getByRole('switch', { name: allowAllSwitchName }),
    ).toBeDisabled()
    expect(
      screen.getByRole('switch', {
        name: 'Set access for OpenAI (inc. Sora)',
      }),
    ).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Disable all' })).toBeDisabled()
  })

  it('locks policy controls when the owner loses workspace access', async () => {
    restrictPolicy()
    renderComponent()

    expect(
      screen.getByRole('switch', { name: allowAllSwitchName }),
    ).toBeEnabled()

    mockWorkspaceRole.value = 'member'
    await nextTick()

    expect(
      screen.getByText(
        'Only workspace owners can update partner model access.',
      ),
    ).toBeTruthy()
    expect(
      screen.getByRole('switch', { name: allowAllSwitchName }),
    ).toBeDisabled()
    expect(
      screen.getByRole('switch', {
        name: 'Set access for OpenAI (inc. Sora)',
      }),
    ).toBeDisabled()
  })

  it('confirms before disabling every provider', async () => {
    const user = userEvent.setup()
    restrictPolicy()
    renderComponent()

    await openBulkMenu(user)
    await user.click(
      screen.getByRole('menuitem', { name: 'Disable all 1 provider' }),
    )

    expect(mockShowConfirmDialog).toHaveBeenCalledOnce()
    const options = mockShowConfirmDialog.mock.calls[0][0]
    expect(options.headerProps.title).toBe('Disable all providers?')
    await options.footerProps.onConfirm()
    expect(
      usePartnerNodeGovernanceStore().setAllProvidersEnabled,
    ).toHaveBeenCalledWith(false)
    expect(useDialogStore().closeDialog).toHaveBeenCalled()
  })

  it('ignores a disable-all confirmation after the workspace changes', async () => {
    const user = userEvent.setup()
    restrictPolicy()
    renderComponent()

    await openBulkMenu(user)
    await user.click(
      screen.getByRole('menuitem', { name: 'Disable all 1 provider' }),
    )
    const options = mockShowConfirmDialog.mock.calls[0][0]
    Object.assign(usePartnerNodeGovernanceStore(), {
      governedWorkspaceId: 'workspace-two',
    })
    await options.footerProps.onConfirm()

    expect(
      usePartnerNodeGovernanceStore().setAllProvidersEnabled,
    ).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).toHaveBeenCalled()
  })

  it('ignores a disable-all confirmation after the owner loses access', async () => {
    const user = userEvent.setup()
    restrictPolicy()
    renderComponent()

    await openBulkMenu(user)
    await user.click(
      screen.getByRole('menuitem', { name: 'Disable all 1 provider' }),
    )
    const options = mockShowConfirmDialog.mock.calls[0][0]
    mockWorkspaceRole.value = 'member'
    await options.footerProps.onConfirm()

    expect(
      usePartnerNodeGovernanceStore().setAllProvidersEnabled,
    ).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).toHaveBeenCalled()
  })

  it('confirms before turning on restrictions', async () => {
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByRole('switch', { name: allowAllSwitchName }))

    const options = mockShowConfirmDialog.mock.calls[0][0]
    expect(options.headerProps.title).toBe('Restrict access to partner models?')
    await options.footerProps.onConfirm()
    expect(
      usePartnerNodeGovernanceStore().setEnforcementEnabled,
    ).toHaveBeenCalledWith(true)
  })

  it('ignores a restriction confirmation after the workspace changes', async () => {
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByRole('switch', { name: allowAllSwitchName }))
    const options = mockShowConfirmDialog.mock.calls[0][0]
    Object.assign(usePartnerNodeGovernanceStore(), {
      governedWorkspaceId: 'workspace-two',
    })
    await options.footerProps.onConfirm()

    expect(
      usePartnerNodeGovernanceStore().setEnforcementEnabled,
    ).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).toHaveBeenCalled()
  })

  it('ignores a restriction confirmation after a workspace round trip', async () => {
    const user = userEvent.setup()
    Object.assign(usePartnerNodeGovernanceStore(), {
      policy: {
        enforcementEnabled: false,
        providers: [{ providerId: 'openai', enabled: true }],
      },
    })
    renderComponent()

    await user.click(screen.getByRole('switch', { name: allowAllSwitchName }))
    const options = mockShowConfirmDialog.mock.calls[0][0]
    Object.assign(usePartnerNodeGovernanceStore(), {
      governedWorkspaceId: 'workspace-two',
    })
    Object.assign(usePartnerNodeGovernanceStore(), {
      policy: {
        enforcementEnabled: false,
        providers: [{ providerId: 'openai', enabled: false }],
      },
    })
    Object.assign(usePartnerNodeGovernanceStore(), {
      governedWorkspaceId: 'workspace-one',
    })
    await options.footerProps.onConfirm()

    expect(
      usePartnerNodeGovernanceStore().setEnforcementEnabled,
    ).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).toHaveBeenCalled()
  })

  it('keeps the access toggle in place until the change is confirmed', async () => {
    const user = userEvent.setup()
    renderComponent()
    const toggle = screen.getByRole('switch', { name: allowAllSwitchName })

    await user.click(toggle)

    expect(mockShowConfirmDialog).toHaveBeenCalledOnce()
    expect(toggle.getAttribute('aria-checked')).toBe('true')

    const options = mockShowConfirmDialog.mock.calls[0][0]
    options.footerProps.onCancel()
    await nextTick()

    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(
      usePartnerNodeGovernanceStore().setEnforcementEnabled,
    ).not.toHaveBeenCalled()
  })

  it('toggles access mode from the keyboard', async () => {
    const user = userEvent.setup()
    renderComponent()

    screen.getByRole('switch', { name: allowAllSwitchName }).focus()
    await user.keyboard(' ')

    await vi.waitFor(() => expect(mockShowConfirmDialog).toHaveBeenCalledOnce())
  })

  it.for(['loading', 'error'] as const)(
    'locks the access toggle while policy status is %s',
    (status) => {
      Object.assign(usePartnerNodeGovernanceStore(), { status: status })
      renderComponent()

      expect(
        screen.getByRole('switch', { name: allowAllSwitchName }),
      ).toBeDisabled()
    },
  )

  it.for(['ineligible', 'inactive'] as const)(
    'shows an unavailable state while policy status is %s',
    (status) => {
      Object.assign(usePartnerNodeGovernanceStore(), { status: status })
      Object.assign(usePartnerNodeGovernanceStore(), { providers: [] })
      renderComponent()

      expect(
        screen.getByText(
          'Partner model access is unavailable for this workspace.',
        ),
      ).toBeInTheDocument()
    },
  )

  it('offers the enterprise dialog when the gated toggle is clicked', async () => {
    const user = userEvent.setup()
    Object.assign(usePartnerNodeGovernanceStore(), { status: 'ineligible' })
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    renderComponent()

    await user.click(screen.getByRole('switch', { name: allowAllSwitchName }))

    expect(mockShowConfirmDialog).toHaveBeenCalledOnce()
    const options = mockShowConfirmDialog.mock.calls[0][0]
    expect(options.headerProps.title).toBe(
      'Restricting partner models is an Enterprise feature',
    )
    expect(options.footerProps.cancelText).toBe('Not now')
    expect(options.footerProps.confirmText).toBe('Contact us')
    await options.footerProps.onConfirm()

    expect(openSpy).toHaveBeenCalledWith(
      'https://comfy.org/cloud/enterprise/?utm_source=comfyui_local&utm_medium=product&utm_campaign=partner_node_access',
      '_blank',
    )
    expect(useDialogStore().closeDialog).toHaveBeenCalled()
    openSpy.mockRestore()
  })

  it('shows the enterprise upsell when the catalog loads but policy access is forbidden', () => {
    Object.assign(usePartnerNodeGovernanceStore(), { status: 'ineligible' })
    renderComponent()

    expect(screen.getByText('Enterprise')).toBeTruthy()
    expect(
      screen.getByText(
        'Restricting partner models is an Enterprise plan feature.',
      ),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Contact us' })).toBeEnabled()
    expect(screen.getByText('2 models')).toBeTruthy()

    const toggle = screen.getByRole('switch', { name: allowAllSwitchName })
    expect(toggle).not.toBeDisabled()
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(
      screen.queryByRole('button', { name: 'Disable all' }),
    ).not.toBeInTheDocument()
  })

  it('confirms expanded access when a restricted provider is disabled', async () => {
    const user = userEvent.setup()
    restrictPolicy([{ providerId: 'openai', enabled: false }])
    vi.mocked(
      usePartnerNodeGovernanceStore().isProviderEnabled,
    ).mockImplementation((providerId: string) => providerId !== 'openai')
    renderComponent()

    await user.click(screen.getByRole('switch', { name: allowAllSwitchName }))

    const options = mockShowConfirmDialog.mock.calls[0][0]
    expect(options.headerProps.title).toBe(
      'Allow access to all partner models?',
    )
    await options.footerProps.onConfirm()
    expect(
      usePartnerNodeGovernanceStore().setEnforcementEnabled,
    ).toHaveBeenCalledWith(false)
  })

  it('confirms before returning to unrestricted when every provider is enabled', async () => {
    const user = userEvent.setup()
    restrictPolicy()
    renderComponent()

    await user.click(screen.getByRole('switch', { name: allowAllSwitchName }))

    expect(mockShowConfirmDialog).toHaveBeenCalledOnce()
    expect(
      usePartnerNodeGovernanceStore().setEnforcementEnabled,
    ).not.toHaveBeenCalled()
    const options = mockShowConfirmDialog.mock.calls[0][0]
    expect(options.headerProps.title).toBe(
      'Allow access to all partner models?',
    )
    expect(options.props.promptText).toBe(
      'Partner models from every provider will become available to every workspace member. This can take up to 10 minutes to apply across your workspace.',
    )
    await options.footerProps.onConfirm()
    expect(
      usePartnerNodeGovernanceStore().setEnforcementEnabled,
    ).toHaveBeenCalledWith(false)
  })

  it('retries a failed load', async () => {
    const user = userEvent.setup()
    Object.assign(usePartnerNodeGovernanceStore(), { status: 'error' })
    renderComponent()

    expect(
      screen.getByText("Partner model access couldn't be loaded."),
    ).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(usePartnerNodeGovernanceStore().loadPolicy).toHaveBeenCalledOnce()
  })
})
