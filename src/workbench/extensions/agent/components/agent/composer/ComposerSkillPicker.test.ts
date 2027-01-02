import userEvent from '@testing-library/user-event'
import {
  getDefaultNormalizer,
  render,
  screen,
  within,
} from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'
import {
  listBuiltinSkills,
  listSkillPacks,
  SkillPacksApiError,
} from '@/platform/skills/api/skillsApi'
import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { BuiltinSkill, SkillPack } from '@/platform/skills/types'
import Composer from '@/workbench/extensions/agent/components/agent/Composer.vue'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

import { setupInlinePromptEditorDom } from './inlinePromptEditorTestSetup'

const distribution = vi.hoisted(() => ({ isCloud: false }))

setupInlinePromptEditorDom()
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))
vi.mock(import('firebase/auth'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/skills/api/skillsApi'), { spy: true })

const COMFY_BATCH_DESC =
  'Load this skill when running a batch of image prompts across variations.'
const COMFY_PRODUCT_DESC =
  'Load this skill when producing a commercial product ad.'

function pack(name: string, description: string): SkillPack {
  return {
    id: name,
    name,
    description,
    body: 'User instructions',
    body_hash: 'hash',
    created_at: '2026-10-06T00:00:00Z',
    updated_at: '2026-10-06T00:00:00Z',
  }
}

function builtin(name: string, description: string): BuiltinSkill {
  return { name, description }
}

function mountComposer({
  userPacks = [
    pack('portrait', 'Compose a portrait'),
    pack('profile-shot', 'Frame a profile shot'),
  ],
  comfySkills = [
    builtin('batch-generation', COMFY_BATCH_DESC),
    builtin('product-ad', COMFY_PRODUCT_DESC),
  ],
}: {
  userPacks?: SkillPack[]
  comfySkills?: BuiltinSkill[]
} = {}) {
  const skills = useSkillPacksStore()
  skills.flagsEnabled = true
  skills.hasLoaded = true
  skills.catalogConfirmed = true
  skills.packs = userPacks
  vi.spyOn(skills, 'startFlagGate').mockResolvedValue()

  const builtinStore = useBuiltinSkillsStore()
  builtinStore.hasLoaded = true
  builtinStore.catalogConfirmed = true
  builtinStore.skills = comfySkills

  const rendered = render(Composer, {
    props: { hasWorkflowTarget: true },
    global: { plugins: [i18n] },
  })
  return {
    ...rendered,
    skills,
    builtinStore,
    composer: useAgentComposerStore(),
  }
}

async function typeInComposer(text: string, user = userEvent.setup()) {
  await user.click(screen.getByRole('textbox'))
  await user.keyboard(text)
  return user
}

describe('Composer slash skill picker groups', () => {
  beforeEach(() => {
    distribution.isCloud = false
    vi.mocked(listSkillPacks).mockResolvedValue([
      pack('portrait', 'Compose a portrait'),
      pack('profile-shot', 'Frame a profile shot'),
    ])
    vi.mocked(listBuiltinSkills).mockResolvedValue({
      status: 'ok',
      skills: [
        builtin('batch-generation', COMFY_BATCH_DESC),
        builtin('product-ad', COMFY_PRODUCT_DESC),
      ],
    })
  })

  it('shows Your skills and Comfy skills groups on bare slash with no row highlighted and ArrowDown skipping headers', async () => {
    mountComposer()
    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    const userGroup = within(menu).getByRole('group', { name: 'Your skills' })
    const comfyGroup = within(menu).getByRole('group', { name: 'Comfy skills' })
    expect(within(menu).getByRole('separator')).toBeVisible()
    expect(within(userGroup).getAllByRole('menuitem')).toHaveLength(2)
    expect(within(comfyGroup).getAllByRole('menuitem')).toHaveLength(2)

    const allItems = within(menu).getAllByRole('menuitem')
    expect(allItems.map((item) => item.getAttribute('data-active'))).toEqual([
      'false',
      'false',
      'false',
      'false',
    ])
    expect(screen.getByRole('textbox')).not.toHaveAttribute(
      'aria-activedescendant',
    )

    await userEvent.keyboard('{ArrowDown}')
    expect(
      within(userGroup).getByRole('menuitem', { name: 'portrait' }),
    ).toHaveAttribute('data-active', 'true')

    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(
      within(comfyGroup).getByRole('menuitem', { name: 'batch-generation' }),
    ).toHaveAttribute('data-active', 'true')
  })

  it.for([
    {
      query: 'pro',
      expectedGroups: ['Your skills', 'Comfy skills'],
      absentGroups: [],
      separators: 1,
      firstActive: 'profile-shot',
    },
    {
      query: 'por',
      expectedGroups: ['Your skills'],
      absentGroups: ['Comfy skills'],
      separators: 0,
      firstActive: 'portrait',
    },
    {
      query: 'bat',
      expectedGroups: ['Comfy skills'],
      absentGroups: ['Your skills'],
      separators: 0,
      firstActive: 'batch-generation',
    },
  ])(
    'shows headers only for matching groups when typing /$query and highlights $firstActive',
    async ({
      query,
      expectedGroups,
      absentGroups,
      separators,
      firstActive,
    }) => {
      mountComposer()
      await typeInComposer(`/${query}`)

      const menu = screen.getByRole('menu', { name: 'Skills' })
      expect(
        within(menu)
          .getAllByRole('group')
          .map((group) => group.getAttribute('aria-labelledby')),
      ).toHaveLength(expectedGroups.length)
      expect(within(menu).queryAllByRole('separator')).toHaveLength(separators)
      expect(
        within(menu).getByRole('menuitem', { name: firstActive }),
      ).toHaveAttribute('data-active', 'true')
      expect(
        expectedGroups.map((name) =>
          Boolean(within(menu).getByRole('group', { name })),
        ),
      ).toEqual(expectedGroups.map(() => true))
      expect(
        absentGroups.map((name) => within(menu).queryByRole('group', { name })),
      ).toEqual(absentGroups.map(() => null))
    },
  )

  it('picks a Comfy skill from the slash picker as the same reference and replaces an earlier skill in one undo step', async () => {
    const { composer, emitted } = mountComposer()
    await typeInComposer('/por')
    await userEvent.keyboard('{Enter}')
    expect(composer.prompt.references).toMatchObject([{ name: 'portrait' }])

    await userEvent.keyboard(' /bat')
    await userEvent.keyboard('{Enter}')

    expect(composer.prompt.references).toEqual([
      expect.objectContaining({
        kind: 'skill',
        name: 'batch-generation',
        description: COMFY_BATCH_DESC,
      }),
    ])
    expect(screen.queryByRole('menu', { name: 'Skills' })).toBeNull()
    expect(emitted().send).toBeUndefined()

    await userEvent.keyboard('{Control>}z{/Control}')
    expect(composer.prompt.references).toMatchObject([{ name: 'portrait' }])
  })

  it('shows the Comfy skill full description card when highlighted in the slash picker while keeping the row name-only', async () => {
    vi.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mountComposer()
    await typeInComposer('/bat', user)
    const row = screen.getByRole('menuitem', { name: 'batch-generation' })
    expect(row).toHaveTextContent(/^batch-generation$/)

    await vi.advanceTimersByTimeAsync(300)
    expect(
      screen.getByText(COMFY_BATCH_DESC, {
        normalizer: getDefaultNormalizer({ collapseWhitespace: false }),
      }),
    ).toBeVisible()
  })

  it('omits Your skills header and separator on bare slash when the user has no skills', async () => {
    vi.mocked(listSkillPacks).mockResolvedValue([])
    mountComposer({ userPacks: [] })
    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    expect(
      within(menu).queryByRole('group', { name: 'Your skills' }),
    ).toBeNull()
    expect(
      within(menu).getByRole('group', { name: 'Comfy skills' }),
    ).toBeVisible()
    expect(within(menu).queryByRole('separator')).toBeNull()
  })

  it('hides a shadowed Comfy skill in the slash picker on cloud and keeps it under Your skills only', async () => {
    distribution.isCloud = true
    vi.mocked(listSkillPacks).mockResolvedValue([
      pack('product-ad', 'User product ad'),
    ])
    mountComposer({
      userPacks: [pack('product-ad', 'User product ad')],
    })
    await typeInComposer('/pro')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    const userGroup = within(menu).getByRole('group', { name: 'Your skills' })
    expect(
      within(userGroup).getByRole('menuitem', { name: 'product-ad' }),
    ).toBeVisible()
    expect(
      within(menu).queryByRole('group', { name: 'Comfy skills' }),
    ).toBeNull()
    expect(
      within(menu).getAllByRole('menuitem', { name: 'product-ad' }),
    ).toHaveLength(1)
  })

  it('keeps the Comfy skill and hides a case-insensitively clashing user skill in the slash picker on local', async () => {
    distribution.isCloud = false
    const userPacks = [
      pack('Batch-Generation', 'User batch folder'),
      pack('portrait', 'Compose a portrait'),
    ]
    vi.mocked(listSkillPacks).mockResolvedValue(userPacks)
    mountComposer({ userPacks })
    await typeInComposer('/bat')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    const comfyGroup = within(menu).getByRole('group', { name: 'Comfy skills' })
    expect(
      within(comfyGroup).getByRole('menuitem', { name: 'batch-generation' }),
    ).toBeVisible()
    expect(
      within(menu).queryByRole('group', { name: 'Your skills' }),
    ).toBeNull()
    expect(
      within(menu).queryByRole('menuitem', { name: 'Batch-Generation' }),
    ).toBeNull()
  })

  it('keeps the flat slash picker without group headers when no Comfy skills are present', async () => {
    vi.mocked(listBuiltinSkills).mockResolvedValue({
      status: 'ok',
      skills: [],
    })
    mountComposer({ comfySkills: [] })
    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    expect(within(menu).getByText('Skills')).toBeVisible()
    expect(within(menu).queryByRole('group')).toBeNull()
    expect(within(menu).queryByRole('separator')).toBeNull()
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
  })

  it('shows Comfy skills failure and retry alongside matching user skills and recovers on retry', async () => {
    vi.mocked(listBuiltinSkills)
      .mockResolvedValueOnce({
        status: 'error',
        error: new SkillPacksApiError('Server error', 500),
      })
      .mockResolvedValueOnce({
        status: 'ok',
        skills: [builtin('batch-generation', COMFY_BATCH_DESC)],
      })
    const { builtinStore } = mountComposer({ comfySkills: [] })
    builtinStore.hasLoaded = false
    builtinStore.catalogConfirmed = false
    builtinStore.catalogRequested = false

    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    expect(
      within(menu).getByRole('menuitem', { name: 'portrait' }),
    ).toBeVisible()
    expect(await within(menu).findByRole('status')).toHaveTextContent(
      /Comfy skills/i,
    )

    await userEvent.click(within(menu).getByRole('button', { name: 'Retry' }))

    expect(
      await within(menu).findByRole('menuitem', { name: 'batch-generation' }),
    ).toBeVisible()
    expect(within(menu).queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows user skills failure and retry alongside matching Comfy skills and recovers on retry', async () => {
    vi.mocked(listSkillPacks)
      .mockRejectedValueOnce(new SkillPacksApiError('Server error', 500))
      .mockResolvedValueOnce([pack('portrait', 'Compose a portrait')])
    const { skills } = mountComposer({ userPacks: [] })
    skills.hasLoaded = false
    skills.catalogConfirmed = false

    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    expect(
      within(menu).getByRole('menuitem', { name: 'batch-generation' }),
    ).toBeVisible()
    expect(await within(menu).findByRole('status')).toHaveTextContent(
      /Could not load skills/i,
    )

    await userEvent.click(within(menu).getByRole('button', { name: 'Retry' }))

    expect(
      await within(menu).findByRole('menuitem', { name: 'portrait' }),
    ).toBeVisible()
    expect(within(menu).queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows Comfy skills loading alongside cached user skills until built-in skills resolve', async () => {
    let resolveBuiltin: (result: {
      status: 'ok'
      skills: BuiltinSkill[]
    }) => void = () => {}
    vi.mocked(listBuiltinSkills).mockReturnValueOnce(
      new Promise((settle) => {
        resolveBuiltin = settle
      }),
    )
    const { builtinStore } = mountComposer({ comfySkills: [] })
    builtinStore.hasLoaded = false
    builtinStore.catalogConfirmed = false
    builtinStore.catalogRequested = false

    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    expect(
      within(menu).getByRole('menuitem', { name: 'portrait' }),
    ).toBeVisible()
    expect(await within(menu).findByRole('status')).toHaveTextContent(
      /Loading Comfy skills/i,
    )

    resolveBuiltin({
      status: 'ok',
      skills: [builtin('batch-generation', COMFY_BATCH_DESC)],
    })

    expect(
      await within(menu).findByRole('menuitem', { name: 'batch-generation' }),
    ).toBeVisible()
    expect(within(menu).queryByRole('status')).toBeNull()
  })

  it('shows user skills loading alongside cached Comfy skills until user skills resolve', async () => {
    let resolvePacks: (packs: SkillPack[]) => void = () => {}
    vi.mocked(listSkillPacks).mockReturnValueOnce(
      new Promise((settle) => {
        resolvePacks = settle
      }),
    )
    const { skills } = mountComposer({ userPacks: [] })
    skills.hasLoaded = false
    skills.catalogConfirmed = false

    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    expect(
      within(menu).getByRole('menuitem', { name: 'batch-generation' }),
    ).toBeVisible()
    expect(await within(menu).findByRole('status')).toHaveTextContent(
      /Loading skills/i,
    )

    resolvePacks([pack('portrait', 'Compose a portrait')])

    expect(
      await within(menu).findByRole('menuitem', { name: 'portrait' }),
    ).toBeVisible()
    expect(within(menu).queryByRole('status')).toBeNull()
  })

  it('shows the loopback refusal once without Retry in the slash picker when both catalogs return 403 agent_loopback_only', async () => {
    const hostReason =
      'The agent only works when ComfyUI is opened on this computer.'
    vi.mocked(listSkillPacks).mockRejectedValue(
      new SkillPacksApiError(hostReason, 403, 'agent_loopback_only'),
    )
    vi.mocked(listBuiltinSkills).mockResolvedValue({
      status: 'error',
      error: new SkillPacksApiError(hostReason, 403, 'agent_loopback_only'),
    })
    const { skills, builtinStore } = mountComposer({
      userPacks: [],
      comfySkills: [],
    })
    skills.hasLoaded = false
    skills.catalogConfirmed = false
    builtinStore.hasLoaded = false
    builtinStore.catalogConfirmed = false
    builtinStore.catalogRequested = false

    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    await vi.waitFor(() =>
      expect(within(menu).getAllByRole('status')).toHaveLength(1),
    )
    expect(within(menu).getByRole('status')).toHaveTextContent(hostReason)
    expect(within(menu).queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows the host loopback refusal without Retry in the slash picker when only user skills return 403 agent_loopback_only', async () => {
    const hostReason =
      'The agent only works when ComfyUI is opened on this computer.'
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError(hostReason, 403, 'agent_loopback_only'),
    )
    const { skills } = mountComposer({ userPacks: [] })
    skills.hasLoaded = false
    skills.catalogConfirmed = false

    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    expect(
      within(menu).getByRole('menuitem', { name: 'batch-generation' }),
    ).toBeVisible()
    expect(await within(menu).findByRole('status')).toHaveTextContent(
      hostReason,
    )
    expect(within(menu).queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows the host loopback refusal without Retry in the slash picker when only Comfy skills return 403 agent_loopback_only', async () => {
    const hostReason =
      'The agent only works when ComfyUI is opened on this computer.'
    vi.mocked(listBuiltinSkills).mockResolvedValueOnce({
      status: 'error',
      error: new SkillPacksApiError(hostReason, 403, 'agent_loopback_only'),
    })
    const { builtinStore } = mountComposer({ comfySkills: [] })
    builtinStore.hasLoaded = false
    builtinStore.catalogConfirmed = false
    builtinStore.catalogRequested = false

    await typeInComposer('/')

    const menu = screen.getByRole('menu', { name: 'Skills' })
    expect(
      within(menu).getByRole('menuitem', { name: 'portrait' }),
    ).toBeVisible()
    expect(await within(menu).findByRole('status')).toHaveTextContent(
      hostReason,
    )
    expect(within(menu).queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})
