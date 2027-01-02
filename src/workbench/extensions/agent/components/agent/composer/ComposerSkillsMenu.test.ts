import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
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
import Composer from '@/workbench/extensions/agent/components/agent/Composer.vue'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

import { setupInlinePromptEditorDom } from './inlinePromptEditorTestSetup'

setupInlinePromptEditorDom()
vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/skills/api/skillsApi'), { spy: true })

const COMFY_BATCH_DESC =
  'Load this skill when running a batch of images across prompt variations.'
const COMFY_PRODUCT_DESC =
  'Load this skill when producing a commercial product ad.'

function pack(name: string, description: string): SkillPack {
  return {
    id: `skill-${name}`,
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
    pack('landscape', 'Compose a landscape'),
    pack('portrait', 'Compose a portrait'),
  ],
  comfySkills = [
    builtin('batch-generation', COMFY_BATCH_DESC),
    builtin('product-ad', COMFY_PRODUCT_DESC),
  ],
  skillsEnabled = true,
  props = {},
}: {
  userPacks?: SkillPack[]
  comfySkills?: BuiltinSkill[]
  skillsEnabled?: boolean
  props?: ComponentProps<typeof Composer>
} = {}) {
  const skills = useSkillPacksStore()
  skills.flagsEnabled = skillsEnabled
  skills.hasLoaded = true
  skills.catalogConfirmed = true
  skills.packs = userPacks
  vi.spyOn(skills, 'startFlagGate').mockResolvedValue()

  const builtinStore = useBuiltinSkillsStore()
  builtinStore.hasLoaded = true
  builtinStore.catalogConfirmed = true
  builtinStore.skills = comfySkills

  const view = render(Composer, {
    props: { hasWorkflowTarget: true, ...props },
    global: { plugins: [i18n] },
  })
  return {
    ...view,
    skills,
    builtinStore,
    composer: useAgentComposerStore(),
  }
}

