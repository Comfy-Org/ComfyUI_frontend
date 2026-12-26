import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'

import { i18n } from '@/i18n'
import {
  listBuiltinSkills,
  listSkillPacks,
  SkillPacksApiError,
} from '@/platform/skills/api/skillsApi'
import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { BuiltinSkill, SkillPack } from '@/platform/skills/types'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

import AgentSkillList from './AgentSkillList.vue'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/skills/api/skillsApi'), { spy: true })

function pack(name: string, description: string, body = 'Instructions') {
  return {
    id: name,
    name,
    description,
    body,
    body_hash: 'hash',
    created_at: '2026-10-06T00:00:00Z',
    updated_at: '2026-10-06T00:00:00Z',
  } satisfies SkillPack
}

const PORTRAIT = pack('portrait', 'Compose a portrait', 'x'.repeat(10))
const LANDSCAPE = pack('landscape', 'Compose a landscape')
const BUILTIN_AD: BuiltinSkill = {
  name: 'product-ad',
  description: 'Turn a product photo into a short commercial ad',
}
const BUILTIN_BATCH: BuiltinSkill = {
  name: 'batch-generation',
  description: 'Run batch generations across prompt variations',
}

function seedBuiltinSkills(items: BuiltinSkill[]) {
  const builtins = useBuiltinSkillsStore()
  builtins.hasLoaded = true
  builtins.catalogConfirmed = true
  builtins.loadFailed = false
  builtins.skills = items
  vi.mocked(listBuiltinSkills).mockResolvedValue({
    status: 'ok',
    skills: items,
  })
  return builtins
}

function seedCatalog(packs: SkillPack[]) {
  const skills = useSkillPacksStore()
  skills.flagsEnabled = true
  skills.hasLoaded = true
  skills.catalogConfirmed = true
  skills.packs = packs
  vi.mocked(listSkillPacks).mockResolvedValue(packs)
  return skills
}

function forgetCatalog() {
  const skills = seedCatalog([])
  skills.hasLoaded = false
  skills.catalogConfirmed = false
  return skills
}

function pendingListing() {
  let resolve: (packs: SkillPack[]) => void = () => {}
  vi.mocked(listSkillPacks).mockReturnValueOnce(
    new Promise<SkillPack[]>((settle) => {
      resolve = settle
    }),
  )
  return (packs: SkillPack[]) => resolve(packs)
}

function mount(props: ComponentProps<typeof AgentSkillList> = {}) {
  return render(AgentSkillList, { props, global: { plugins: [i18n] } })
}

