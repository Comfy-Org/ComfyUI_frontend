import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'

import { i18n } from '@/i18n'
import {
  listBuiltinSkills,
  listSkillPacks,
} from '@/platform/skills/api/skillsApi'
import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { SkillPack } from '@/platform/skills/types'
import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import AgentPanel from './AgentPanel.vue'
import { setupInlinePromptEditorDom } from './composer/inlinePromptEditorTestSetup'

setupInlinePromptEditorDom()

vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/skills/api/skillsApi'), { spy: true })

function mount(props: Partial<ComponentProps<typeof AgentPanel>> = {}) {
  return render(AgentPanel, {
    props: {
      entries: [],
      historyGroups: { recent: [], workflows: [] },
      ...props,
    },
    global: { plugins: [i18n], stubs: { WorkflowSelectorChip: true } },
  })
}

function pack(name: string, description: string): SkillPack {
  return {
    id: name,
    name,
    description,
    body: 'Instructions',
    body_hash: 'hash',
    created_at: '2026-10-06T00:00:00Z',
    updated_at: '2026-10-06T00:00:00Z',
  }
}

const PORTRAIT = pack('portrait', 'Compose a portrait')

function seedSkills(packs: SkillPack[]) {
  vi.mocked(listSkillPacks).mockResolvedValue(packs)
  vi.mocked(listBuiltinSkills).mockResolvedValue({ status: 'ok', skills: [] })
  const skills = useSkillPacksStore()
  skills.flagsEnabled = true
  skills.hasLoaded = true
  skills.catalogConfirmed = true
  skills.packs = packs
  vi.spyOn(skills, 'startFlagGate').mockResolvedValue()
}

function backToChat() {
  return userEvent.click(screen.getByRole('button', { name: 'Back to chat' }))
}

