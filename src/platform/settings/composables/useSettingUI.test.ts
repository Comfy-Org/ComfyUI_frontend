import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { usePartnerNodeGovernanceStore } from '@/platform/workspace/stores/partnerNodeGovernanceStore'
import { fromPartial } from '@total-typescript/shoehorn'

import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { SettingTreeNode } from '@/platform/settings/composables/useSettingSearch'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import { useWorkspaceUI } from '@/platform/workspace/composables/useWorkspaceUI'
import type { SettingParams } from '@comfyorg/settings-core/types'
import { flattenTree } from '@/utils/treeUtil'

import { useSettingUI as useSettingUIComposable } from './useSettingUI'

const env = vi.hoisted(() => {
  const state = {
    isCloud: false,
    isDesktop: false,
    workspaceRole: 'owner' as 'owner' | 'member',
    partnerNodeGovernanceStatus: 'inactive' as
      | 'inactive'
      | 'loading'
      | 'unconfigured'
      | 'configured'
      | 'ineligible'
      | 'error',
    partnerNodeGovernanceProviders: [] as { id: string }[]
  }
  return { state }
})

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

vi.mock(import('@/composables/useFeatureFlags'))

vi.mock<unknown>(import('@/composables/useVueFeatureFlags'), () => ({
  useVueFeatureFlags: () => ({ shouldRenderVueNodes: ref(false) })
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return env.state.isCloud
  },
  get isDesktop() {
    return env.state.isDesktop
  }
}))