describe('AgentSkillList', () => {
  beforeEach(() => {
    vi.mocked(listSkillPacks).mockResolvedValue([])
    vi.mocked(listBuiltinSkills).mockResolvedValue({ status: 'ok', skills: [] })
  })

  it('shows each skill under the Your skills heading with its description and no byte size, in the store order', async () => {
    seedCatalog([LANDSCAPE, PORTRAIT])
    vi.mocked(listSkillPacks).mockResolvedValue([LANDSCAPE, PORTRAIT])
    mount()

    const heading = screen.getByRole('heading', { name: 'Your skills' })
    expect(heading).toBeVisible()
    expect(heading).toHaveTextContent(/^Your skills$/)
    const list = screen.getByRole('list', { name: 'Your skills' })
    const rows = within(list).getAllByRole('listitem')

    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent(/^landscape/)
    expect(within(rows[0]).getByText('Compose a landscape')).toBeVisible()
    expect(within(rows[0]).queryByText(/\bbytes\b/i)).toBeNull()
    expect(rows[1]).toHaveTextContent(/^portrait/)
    expect(within(rows[1]).getByText('Compose a portrait')).toBeVisible()
    expect(within(rows[1]).queryByText(/\bbytes\b/i)).toBeNull()
    expect(screen.queryByText('Teach the agent how you work')).toBeNull()
  })

  it('says it is loading, never that there are no skills, until the first listing arrives', async () => {
    const resolve = pendingListing()
    forgetCatalog()
    mount()

    expect(screen.getByRole('status')).toHaveTextContent('Loading skills')
    expect(screen.queryByText('Teach the agent how you work')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Your skills' })).toBeNull()
    expect(screen.queryByRole('listitem')).toBeNull()

    resolve([PORTRAIT])

    expect(await screen.findByText('portrait')).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Your skills' })).toBeVisible()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows the cached skills at once and updates them in place when the refresh arrives', async () => {
    const resolve = pendingListing()
    seedCatalog([LANDSCAPE])
    mount()

    expect(screen.getByText('landscape')).toBeVisible()
    expect(screen.queryByRole('status')).toBeNull()

    resolve([LANDSCAPE, PORTRAIT])

    expect(await screen.findByText('portrait')).toBeVisible()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('keeps the cached skills when the refresh fails', async () => {
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError('unavailable', 503),
    )
    const skills = seedCatalog([LANDSCAPE])
    mount()

    await waitFor(() => expect(skills.loadFailed).toBe(true))

    expect(screen.getByText('landscape')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('invites creating the first skill with the agent when the confirmed list is empty, also while it refreshes', async () => {
    const resolve = pendingListing()
    const skills = seedCatalog([])
    mount()

    expect(screen.getByText('Teach the agent how you work')).toBeVisible()
    expect(
      screen.getByText(
        'Skills are instructions the agent follows when your request fits. Describe what you want and the agent will create the skill for you.',
      ),
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Your skills' })).toBeNull()

    resolve([])
    await waitFor(() => expect(skills.loading).toBe(false))

    expect(screen.getByText('Teach the agent how you work')).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Your skills' })).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('offers a retry instead of an empty state when the first load failed', async () => {
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError('unavailable', 503),
    )
    forgetCatalog()
    mount()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load skills. Try again.',
    )
    expect(screen.queryByText('Teach the agent how you work')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Your skills' })).toBeNull()

    vi.mocked(listSkillPacks).mockResolvedValueOnce([PORTRAIT])
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('portrait')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps the error after a failed retry', async () => {
    vi.mocked(listSkillPacks)
      .mockRejectedValueOnce(new SkillPacksApiError('unavailable', 503))
      .mockRejectedValueOnce(new SkillPacksApiError('unavailable', 503))
    const skills = forgetCatalog()
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(listSkillPacks).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(skills.loadFailed).toBe(true))

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not load skills. Try again.',
    )
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
    expect(screen.queryByText('Teach the agent how you work')).toBeNull()
  })

  it('keeps the cached skills when a refresh 404s', async () => {
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError('missing', 404),
    )
    const skills = seedCatalog([LANDSCAPE])
    mount()

    await waitFor(() => expect(skills.loadFailed).toBe(true))

    expect(screen.getByText('landscape')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps the live region mounted while a first-listing 404 changes loading to unavailable', async () => {
    let rejectListing: (error: unknown) => void = () => {}
    vi.mocked(listSkillPacks).mockReturnValueOnce(
      new Promise<SkillPack[]>((_resolve, reject) => {
        rejectListing = reject
      }),
    )
    forgetCatalog()
    mount()

    const liveRegion = screen.getByRole('status')
    expect(liveRegion).toHaveTextContent('Loading skills')

    rejectListing(new SkillPacksApiError('not found', 404))

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        "Skills aren't available right now.",
      ),
    )
    expect(screen.getByRole('status')).toBe(liveRegion)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Create with the agent' }),
    ).toBeNull()
    expect(screen.getByRole('button', { name: 'Back to chat' })).toBeVisible()
  })

  it('shows why the local agent refused the page without Retry instead of the generic error', async () => {
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError(
        'Open http://127.0.0.1:8188 to use the agent.',
        403,
        'agent_loopback_only',
      ),
    )
    forgetCatalog()
    mount()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Open http://127.0.0.1:8188 to use the agent.',
    )
    expect(screen.queryByText('Could not load skills. Try again.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('uses the generic error without Retry when the local refusal reason is blank', async () => {
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError('   ', 403, 'agent_loopback_only'),
    )
    forgetCatalog()
    mount()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load skills. Try again.',
    )
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('does not ask the server when skills are not enabled', () => {
    useSkillPacksStore().flagsEnabled = false
    mount()

    expect(screen.getByText("Skills aren't available right now.")).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Your skills' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Create with the agent' }),
    ).toBeNull()
    expect(listSkillPacks).not.toHaveBeenCalled()
  })

  it('offers Create with the agent in the header when skills exist', async () => {
    seedCatalog([LANDSCAPE])
    const { emitted } = mount()
    const buttons = screen.getAllByRole('button', {
      name: 'Create with the agent',
    })

    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toContainHTML('icon-[lucide--astroid] size-3')
    expect(buttons[0]).not.toContainHTML('icon-[lucide--sparkles]')
    await userEvent.click(buttons[0])

    expect(emitted().createWithAgent).toHaveLength(1)
  })

  it('shows one neutral Create a skill with the agent button in the empty state and not in the header', async () => {
    seedCatalog([])
    const { emitted } = mount()
    const buttons = screen.getAllByRole('button', {
      name: 'Create a skill with the agent',
    })

    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveClass('bg-secondary')
    expect(buttons[0]).not.toHaveClass('bg-primary')
    expect(buttons[0]).toContainHTML('icon-[lucide--astroid] size-3')
    expect(buttons[0]).not.toContainHTML('icon-[lucide--sparkles]')
    expect(
      screen.queryByRole('button', { name: 'Create with the agent' }),
    ).toBeNull()
    await userEvent.click(buttons[0])

    expect(emitted().createWithAgent).toHaveLength(1)
  })

  it('exposes built-in chips as an accessible roving-tabindex tablist with full descriptions', async () => {
    const longDescription =
      'Analyze a reference image or video and extract reusable generation prompts covering subject, lighting, lens, composition, color palette, camera movement, and stylistic cues for ComfyUI workflows.'
    const builtins: BuiltinSkill[] = [
      BUILTIN_AD,
      BUILTIN_BATCH,
      { name: 'character-design', description: 'Design an original character' },
      { name: 'reverse-prompt', description: longDescription },
      { name: 'sound-design', description: 'Add voice, music and SFX' },
    ]
    seedCatalog([])
    seedBuiltinSkills(builtins)
    const { emitted } = mount()

    const region = screen.getByRole('region', {
      name: 'What the agent comes with',
    })
    expect(
      within(region).getByRole('heading', {
        name: 'What the agent comes with',
      }),
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'What the agent comes with' }),
    ).toBeNull()
    expect(screen.queryByText(/already available/i)).toBeNull()
    expect(
      within(region).getByText(
        (_content, element) =>
          element?.tagName === 'P' &&
          element.textContent ===
            'Skills built into the agent. It picks one up when your request fits, and you can type /name in the composer to use one directly.',
      ),
    ).toBeVisible()

    const tablist = within(region).getByRole('tablist', {
      name: 'What the agent comes with',
    })
    const tabs = within(tablist).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent.trim())).toEqual(
      builtins.map((skill) => `/${skill.name}`),
    )
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual([
      '0',
      '-1',
      '-1',
      '-1',
      '-1',
    ])
    for (const tab of tabs) {
      expect(tab).toHaveAttribute('aria-selected', 'false')
    }

    const panel = within(region).getByRole('tabpanel')
    expect(panel).toHaveAttribute('aria-live', 'polite')
    for (const tab of tabs) {
      expect(tab).toHaveAttribute('aria-controls', panel.id)
    }
    expect(
      within(panel).getByText('Hover or focus a skill to see what it does.'),
    ).toBeVisible()

    await userEvent.hover(tabs[3])
    const hoveredParagraph = within(panel).getByText(
      (_content, element) =>
        element?.tagName === 'P' &&
        element.textContent === `/reverse-prompt${longDescription}`,
    )
    expect(hoveredParagraph).toBeVisible()
    expect(hoveredParagraph).not.toHaveClass('line-clamp-2')
    expect(screen.queryByTitle(longDescription)).toBeNull()
    expect(within(hoveredParagraph).getByText('/reverse-prompt').tagName).toBe(
      'STRONG',
    )
    expect(within(region).queryByRole('tooltip')).toBeNull()
    expect(screen.queryByRole('tooltip', { name: longDescription })).toBeNull()

    tabs[0].focus()
    expect(
      await within(panel).findByText(
        (_content, element) =>
          element?.tagName === 'P' &&
          element.textContent === `/product-ad${BUILTIN_AD.description}`,
      ),
    ).toBeVisible()
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(tabs[0]).toHaveAttribute('tabindex', '0')
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0].id)

    await userEvent.hover(tabs[2])
    expect(
      within(panel).getByText(
        (_content, element) =>
          element?.tagName === 'P' &&
          element.textContent ===
            '/character-designDesign an original character',
      ),
    ).toBeVisible()
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0].id)

    await userEvent.keyboard('{ArrowRight}')
    expect(tabs[1]).toHaveFocus()
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true')
    expect(tabs[0]).toHaveAttribute('aria-selected', 'false')
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual([
      '-1',
      '0',
      '-1',
      '-1',
      '-1',
    ])
    expect(panel).toHaveAttribute('aria-labelledby', tabs[1].id)
    expect(
      within(panel).getByText(
        (_content, element) =>
          element?.tagName === 'P' &&
          element.textContent ===
            `/batch-generation${BUILTIN_BATCH.description}`,
      ),
    ).toBeVisible()

    await userEvent.keyboard('{End}')
    expect(tabs[4]).toHaveFocus()
    expect(tabs[4]).toHaveAttribute('aria-selected', 'true')
    expect(panel).toHaveAttribute('aria-labelledby', tabs[4].id)
    expect(
      within(panel).getByText(
        (_content, element) =>
          element?.tagName === 'P' &&
          element.textContent === '/sound-designAdd voice, music and SFX',
      ),
    ).toBeVisible()

    await userEvent.keyboard('{ArrowDown}')
    expect(tabs[0]).toHaveFocus()
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')

    await userEvent.keyboard('{ArrowLeft}')
    expect(tabs[4]).toHaveFocus()
    expect(tabs[4]).toHaveAttribute('aria-selected', 'true')

    await userEvent.keyboard('{ArrowUp}')
    expect(tabs[3]).toHaveFocus()
    expect(tabs[3]).toHaveAttribute('aria-selected', 'true')
    expect(panel).toHaveAttribute('aria-labelledby', tabs[3].id)

    await userEvent.keyboard('{Home}')
    expect(tabs[0]).toHaveFocus()
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0].id)

    await userEvent.tab()
    for (const tab of tabs) {
      expect(tab).not.toHaveFocus()
    }

    await userEvent.click(tabs[2])
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true')
    expect(panel).toHaveAttribute('aria-labelledby', tabs[2].id)
    expect(emitted().createWithAgent).toBeUndefined()
    expect(emitted().edit).toBeUndefined()
  })

  it.for([
    { state: 'empty', items: [] as BuiltinSkill[], loadFailed: false },
    { state: 'failed', items: [BUILTIN_AD], loadFailed: true },
  ])(
    'hides What the agent comes with when built-in skills are $state',
    ({ items, loadFailed }) => {
      seedCatalog([])
      const builtins = seedBuiltinSkills(items)
      builtins.loadFailed = loadFailed
      mount()

      expect(
        screen.queryByRole('region', { name: 'What the agent comes with' }),
      ).toBeNull()
    },
  )

  it('does not show What the agent comes with in the populated list', () => {
    seedCatalog([LANDSCAPE])
    seedBuiltinSkills([BUILTIN_AD, BUILTIN_BATCH])
    mount()

    expect(screen.getByRole('heading', { name: 'Your skills' })).toBeVisible()
    expect(
      screen.queryByRole('region', { name: 'What the agent comes with' }),
    ).toBeNull()
    expect(screen.queryByRole('tab', { name: '/product-ad' })).toBeNull()
  })

  it('keeps Create with the agent disabled while the first listing is still loading', () => {
    pendingListing()
    forgetCatalog()
    mount()

    expect(
      screen.getByRole('button', { name: 'Create with the agent' }),
    ).toBeDisabled()
  })

  it('keeps Create with the agent disabled when the first load failed', async () => {
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError('unavailable', 503),
    )
    forgetCatalog()
    mount()
    await screen.findByRole('alert')

    expect(
      screen.getByRole('button', { name: 'Create with the agent' }),
    ).toBeDisabled()
  })

  it('does not resurface a stale persisted new-skill draft', () => {
    const skills = seedCatalog([LANDSCAPE])
    localStorage.setItem(
      StorageKeys.agentSkillDrafts(skills.scope),
      JSON.stringify({
        newSkill: {
          name: 'sunset',
          description: 'Compose a sunset',
          body: 'Warm light',
        },
        edits: {},
      }),
    )

    mount()

    expect(screen.queryByRole('button', { name: 'sunset' })).toBeNull()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('opens a skill for editing when its row is clicked', async () => {
    seedCatalog([LANDSCAPE, PORTRAIT])
    const { emitted } = mount()

    await userEvent.click(screen.getByRole('button', { name: 'portrait' }))

    expect(emitted().edit).toEqual([[PORTRAIT]])
  })

  it('describes each row by the skill description', () => {
    seedCatalog([LANDSCAPE])
    mount()

    expect(
      screen.getByRole('button', { name: 'landscape' }),
    ).toHaveAccessibleDescription('Compose a landscape')
  })

  it('puts focus on the requested skill row when asked to', async () => {
    seedCatalog([LANDSCAPE, PORTRAIT])
    mount({ initialFocus: { pack: 'portrait' } })

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'portrait' })).toHaveFocus(),
    )
  })

  it('opens with focus on Back, which leaves the screen', async () => {
    seedCatalog([LANDSCAPE])
    const { emitted } = mount()
    const back = screen.getByRole('button', { name: 'Back to chat' })

    await waitFor(() => expect(back).toHaveFocus())
    await userEvent.click(back)

    expect(emitted().back).toHaveLength(1)
  })
})