describe('AgentPanel skills screen', () => {
  beforeEach(() => {
    seedSkills([])
    useAgentPanelStore().view = { screen: 'skills' }
  })

  it('replaces the chat while keeping the panel header', () => {
    mount()

    expect(screen.getByRole('heading', { name: 'Skills' })).toBeVisible()
    expect(screen.queryByTestId('agent-panel-chat-controls')).toBeNull()
    expect(screen.queryByTestId('agent-panel-footer')).toBeNull()
    expect(screen.getByRole('button', { name: 'New chat' })).toBeVisible()
  })

  it('lists only user skills in Manage skills even when built-in skills are loaded', async () => {
    seedSkills([PORTRAIT])
    const builtinSkills = useBuiltinSkillsStore()
    builtinSkills.skills = [
      { name: 'batch-generation', description: 'Built-in batch generation' },
    ]
    builtinSkills.hasLoaded = true
    builtinSkills.catalogConfirmed = true
    mount()

    expect(await screen.findByText('portrait')).toBeVisible()
    expect(screen.queryByText('batch-generation')).toBeNull()
    expect(
      screen.queryByRole('region', { name: 'What the agent comes with' }),
    ).toBeNull()
  })

  it('returns to the chat with the draft intact and the prompt focused', async () => {
    useAgentComposerStore().setText('unfinished draft')
    mount()

    await backToChat()

    expect(useAgentPanelStore().view).toEqual({ screen: 'chat' })
    const prompt = await screen.findByRole('textbox')
    expect(prompt).toHaveTextContent('unfinished draft')
    expect(prompt).toHaveFocus()
  })

  it('shows the conversation as it stands on return, including turns that arrived meanwhile', async () => {
    const first = {
      id: toTurnId('turn-1'),
      role: 'user' as const,
      text: 'first request',
    }
    const second = {
      id: toTurnId('turn-2'),
      role: 'user' as const,
      text: 'second request',
    }
    const { rerender } = mount({ entries: [first] })

    await rerender({ entries: [first, second] })
    await backToChat()

    expect(await screen.findByText('second request')).toBeVisible()
  })

  it('starts a new chat from the panel header and shows it', async () => {
    const { emitted } = mount()

    await userEvent.click(screen.getByRole('button', { name: 'New chat' }))

    expect(emitted().newChat).toEqual([['new_chat_button']])
    expect(useAgentPanelStore().view).toEqual({ screen: 'chat' })
    expect(screen.getByTestId('agent-panel-footer')).toBeVisible()
  })

  it.for([
    {
      state: 'empty',
      packs: [] as SkillPack[],
      buttonName: 'Create a skill with the agent',
    },
    {
      state: 'populated',
      packs: [PORTRAIT],
      buttonName: 'Create with the agent',
    },
  ])(
    'starts a new chat with a prefilled, focused, unsent composer when Create with the agent is clicked in the $state state',
    async ({ packs, buttonName }) => {
      seedSkills(packs)
      const composer = useAgentComposerStore()
      composer.setText('existing unsent draft')
      const onNewChat = vi.fn(() => composer.clearDraft())
      const { emitted } = mount({ onNewChat })

      await userEvent.click(screen.getByRole('button', { name: buttonName }))

      expect(onNewChat).toHaveBeenCalledExactlyOnceWith(
        'skills_create_with_agent',
      )
      expect(useAgentPanelStore().view).toEqual({ screen: 'chat' })
      expect(emitted().send).toBeUndefined()
      expect(composer.prompt.text).toBe('Create a skill that ')
      expect(composer.promptOrigin).toBe('suggestion')
      const textbox = await screen.findByRole('textbox')
      await waitFor(() => expect(textbox).toHaveFocus())

      await userEvent.keyboard('always upscale')

      expect(composer.prompt.text).toBe('Create a skill that always upscale')
    },
  )

  it('allows clearing the Create with the agent prefill with nothing left behind', async () => {
    const composer = useAgentComposerStore()
    mount({ onNewChat: () => composer.clearDraft() })

    await userEvent.click(
      screen.getByRole('button', { name: 'Create a skill with the agent' }),
    )
    const textbox = await screen.findByRole('textbox')
    await waitFor(() => expect(textbox).toHaveFocus())

    await userEvent.keyboard('{Control>}a{/Control}{Backspace}')

    expect(composer.prompt).toEqual({ text: '', references: [] })
    expect(composer.promptOrigin).toBe('typed')
    expect(composer.starterPrompt).toBeNull()
  })

  it('starts a new chat with a prefilled skill reference token, focused and unsent, when Edit with the agent is clicked', async () => {
    seedSkills([PORTRAIT])
    const composer = useAgentComposerStore()
    composer.setText('existing unsent draft')
    const onNewChat = vi.fn(() => composer.clearDraft())
    const { emitted } = mount({ onNewChat })

    await userEvent.click(
      screen.getByRole('button', { name: 'Options for portrait' }),
    )
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Edit with the agent' }),
    )

    expect(onNewChat).toHaveBeenCalledExactlyOnceWith('skills_edit_with_agent')
    expect(useAgentPanelStore().view).toEqual({ screen: 'chat' })
    expect(emitted().send).toBeUndefined()
    expect(composer.prompt).toEqual({
      text: 'Update the skill  so it ',
      references: [
        {
          kind: 'skill',
          name: 'portrait',
          description: 'Compose a portrait',
          scope: useSkillPacksStore().scope,
          textOffset: 17,
        },
      ],
    })
    expect(composer.promptOrigin).toBe('suggestion')

    const textbox = await screen.findByRole('textbox')
    await waitFor(() => expect(textbox).toHaveFocus())
    expect(within(textbox).getByTestId('skill-reference')).toHaveTextContent(
      '/portrait',
    )

    await userEvent.keyboard('uses natural light')

    expect(composer.prompt.text).toBe(
      'Update the skill  so it uses natural light',
    )
    expect(composer.prompt.references).toHaveLength(1)

    await userEvent.keyboard('{Control>}a{/Control}{Backspace}')

    expect(composer.prompt).toEqual({ text: '', references: [] })
    expect(composer.promptOrigin).toBe('typed')
    expect(composer.starterPrompt).toBeNull()
  })

  it('keeps typed skill changes as a draft when New chat leaves the edit form', async () => {
    seedSkills([PORTRAIT])
    mount()
    await userEvent.click(screen.getByRole('button', { name: 'portrait' }))
    const whenToUse = await screen.findByRole('textbox', {
      name: 'When to use',
    })
    await userEvent.click(whenToUse)
    await userEvent.keyboard(' with flash')
    await userEvent.click(screen.getByRole('button', { name: 'New chat' }))
    expect(screen.queryByText('Discard unsaved changes?')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Skills' }),
    )
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Manage skills' }),
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'portrait' }),
    )

    expect(
      await screen.findByRole('textbox', { name: 'When to use' }),
    ).toHaveValue('Compose a portrait with flash')
  })

  it('reports the standing paywall only while the chat is visible', async () => {
    const { emitted } = mount({ creditsExhausted: true })

    expect(emitted().standingPaywallShown).toBeUndefined()
    expect(screen.queryByTestId('agent-credits-exhausted-paywall')).toBeNull()

    await backToChat()

    expect(emitted().standingPaywallShown).toHaveLength(1)
    expect(
      await screen.findByTestId('agent-credits-exhausted-paywall'),
    ).toBeVisible()
  })

  it('hides the Local free-use notice until the chat is back', async () => {
    mount({ freeUsePlacement: 'near-composer' })

    expect(screen.queryByRole('note', { name: 'Free use notice' })).toBeNull()

    await backToChat()

    expect(
      await screen.findByRole('note', { name: 'Free use notice' }),
    ).toBeVisible()
  })

  it.for([
    { blocked: true, inert: true },
    { blocked: false, inert: false },
  ])(
    'follows the host fence: blocked=$blocked makes the screen inert=$inert',
    ({ blocked, inert }) => {
      mount({ blocked })

      const element = screen.getByTestId('agent-skills-screen')

      expect(element.hasAttribute('inert')).toBe(inert)
    },
  )
})