vi.mock(import('@/platform/workspace/composables/useWorkspaceUI'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock<unknown>(
  import('@/platform/account/components/dialogs/settings/BillingTab.vue'),
  async () => {
    const { defineComponent, h } = await import('vue')
    return {
      __esModule: true,
      default: defineComponent(() => () => h('p', 'current billing tab'))
    }
  }
)
vi.mock<unknown>(
  import('@/platform/account/components/dialogs/settings/BillingTabLegacy.vue'),
  async () => {
    const { defineComponent, h } = await import('vue')
    return {
      __esModule: true,
      default: defineComponent(() => () => h('p', '1.60 billing tab'))
    }
  }
)

interface MockSettingParams {
  id: string
  name: string
  type: string
  defaultValue: unknown
  category?: string[]
  deprecated?: boolean
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false
})

function useSettingUI(
  ...options: Parameters<typeof useSettingUIComposable>
): ReturnType<typeof useSettingUIComposable> {
  let result!: ReturnType<typeof useSettingUIComposable>
  const Wrapper = defineComponent({
    setup() {
      result = useSettingUIComposable(...options)
      return () => null
    }
  })
  render(Wrapper, { global: { plugins: [i18n] } })
  return result
}

beforeEach(() => {
  vi.spyOn(usePartnerNodeGovernanceStore(), 'status', 'get').mockImplementation(
    () => {
      return env.state.partnerNodeGovernanceStatus
    }
  )
  vi.spyOn(
    usePartnerNodeGovernanceStore(),
    'providers',
    'get'
  ).mockImplementation(() => {
    return env.state.partnerNodeGovernanceProviders.map((provider) =>
      fromPartial<
        ReturnType<typeof usePartnerNodeGovernanceStore>['providers'][number]
      >(provider)
    )
  })
})

describe('useSettingUI', () => {
  const mockSettings: Record<string, MockSettingParams> = {
    'Comfy.Locale': {
      id: 'Comfy.Locale',
      name: 'Locale',
      type: 'combo',
      defaultValue: 'en'
    },
    'LiteGraph.Zoom': {
      id: 'LiteGraph.Zoom',
      name: 'Zoom',
      type: 'slider',
      defaultValue: 1
    },
    'Appearance.Theme': {
      id: 'Appearance.Theme',
      name: 'Theme',
      type: 'combo',
      defaultValue: 'dark'
    }
  }

  beforeEach(() => {
    Object.assign(env.state, {
      isCloud: false,
      isDesktop: false,
      workspaceRole: 'owner',
      partnerNodeGovernanceStatus: 'inactive',
      partnerNodeGovernanceProviders: []
    })
    vi.mocked(useWorkspaceUI()).workspaceRole = computed(
      () => env.state.workspaceRole
    )

    Object.assign(useSettingStore(), { settingsById: mockSettings })
  })

  function findCategory(
    categories: SettingTreeNode[],
    label: string
  ): SettingTreeNode | undefined {
    return categories.find((c) => c.label === label)
  }

  it('defaults to first category when no params are given', () => {
    const { defaultCategory, settingCategories } = useSettingUI()
    expect(defaultCategory.value).toBe(settingCategories.value[0])
  })

  it('resolves category from scrollToSettingId', () => {
    const { defaultCategory, settingCategories } = useSettingUI(
      undefined,
      'Comfy.Locale'
    )
    const comfyCategory = findCategory(settingCategories.value, 'Comfy')
    expect(comfyCategory).toBeDefined()
    expect(defaultCategory.value).toBe(comfyCategory)
  })

  it('resolves different category from scrollToSettingId', () => {
    const { defaultCategory, settingCategories } = useSettingUI(
      undefined,
      'Appearance.Theme'
    )
    const appearanceCategory = findCategory(
      settingCategories.value,
      'Appearance'
    )
    expect(appearanceCategory).toBeDefined()
    expect(defaultCategory.value).toBe(appearanceCategory)
  })

  it('falls back to first category for unknown scrollToSettingId', () => {
    const { defaultCategory, settingCategories } = useSettingUI(
      undefined,
      'NonExistent.Setting'
    )
    expect(defaultCategory.value).toBe(settingCategories.value[0])
  })

  it.for([false, true])(
    'hides Workspace for logged-out users when isCloud is %s',
    (isCloud) => {
      env.state.isCloud = isCloud

      const { navGroups } = useSettingUI()

      expect(navGroups.value.map(({ title }) => title)).not.toContain(
        'Workspace'
      )
    }
  )

  it('omits groups whose only settings are hidden or deprecated', () => {
    Object.assign(useSettingStore(), {
      settingsById: {
        ...mockSettings,
        'Comfy.Graph.Old': {
          id: 'Comfy.Graph.Old',
          name: 'Old',
          type: 'boolean',
          defaultValue: true,
          deprecated: true
        },
        'Comfy.Secret.Value': {
          id: 'Comfy.Secret.Value',
          name: 'Value',
          type: 'hidden',
          defaultValue: ''
        }
      }
    })

    const { settingCategories } = useSettingUI()

    const comfyGroups = findCategory(
      settingCategories.value,
      'Comfy'
    )?.children?.map((group) => group.label)
    expect(comfyGroups).toEqual(['Locale'])
  })

  it('keeps every setting of a two-level category', () => {
    Object.assign(useSettingStore(), {
      settingsById: {
        ...mockSettings,
        'Comfy.UI.TabBarLayout': {
          id: 'Comfy.UI.TabBarLayout',
          name: 'Tab Bar Layout',
          type: 'combo',
          defaultValue: 'Default',
          category: ['Appearance', 'General']
        },
        'Comfy.Appearance.DisableAnimations': {
          id: 'Comfy.Appearance.DisableAnimations',
          name: 'Disable animations',
          type: 'boolean',
          defaultValue: false,
          category: ['Appearance', 'General']
        }
      }
    })

    const { settingCategories } = useSettingUI()

    const general = findCategory(
      settingCategories.value,
      'Appearance'
    )?.children?.find((group) => group.label === 'General')
    expect(general).toBeDefined()
    const ids = flattenTree<SettingParams>(general!).map(
      (setting) => setting.id
    )
    expect(ids).toEqual(
      expect.arrayContaining([
        'Comfy.Appearance.DisableAnimations',
        'Comfy.UI.TabBarLayout'
      ])
    )
    expect(ids).toHaveLength(2)
  })

  it('gives defaultPanel precedence over scrollToSettingId', () => {
    const { defaultCategory } = useSettingUI('about', 'Comfy.Locale')
    expect(defaultCategory.value.key).toBe('about')
  })

  describe('workspace panels', () => {
    beforeEach(() => {
      useCurrentUser().isLoggedIn = computed(() => true)
      vi.mocked(useFeatureFlags().flags).userSecretsEnabled = true
    })

    it('shows Plan & Credits and Members on cloud', () => {
      env.state.isCloud = true
      const { defaultCategory, findPanelByKey, navGroups } =
        useSettingUI('workspace')
      const workspaceItems = navGroups.value
        .find((group) => group.title === 'Workspace')
        ?.items.map(({ id, label }) => ({ id, label }))
      const planCreditsPanel = findPanelByKey('workspace')
      const membersPanel = findPanelByKey('workspace-members')

      expect(workspaceItems).toEqual([
        { id: 'workspace', label: 'PlanCredits' },
        { id: 'workspace-members', label: 'Members' }
      ])
      expect(planCreditsPanel?.component).toBe(membersPanel?.component)
      expect(planCreditsPanel?.props).toEqual({ section: 'planCredits' })
      expect(membersPanel?.props).toEqual({ section: 'members' })
      expect(defaultCategory.value).toMatchObject({
        key: 'workspace',
        label: 'PlanCredits'
      })
    })

    it('swaps Plan & Credits for Billing on cloud when unified billing settings is on', () => {
      env.state.isCloud = true
      const flags = vi.mocked(useFeatureFlags().flags)
      flags.unifiedBillingSettingsEnabled = true
      onTestFinished(() => {
        flags.unifiedBillingSettingsEnabled = false
      })
      const { defaultCategory, findPanelByKey, navGroups } =
        useSettingUI('workspace')
      const workspaceItems = navGroups.value
        .find((group) => group.title === 'Workspace')
        ?.items.map(({ id, label }) => ({ id, label }))

      expect(workspaceItems).toEqual([
        { id: 'workspace', label: 'Billing' },
        { id: 'workspace-members', label: 'Members' }
      ])
      expect(findPanelByKey('workspace')?.props).toBeUndefined()
      expect(findPanelByKey('workspace')?.component).not.toBe(
        findPanelByKey('workspace-members')?.component
      )
      expect(defaultCategory.value).toMatchObject({
        key: 'workspace',
        label: 'Billing'
      })
    })

    it('renders the 1.60 Billing tab until billing_new_ux_enabled turns on', async () => {
      env.state.isCloud = true
      const flags = vi.mocked(useFeatureFlags().flags)
      flags.unifiedBillingSettingsEnabled = true
      flags.billingNewUxEnabled = false
      onTestFinished(() => {
        flags.unifiedBillingSettingsEnabled = false
        flags.billingNewUxEnabled = false
      })
      const billingTab =
        useSettingUI('workspace').findPanelByKey('workspace')?.component
      if (!billingTab) throw new Error('Billing panel missing')
      render(billingTab)

      expect(await screen.findByText('1.60 billing tab')).toBeTruthy()
      expect(screen.queryByText('current billing tab')).toBeNull()

      flags.billingNewUxEnabled = true

      expect(await screen.findByText('current billing tab')).toBeTruthy()
      expect(screen.queryByText('1.60 billing tab')).toBeNull()
    })

    it('keeps Plan & Credits on local when unified billing settings is off', () => {
      env.state.isCloud = false
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = false
      vi.mocked(useFeatureFlags().flags).partnerNodeGovernanceEnabled = true
      const { findPanelByKey, navGroups } = useSettingUI()
      const workspaceItems = navGroups.value
        .find((group) => group.title === 'Workspace')
        ?.items.map(({ id, label }) => ({ id, label }))

      expect(workspaceItems).toEqual([
        { id: 'workspace', label: 'PlanCredits' }
      ])
      expect(findPanelByKey('workspace')?.props).toEqual({
        section: 'planCredits'
      })
      expect(findPanelByKey('workspace-members')).toBeNull()
      expect(findPanelByKey('workspace-allowlist')).toBeNull()
    })

    it.for([
      {
        billingTab: 'off',
        unifiedBillingSettingsEnabled: false,
        panels: ['workspace', 'workspace-members']
      },
      {
        billingTab: 'on',
        unifiedBillingSettingsEnabled: true,
        panels: ['workspace']
      }
    ])(
      'lists $panels on local for an actor who can manage members while the local Billing tab is $billingTab',
      ({ unifiedBillingSettingsEnabled, panels }) => {
        env.state.isCloud = false
        const flags = vi.mocked(useFeatureFlags().flags)
        flags.unifiedBillingSettingsEnabled = unifiedBillingSettingsEnabled
        onTestFinished(() => {
          flags.unifiedBillingSettingsEnabled = false
        })
        vi.mocked(useBillingCapabilities()).canManageMembers = computed(() =>
          receiveServerFact('can_manage_members', true)
        )

        const { navGroups } = useSettingUI()
        const workspaceItemIds = navGroups.value
          .find((group) => group.title === 'Workspace')
          ?.items.map(({ id }) => id)

        expect(workspaceItemIds).toEqual(panels)
      }
    )

    it.for([false, true])(
      'shows Members on cloud when the actor can manage members is %s',
      (canManage) => {
        env.state.isCloud = true
        vi.mocked(useBillingCapabilities()).canManageMembers = computed(() =>
          receiveServerFact('can_manage_members', canManage)
        )

        const { navGroups } = useSettingUI()
        const workspaceItemIds = navGroups.value
          .find((group) => group.title === 'Workspace')
          ?.items.map(({ id }) => id)

        expect(workspaceItemIds).toEqual(['workspace', 'workspace-members'])
      }
    )

    it('mounts the Billing tab on local when unified billing settings is on', () => {
      env.state.isCloud = false
      const flags = vi.mocked(useFeatureFlags().flags)
      flags.unifiedBillingSettingsEnabled = true
      flags.partnerNodeGovernanceEnabled = true
      const { findPanelByKey, navGroups } = useSettingUI('workspace')
      const workspaceItems = navGroups.value
        .find((group) => group.title === 'Workspace')
        ?.items.map(({ id, label }) => ({ id, label }))

      expect(workspaceItems).toEqual([{ id: 'workspace', label: 'Billing' }])
      expect(findPanelByKey('workspace')?.props).toBeUndefined()
      expect(findPanelByKey('workspace-members')).toBeNull()
      expect(findPanelByKey('workspace-allowlist')).toBeNull()
    })

    it.for([false, true])(
      'uses Workspace and General groups when isCloud is %s',
      (isCloud) => {
        env.state.isCloud = isCloud
        const { navGroups } = useSettingUI()

        expect(navGroups.value.map(({ title }) => title)).toEqual([
          'Workspace',
          'General'
        ])
        expect(
          navGroups.value
            .find((group) => group.title === 'General')
            ?.items.map(({ id }) => id)
        ).toEqual([
          'user',
          'root/Comfy',
          'secrets',
          'root/LiteGraph',
          'root/Appearance',
          'keybinding',
          'extension',
          'about'
        ])
      }
    )

    it('keeps the hidden legacy Credits panel reachable by deep link', () => {
      const { defaultCategory, navGroups } = useSettingUI('credits')

      expect(
        navGroups.value.flatMap((group) => group.items.map(({ id }) => id))
      ).not.toContain('credits')
      expect(defaultCategory.value).toMatchObject({
        key: 'credits',
        label: 'Credits'
      })
    })

    it('lists no skills category even when skills are enabled for a signed-in user', () => {
      useSkillPacksStore().flagsEnabled = true
      const { findPanelByKey, navGroups } = useSettingUI()

      expect(
        navGroups.value.flatMap((group) => group.items.map(({ id }) => id))
      ).not.toContain('skill-packs')
      expect(findPanelByKey('skill-packs')).toBeNull()
    })
  })

  describe('plan and credits navigation', () => {
    const navKeys = (groups: { items: { id: string }[] }[]) =>
      groups.flatMap((group) => group.items.map((item) => item.id))

    beforeEach(() => {
      useCurrentUser().isLoggedIn = computed(() => true)
      env.state.isCloud = true
      vi.mocked(useFeatureFlags().flags).partnerNodeGovernanceEnabled = true
    })

    it('exposes workspace sections as Plan & Credits, Members, and Allowlist', () => {
      const { navGroups } = useSettingUI()
      const workspaceGroup = navGroups.value.find(
        ({ title }) => title === 'Workspace'
      )

      expect(workspaceGroup?.items).toMatchObject([
        { id: 'workspace', label: 'PlanCredits' },
        { id: 'workspace-members', label: 'Members' },
        { id: 'workspace-allowlist', label: 'Allowlist' }
      ])
    })

    it('hides Allowlist from workspace members', () => {
      env.state.workspaceRole = 'member'

      const { navGroups } = useSettingUI()

      expect(navKeys(navGroups.value)).not.toContain('workspace-allowlist')
    })

    it('hides Allowlist when governance is unavailable', () => {
      vi.mocked(useFeatureFlags().flags).partnerNodeGovernanceEnabled = false

      const { navGroups } = useSettingUI()

      expect(navKeys(navGroups.value)).not.toContain('workspace-allowlist')
    })

    it('shows the crown when ineligible with providers present (policy-restricted)', () => {
      env.state.partnerNodeGovernanceStatus = 'ineligible'
      env.state.partnerNodeGovernanceProviders = [{ id: 'provider-a' }]

      const { navGroups } = useSettingUI()
      const allowlistItem = navGroups.value
        .flatMap((group) => group.items)
        .find((item) => item.id === 'workspace-allowlist')

      expect(allowlistItem?.suffixIcon).toBe('icon-[lucide--crown]')
    })

    it('does not show the crown when ineligible with no providers (catalog 403)', () => {
      env.state.partnerNodeGovernanceStatus = 'ineligible'
      env.state.partnerNodeGovernanceProviders = []

      const { navGroups } = useSettingUI()
      const allowlistItem = navGroups.value
        .flatMap((group) => group.items)
        .find((item) => item.id === 'workspace-allowlist')

      expect(allowlistItem?.suffixIcon).toBeUndefined()
    })

    it('uses Plan & Credits for logged-in local users', () => {
      env.state.isCloud = false
      const { navGroups } = useSettingUI()

      expect(navKeys(navGroups.value)).toContain('workspace')
      expect(navKeys(navGroups.value)).not.toContain('credits')
      expect(navKeys(navGroups.value)).not.toContain('workspace-members')
      expect(navKeys(navGroups.value)).not.toContain('workspace-allowlist')
    })
  })
})