describe('Composer toolbar Skills button', () => {
  const telemetryProvider = useTelemetry()
  assert.exists(telemetryProvider)
  const telemetry = vi.mocked(telemetryProvider)

  beforeEach(() => {
    vi.mocked(useTelemetry).mockReturnValue(telemetryProvider)
    vi.mocked(listSkillPacks).mockResolvedValue([
      pack('landscape', 'Compose a landscape'),
      pack('portrait', 'Compose a portrait'),
    ])
    vi.mocked(listBuiltinSkills).mockResolvedValue({
      status: 'ok',
      skills: [
        builtin('batch-generation', COMFY_BATCH_DESC),
        builtin('product-ad', COMFY_PRODUCT_DESC),
      ],
    })
  })

  it('hides both the Skills button and the removed Reference button when skills are disabled', () => {
    mountComposer({ skillsEnabled: false })

    expect(screen.queryByRole('button', { name: 'Skills' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reference' })).toBeNull()
  })

  it('renders the Skills button with a slash shortcut tooltip when skills are enabled', async () => {
    mountComposer()

    const button = screen.getByRole('button', { name: 'Skills' })
    expect(button).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Reference' })).toBeNull()

    await userEvent.hover(button)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Skills /')
    expect(
      within(screen.getByTestId('tooltip-content')).getByText('/', {
        selector: 'kbd',
      }),
    ).toBeVisible()
  })

  it('opens a root Skills menu without Back or inserting a slash and refreshes the catalog', async () => {
    const { composer } = mountComposer()
    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.paste('Draft text')

    const button = screen.getByRole('button', { name: 'Skills' })
    await userEvent.click(button)

    const menu = await screen.findByRole('menu', { name: 'Skills' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(composer.draft).toBe('Draft text')
    expect(within(menu).queryByRole('menuitem', { name: 'Back' })).toBeNull()

    const userGroup = within(menu).getByRole('group', { name: 'Your skills' })
    const comfyGroup = within(menu).getByRole('group', { name: 'Comfy skills' })
    expect(
      within(userGroup).getByRole('menuitem', { name: 'portrait' }),
    ).toBeVisible()
    expect(
      within(comfyGroup).getByRole('menuitem', { name: 'batch-generation' }),
    ).toBeVisible()

    const footer = within(menu).getByTestId('skills-submenu-footer')
    const scrollRegion = within(menu).getByTestId('skills-submenu-list')
    expect(scrollRegion).not.toContainElement(footer)
    expect(
      within(footer).getByRole('menuitem', { name: 'Manage skills' }),
    ).toBeVisible()
    expect(listSkillPacks).toHaveBeenCalledOnce()
  })

  it.for([
    { group: 'user skill', name: 'portrait', kind: 'user' },
    { group: 'Comfy skill', name: 'batch-generation', kind: 'built_in' },
  ])(
    'inserts a picked $group without a slash, returns focus to the editor, and reports skills_button once',
    async ({ name, kind }) => {
      const { composer, emitted } = mountComposer()
      await userEvent.click(screen.getByRole('textbox'))
      await userEvent.paste('Compare ')

      await userEvent.click(screen.getByRole('button', { name: 'Skills' }))
      await userEvent.click(await screen.findByRole('menuitem', { name }))

      expect(screen.queryByRole('menu')).toBeNull()
      expect(screen.getByTestId('skill-reference')).toHaveTextContent(
        `/${name}`,
      )
      expect(composer.prompt).toMatchObject({
        text: 'Compare  ',
        references: [{ kind: 'skill', name, textOffset: 8 }],
      })
      expect(emitted().send).toBeUndefined()
      expect(telemetry.trackAgentSkillSelected).toHaveBeenCalledExactlyOnceWith(
        {
          source: 'skills_button',
          skill_kind: kind,
        },
      )
      expect(
        Object.keys(telemetry.trackAgentSkillSelected.mock.calls[0][0]),
      ).toEqual(['source', 'skill_kind'])

      await userEvent.keyboard('closely')
      expect(composer.prompt.text).toBe('Compare  closely')
    },
  )

  it('inserts a skill from the toolbar button without throwing when telemetry is unavailable', async () => {
    vi.mocked(useTelemetry).mockReturnValue(null)
    mountComposer()

    await userEvent.click(screen.getByRole('button', { name: 'Skills' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'portrait' }),
    )

    expect(await screen.findByTestId('skill-reference')).toHaveTextContent(
      '/portrait',
    )
  })

  it('emits manageSkills from the pinned footer without changing the draft or reporting a skill pick', async () => {
    const { composer, emitted } = mountComposer()
    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.paste('Keep this')

    await userEvent.click(screen.getByRole('button', { name: 'Skills' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Manage skills' }),
    )

    expect(emitted().manageSkills).toHaveLength(1)
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(composer.prompt).toEqual({ text: 'Keep this', references: [] })
    expect(emitted().send).toBeUndefined()
    expect(telemetry.trackAgentSkillSelected).not.toHaveBeenCalled()
  })

  it('opens and picks a skill with the keyboard alone and focuses the prompt editor', async () => {
    const { composer } = mountComposer()
    const button = screen.getByRole('button', { name: 'Skills' })
    button.focus()

    await userEvent.keyboard('{Enter}')
    const portrait = await screen.findByRole('menuitem', { name: 'portrait' })
    portrait.focus()
    await userEvent.keyboard('{Enter}')

    expect(screen.queryByRole('menu')).toBeNull()
    expect(composer.prompt.references).toMatchObject([
      { kind: 'skill', name: 'portrait' },
    ])
    expect(screen.getByRole('textbox')).toHaveFocus()
    expect(telemetry.trackAgentSkillSelected).toHaveBeenCalledExactlyOnceWith({
      source: 'skills_button',
      skill_kind: 'user',
    })
  })

  it('closes on Escape without stopping a running turn and returns focus to the Skills button', async () => {
    const { emitted } = mountComposer({ props: { streaming: true } })
    const button = screen.getByRole('button', { name: 'Skills' })

    await userEvent.click(button)
    expect(await screen.findByRole('menu', { name: 'Skills' })).toBeVisible()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(button).toHaveFocus()
    expect(emitted().stop).toBeUndefined()
  })

  it('removes the button and closes the menu when skills become disabled', async () => {
    const { skills } = mountComposer()

    await userEvent.click(screen.getByRole('button', { name: 'Skills' }))
    expect(await screen.findByRole('menu', { name: 'Skills' })).toBeVisible()

    skills.flagsEnabled = false
    await nextTick()

    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Skills' })).toBeNull()
  })

  it('retries failed user and Comfy skill loads from the toolbar menu', async () => {
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError('server error', 500),
    )
    const { skills, builtinStore } = mountComposer({
      userPacks: [],
      comfySkills: [],
    })
    skills.hasLoaded = false
    skills.catalogConfirmed = false
    skills.loadFailed = true
    builtinStore.hasLoaded = false
    builtinStore.catalogConfirmed = false
    builtinStore.loadFailed = true
    builtinStore.catalogRequested = true

    await userEvent.click(screen.getByRole('button', { name: 'Skills' }))

    const userGroup = await screen.findByRole('group', { name: 'Your skills' })
    const comfyGroup = screen.getByRole('group', { name: 'Comfy skills' })
    vi.mocked(listSkillPacks).mockResolvedValueOnce([
      pack('recovered', 'Recovered skill'),
    ])
    await userEvent.click(
      within(userGroup).getByRole('menuitem', { name: 'Retry' }),
    )
    expect(
      await within(userGroup).findByRole('menuitem', { name: 'recovered' }),
    ).toBeVisible()

    vi.mocked(listBuiltinSkills).mockResolvedValueOnce({
      status: 'ok',
      skills: [builtin('batch-generation', COMFY_BATCH_DESC)],
    })
    await userEvent.click(
      within(comfyGroup).getByRole('menuitem', { name: 'Retry' }),
    )
    expect(
      await within(comfyGroup).findByRole('menuitem', {
        name: 'batch-generation',
      }),
    ).toBeVisible()
  })

  it('keeps typed @ and / pickers working alongside the toolbar Skills button', async () => {
    mountComposer({
      props: { getMentionNodes: () => [{ id: '7', title: 'KSampler' }] },
    })
    const textbox = screen.getByRole('textbox')
    await userEvent.click(textbox)
    await userEvent.paste('@')
    expect(screen.getByRole('menuitem', { name: 'Nodes' })).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Workflows' })).toBeVisible()

    await userEvent.keyboard('{Escape}{Backspace}/')
    const slashMenu = screen.getByRole('menu', { name: 'Skills' })
    expect(
      within(slashMenu).getByRole('menuitem', { name: 'portrait' }),
    ).toBeVisible()
  })
})