describe('AgentPanel reaching the skills screen', () => {
  beforeEach(() => {
    seedSkills([PORTRAIT])
    useAgentPanelStore().view = { screen: 'chat' }
  })

  async function openSkillsSubmenu() {
    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Skills' }),
    )
  }

  it('opens from the add menu with the keyboard alone and puts focus on Back', async () => {
    mount()
    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))
    screen.getByRole('menuitem', { name: 'Skills' }).focus()
    await userEvent.keyboard('{ArrowRight}')
    const manage = await screen.findByRole('menuitem', {
      name: 'Manage skills',
    })
    manage.focus()
    await userEvent.keyboard('{Enter}')

    expect(await screen.findByRole('heading', { name: 'Skills' })).toBeVisible()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Back to chat' }),
      ).toHaveFocus(),
    )
  })

  it('keeps the draft and its skill reference untouched while the screen is open', async () => {
    const composer = useAgentComposerStore()
    mount()
    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.keyboard('Compare ')
    await openSkillsSubmenu()
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'portrait' }),
    )
    const before = structuredClone(composer.prompt)

    await openSkillsSubmenu()
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Manage skills' }),
    )

    expect(await screen.findByRole('heading', { name: 'Skills' })).toBeVisible()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(composer.prompt).toEqual(before)

    await backToChat()

    expect(await screen.findByTestId('skill-reference')).toHaveTextContent(
      '/portrait',
    )
    expect(composer.prompt).toEqual(before)
  })

  it('keeps the add menu out of reach while the host fence is up', () => {
    mount({ blocked: true })

    const footer = screen.getByTestId('agent-panel-footer')

    expect(footer).toHaveAttribute('inert')
    expect(
      within(footer).getByRole('button', { name: 'Add to prompt' }),
    ).toBeInTheDocument()
  })
})
