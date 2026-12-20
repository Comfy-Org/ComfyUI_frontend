import { render, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'
import { i18n } from '@/i18n'
import {
  listBuiltinSkills,
  listSkillPacks,
  publishSkillPack,
  SkillPacksApiError,
} from '@/platform/skills/api/skillsApi'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { SkillPack } from '@/platform/skills/types'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import AgentSkillsScreen from './AgentSkillsScreen.vue'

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

const LANDSCAPE = pack('landscape', 'Compose a landscape')

function seedCatalog(packs: SkillPack[]) {
  const skills = useSkillPacksStore()
  skills.flagsEnabled = true
  skills.hasLoaded = true
  skills.catalogConfirmed = true
  skills.packs = packs
  vi.mocked(listSkillPacks).mockResolvedValue(packs)
  return skills
}

function mount() {
  const user = userEvent.setup()
  const view = render(AgentSkillsScreen, { global: { plugins: [i18n] } })
  return { ...view, user }
}

type User = ReturnType<typeof userEvent.setup>

async function fillField(user: User, label: string, text: string) {
  await user.click(screen.getByRole('textbox', { name: label }))
  await user.paste(text)
}

async function replaceField(user: User, label: string, text: string) {
  const input = screen.getByRole('textbox', { name: label })
  await user.clear(input)
  if (text) {
    await user.click(input)
    await user.paste(text)
  }
}

async function openEditForm(user: User, name: string) {
  await user.click(screen.getByRole('button', { name }))
  await screen.findByRole('heading', { name: 'Edit skill' })
}

function openLandscapeForm(user: User) {
  return openEditForm(user, 'landscape')
}

function pendingSave() {
  let settle: {
    resolve: (saved: SkillPack) => void
    reject: (e: Error) => void
  }
  vi.mocked(publishSkillPack).mockReturnValueOnce(
    new Promise<SkillPack>((resolve, reject) => {
      settle = { resolve, reject }
    }),
  )
  return {
    resolve: (saved: SkillPack) => settle.resolve(saved),
    reject: (error: Error) => settle.reject(error),
  }
}

describe('AgentSkillsScreen', () => {
  beforeEach(() => {
    seedCatalog([LANDSCAPE])
    vi.mocked(listBuiltinSkills).mockResolvedValue({ status: 'ok', skills: [] })
  })

  it('forwards Create with the agent from the list', async () => {
    const { user, emitted } = mount()

    await user.click(
      screen.getByRole('button', { name: 'Create with the agent' }),
    )

    expect(emitted().createWithAgent).toHaveLength(1)
  })

  it('forwards Edit with the agent from the list row menu', async () => {
    const { user, emitted } = mount()

    await user.click(
      screen.getByRole('button', { name: 'Options for landscape' }),
    )
    await user.click(
      await screen.findByRole('menuitem', { name: 'Edit with the agent' }),
    )

    expect(emitted().editWithAgent).toEqual([[LANDSCAPE]])
  })

  describe('editing a skill', () => {
    it('opens the form filled from the row, with the name locked and focus in When to use', async () => {
      const { user } = mount()
      await waitFor(() => expect(listSkillPacks).toHaveBeenCalledOnce())

      await openEditForm(user, 'landscape')

      const name = screen.getByRole('textbox', { name: 'Name' })
      const whenToUse = screen.getByRole('textbox', { name: 'When to use' })
      expect(name).toHaveValue('landscape')
      expect(name).toBeDisabled()
      expect(name).toHaveAccessibleDescription(
        "The name can't be changed. To rename, delete this skill and add it again.",
      )
      expect(whenToUse).toHaveValue('Compose a landscape')
      expect(screen.getByRole('textbox', { name: 'Instructions' })).toHaveValue(
        'Instructions',
      )
      expect(screen.queryByRole('list')).toBeNull()
      await waitFor(() => expect(whenToUse).toHaveFocus())
      expect(listSkillPacks).toHaveBeenCalledOnce()
    })

    it('tabs through When to use, Instructions, Cancel and Save', async () => {
      const { user } = mount()
      await openLandscapeForm(user)
      await waitFor(() =>
        expect(
          screen.getByRole('textbox', { name: 'When to use' }),
        ).toHaveFocus(),
      )

      await user.tab()
      expect(
        screen.getByRole('textbox', { name: 'Instructions' }),
      ).toHaveFocus()
      await user.tab()
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
      await user.tab()
      expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus()
    })

    it('saves the changes under the same name and focuses its row on return', async () => {
      const updated = { ...LANDSCAPE, description: 'Compose a wide landscape' }
      vi.mocked(publishSkillPack).mockResolvedValue(updated)
      const { user } = mount()
      await openLandscapeForm(user)
      vi.mocked(listSkillPacks).mockResolvedValue([updated])

      await replaceField(user, 'When to use', 'Compose a wide landscape')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByText('Compose a wide landscape')).toBeVisible()
      expect(publishSkillPack).toHaveBeenCalledExactlyOnceWith({
        name: 'landscape',
        description: 'Compose a wide landscape',
        body: 'Instructions',
      })
      expect(screen.queryByRole('textbox')).toBeNull()
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'landscape' })).toHaveFocus(),
      )
    })

    it('shows progress, locks the form and ignores another save while the request is pending', async () => {
      const save = pendingSave()
      const updated = { ...LANDSCAPE, description: 'Compose a wide landscape' }
      const { user } = mount()
      await openLandscapeForm(user)
      await replaceField(user, 'When to use', 'Compose a wide landscape')

      vi.mocked(listSkillPacks).mockResolvedValue([updated])
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute(
        'aria-busy',
        'true',
      )
      expect(screen.getByRole('textbox', { name: 'Name' })).toBeDisabled()
      expect(
        screen.getByRole('textbox', { name: 'When to use' }),
      ).toBeDisabled()
      expect(
        screen.getByRole('textbox', { name: 'Instructions' }),
      ).toBeDisabled()
      expect(
        screen.getByRole('button', { name: 'Back to skills' }),
      ).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(publishSkillPack).toHaveBeenCalledOnce()

      save.resolve(updated)

      expect(
        await screen.findByRole('button', { name: 'landscape' }),
      ).toBeVisible()
    })

    it('adds a line on Enter in Instructions without saving', async () => {
      const { user } = mount()
      await openLandscapeForm(user)

      await user.type(
        screen.getByRole('textbox', { name: 'Instructions' }),
        '{Enter}',
      )

      expect(publishSkillPack).not.toHaveBeenCalled()
      expect(screen.getByRole('textbox', { name: 'Instructions' })).toHaveValue(
        'Instructions\n',
      )
    })

    it.for([
      ['Instructions', 'Control'],
      ['Instructions', 'Meta'],
      ['Instructions', 'Alt'],
      ['When to use', 'Meta'],
    ])(
      'keeps Enter with %s held down in %s from reaching the app-wide shortcuts that run the workflow',
      async ([field, modifier], { onTestFinished }) => {
        const appWideShortcuts = vi.fn()
        window.addEventListener('keydown', appWideShortcuts)
        onTestFinished(() =>
          window.removeEventListener('keydown', appWideShortcuts),
        )
        const { user } = mount()
        await openLandscapeForm(user)
        await user.click(screen.getByRole('textbox', { name: field }))

        await user.keyboard(`{${modifier}>}{Enter}{/${modifier}}`)

        const enterPresses = appWideShortcuts.mock.calls.filter(
          ([event]) => event.key === 'Enter',
        )
        expect(enterPresses).toEqual([])
      },
    )

    it('saves from Enter in When to use without adding a line break', async () => {
      const save = pendingSave()
      const { user } = mount()
      await openLandscapeForm(user)
      const whenToUse = screen.getByRole('textbox', { name: 'When to use' })

      await user.type(whenToUse, '{Enter}')

      expect(publishSkillPack).toHaveBeenCalledWith({
        name: 'landscape',
        description: 'Compose a landscape',
        body: 'Instructions',
      })
      expect(whenToUse).toHaveValue('Compose a landscape')

      save.resolve(LANDSCAPE)
    })

    it('adds no line break when Enter in When to use is refused by validation', async () => {
      const { user } = mount()
      await openLandscapeForm(user)
      await user.clear(screen.getByRole('textbox', { name: 'Instructions' }))
      const whenToUse = screen.getByRole('textbox', { name: 'When to use' })

      await user.type(whenToUse, '{Enter}')

      expect(publishSkillPack).not.toHaveBeenCalled()
      expect(
        screen.getByRole('textbox', { name: 'Instructions' }),
      ).toHaveAccessibleDescription('Instructions are required')
      expect(whenToUse).toHaveValue('Compose a landscape')
    })

    it('turns line breaks in pasted text into spaces in When to use', async () => {
      const { user } = mount()
      await openLandscapeForm(user)

      await replaceField(
        user,
        'When to use',
        '\nCompose a\nlandscape\n\nwith clouds\n',
      )

      await waitFor(() =>
        expect(
          screen.getByRole('textbox', { name: 'When to use' }),
        ).toHaveValue('Compose a landscape with clouds'),
      )
    })

    it.for([
      ['a tab', 'Compose a\tlandscape'],
      ['a line separator', 'Compose a\u2028landscape'],
      ['a next-line character', 'Compose a\u0085landscape'],
    ])(
      'turns %s in pasted text into a space in When to use',
      async ([, pasted]) => {
        const { user } = mount()
        await openLandscapeForm(user)

        await replaceField(user, 'When to use', pasted)

        await waitFor(() =>
          expect(
            screen.getByRole('textbox', { name: 'When to use' }),
          ).toHaveValue('Compose a landscape'),
        )
      },
    )
  })

  describe('refusing a save', () => {
    it.for([
      ['When to use', '', 'do it', 'When to use is required'],
      ['Instructions', 'load me', '', 'Instructions are required'],
      [
        'When to use',
        '😀'.repeat(1025),
        'do it',
        'When to use must be 1024 characters or less',
      ],
    ])(
      'sends nothing and moves focus to %s when it is invalid: "$3"',
      async ([label, description, body, message]) => {
        const { user } = mount()
        await openLandscapeForm(user)
        await replaceField(user, 'When to use', description)
        await replaceField(user, 'Instructions', body)

        await user.click(screen.getByRole('button', { name: 'Save' }))

        const input = screen.getByRole('textbox', { name: label })
        expect(input).toHaveAttribute('aria-invalid', 'true')
        expect(input).toHaveAccessibleDescription(message)
        expect(screen.getByRole('alert')).toHaveTextContent(message)
        await waitFor(() => expect(input).toHaveFocus())
        expect(publishSkillPack).not.toHaveBeenCalled()
        expect(
          screen.getByRole('textbox', { name: 'Instructions' }),
        ).toHaveValue(body)
      },
    )

    it('updates the live body byte count without showing a limit number', async () => {
      const { user } = mount()
      await openLandscapeForm(user)

      const instructions = screen.getByRole('textbox', { name: 'Instructions' })
      expect(instructions).toHaveAccessibleDescription('12 bytes')

      await replaceField(user, 'Instructions', 'Keep the horizon level')

      expect(instructions).toHaveAccessibleDescription('22 bytes')
    })

    it('shows a 400 refusal on one line without the 409 framing, keeps the input and allows another try', async () => {
      vi.mocked(publishSkillPack).mockRejectedValueOnce(
        new SkillPacksApiError('body is 10241 bytes; the limit is 10240', 400),
      )
      const { user } = mount()
      await openLandscapeForm(user)
      await replaceField(user, 'Instructions', 'Updated instructions')

      await user.click(screen.getByRole('button', { name: 'Save' }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('body is 10241 bytes; the limit is 10240')
      expect(alert).not.toHaveTextContent("This change can't be saved")
      expect(screen.getByRole('textbox', { name: 'Instructions' })).toHaveValue(
        'Updated instructions',
      )
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()

      const updated = { ...LANDSCAPE, body: 'Updated instructions' }
      vi.mocked(publishSkillPack).mockResolvedValueOnce(updated)
      vi.mocked(listSkillPacks).mockResolvedValue([updated])
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(
        await screen.findByRole('button', { name: 'landscape' }),
      ).toBeVisible()
    })

    it('puts focus back on Save after a refusal, though the browser dropped it while the form was locked', async () => {
      const save = pendingSave()
      const { user } = mount()
      await openLandscapeForm(user)
      await user.click(screen.getByRole('button', { name: 'Save' }))
      document.body.focus()

      save.reject(new SkillPacksApiError('Instructions are too long', 400))

      await screen.findByRole('alert')
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus(),
      )
    })

    it('shows a neutral refusal title, the verbatim server message, and hint on 409 while keeping the input', async () => {
      vi.mocked(publishSkillPack).mockRejectedValueOnce(
        new SkillPacksApiError('total size 25601 exceeds 25600 by 1', 409),
      )
      const { user } = mount()
      await openLandscapeForm(user)
      await replaceField(user, 'Instructions', 'Keep the horizon level')

      await user.click(screen.getByRole('button', { name: 'Save' }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent("This change can't be saved")
      expect(alert).toHaveTextContent('total size 25601 exceeds 25600 by 1')
      expect(alert).toHaveTextContent(
        'Shorten it, or delete another skill to make room.',
      )
      expect(screen.getByRole('textbox', { name: 'Instructions' })).toHaveValue(
        'Keep the horizon level',
      )
    })

    it('says skills are unavailable and closes the form when the routes answer 404', async () => {
      vi.mocked(publishSkillPack).mockRejectedValueOnce(
        new SkillPacksApiError('missing', 404),
      )
      const { user } = mount()
      await openLandscapeForm(user)

      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(
        await screen.findByText("Skills aren't available right now."),
      ).toBeVisible()
      expect(screen.queryByRole('textbox')).toBeNull()
    })

    it('closes an open form without saving when the workspace changes', async () => {
      const { user } = mount()
      await openLandscapeForm(user)
      await fillField(user, 'When to use', ' and clouds')

      Object.assign(useTeamWorkspaceStore(), { workspaceId: 'workspace-b' })

      await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
      expect(publishSkillPack).not.toHaveBeenCalled()
    })
  })

  describe('leaving the form', () => {
    it.for(['Back to skills', 'Cancel'])(
      'returns at once from the Edit form with nothing changed, via %s, and focuses the row',
      async (leave) => {
        const { user } = mount()
        await openLandscapeForm(user)

        await user.click(screen.getByRole('button', { name: leave }))

        expect(await screen.findByRole('list')).toBeVisible()
        expect(screen.queryByText('Discard unsaved changes?')).toBeNull()
        await waitFor(() =>
          expect(
            screen.getByRole('button', { name: 'landscape' }),
          ).toHaveFocus(),
        )
      },
    )

    it.for(['Back to skills', 'Cancel'])(
      'marks an edited skill with its draft changes and restores them on Edit via %s',
      async (leave) => {
        const { user } = mount()
        await openLandscapeForm(user)
        await fillField(user, 'When to use', ' and more')
        await user.click(screen.getByRole('button', { name: leave }))

        expect(await screen.findByText('Draft changes')).toBeVisible()
        expect(publishSkillPack).not.toHaveBeenCalled()
        await user.click(screen.getByRole('button', { name: 'landscape' }))

        await screen.findByRole('heading', { name: 'Edit skill' })
        expect(
          screen.getByRole('textbox', { name: 'When to use' }),
        ).toHaveValue('Compose a landscape and more')
        expect(screen.getByRole('textbox', { name: 'Name' })).toBeDisabled()
      },
    )

    it('drops the draft changes of a skill that is typed back to its saved text', async () => {
      const { user } = mount()
      await openLandscapeForm(user)
      await fillField(user, 'When to use', ' and more')
      await replaceField(user, 'When to use', 'Compose a landscape')

      await user.click(screen.getByRole('button', { name: 'Back to skills' }))

      await screen.findByRole('list', { name: 'Your skills' })
      expect(screen.queryByText('Draft changes')).toBeNull()
    })

    it('removes the draft changes once the save succeeds', async () => {
      const updated = { ...LANDSCAPE, description: 'Compose a wide landscape' }
      const { user } = mount()
      await openLandscapeForm(user)
      await replaceField(user, 'When to use', 'Compose a wide landscape')
      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      await user.click(await screen.findByRole('button', { name: 'landscape' }))
      vi.mocked(publishSkillPack).mockResolvedValueOnce(updated)
      vi.mocked(listSkillPacks).mockResolvedValue([updated])

      await user.click(screen.getByRole('button', { name: 'Save' }))

      await screen.findByRole('list', { name: 'Your skills' })
      expect(screen.queryByText('Draft changes')).toBeNull()
    })

    it('removes the draft changes when the save happens before the draft was written again', async () => {
      const updated = {
        ...LANDSCAPE,
        body: 'Old draft and saved text',
      }
      const { user } = mount()
      await openLandscapeForm(user)
      await replaceField(user, 'Instructions', 'Old draft')
      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      await user.click(await screen.findByRole('button', { name: 'landscape' }))
      await fillField(user, 'Instructions', ' and saved text')
      vi.mocked(publishSkillPack).mockResolvedValueOnce(updated)
      vi.mocked(listSkillPacks).mockResolvedValue([updated])

      await user.click(screen.getByRole('button', { name: 'Save' }))

      await screen.findByRole('list', { name: 'Your skills' })
      expect(screen.queryByText('Draft changes')).toBeNull()
    })

    it('removes the draft changes of a save that completes after the screen was closed', async () => {
      const save = pendingSave()
      const updated = { ...LANDSCAPE, body: 'Saved in background' }
      const first = mount()
      await openLandscapeForm(first.user)
      await replaceField(first.user, 'Instructions', 'Saved in background')
      await first.user.click(screen.getByRole('button', { name: 'Save' }))
      first.unmount()

      save.resolve(updated)
      await vi.waitFor(() =>
        expect(useSkillPacksStore().packs).toContainEqual(updated),
      )
      vi.mocked(listSkillPacks).mockResolvedValue([updated])
      mount()

      expect(
        await screen.findByRole('list', { name: 'Your skills' }),
      ).toBeVisible()
      expect(screen.queryByText('Draft changes')).toBeNull()
    })

    it('keeps the draft changes when the save fails', async () => {
      const { user } = mount()
      await openLandscapeForm(user)
      await fillField(user, 'When to use', ' and clouds')
      vi.mocked(publishSkillPack).mockRejectedValueOnce(
        new SkillPacksApiError('The server is busy', 503),
      )
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await screen.findByText('The server is busy')

      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(await screen.findByText('Draft changes')).toBeVisible()
    })

    it('keeps an edit draft with the workspace it was typed in', async () => {
      const workspace = useTeamWorkspaceStore()
      const typedWorkspaceId = workspace.workspaceId
      const { user } = mount()
      await openLandscapeForm(user)
      await fillField(user, 'When to use', ' and clouds')

      Object.assign(workspace, { workspaceId: 'workspace-b' })
      seedCatalog([LANDSCAPE])

      await screen.findByRole('list', { name: 'Your skills' })
      expect(screen.queryByText('Draft changes')).toBeNull()
      Object.assign(workspace, { workspaceId: typedWorkspaceId })
      seedCatalog([LANDSCAPE])
      expect(await screen.findByText('Draft changes')).toBeVisible()
    })
  })

  describe('save telemetry', () => {
    const telemetryProvider = useTelemetry()
    assert.exists(telemetryProvider)
    const telemetry = vi.mocked(telemetryProvider)

    beforeEach(() => {
      vi.mocked(useTelemetry).mockReturnValue(telemetryProvider)
      telemetry.trackAgentSkillSaved.mockClear()
    })

    it('reports edit with outcome saved and only mode/outcome keys on success', async () => {
      vi.mocked(publishSkillPack).mockResolvedValueOnce(LANDSCAPE)
      const { user } = mount()
      await openLandscapeForm(user)

      await user.click(screen.getByRole('button', { name: 'Save' }))

      await screen.findByRole('list', { name: 'Your skills' })
      expect(telemetry.trackAgentSkillSaved).toHaveBeenCalledExactlyOnceWith({
        mode: 'edit',
        outcome: 'saved',
      })
      const keys = Object.keys(telemetry.trackAgentSkillSaved.mock.calls[0][0])
      expect(keys).toHaveLength(2)
      expect(keys).toEqual(expect.arrayContaining(['mode', 'outcome']))
    })

    it('reports the failure outcome with only mode/outcome keys when saving fails', async () => {
      vi.mocked(publishSkillPack).mockRejectedValueOnce(
        new SkillPacksApiError('total size 25601 exceeds 25600 by 1', 409),
      )
      const { user } = mount()
      await openLandscapeForm(user)

      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() =>
        expect(telemetry.trackAgentSkillSaved).toHaveBeenCalledExactlyOnceWith({
          mode: 'edit',
          outcome: 'budget_full',
        }),
      )
      const keys = Object.keys(telemetry.trackAgentSkillSaved.mock.calls[0][0])
      expect(keys).toHaveLength(2)
      expect(keys).toEqual(expect.arrayContaining(['mode', 'outcome']))
    })

    it('reports nothing when local validation blocks the save', async () => {
      const { user } = mount()
      await openLandscapeForm(user)
      await user.clear(screen.getByRole('textbox', { name: 'When to use' }))

      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByRole('alert')).toBeVisible()
      expect(telemetry.trackAgentSkillSaved).not.toHaveBeenCalled()
    })

    it('reports nothing when the workspace changes while a save is in flight', async () => {
      const save = pendingSave()
      const { user } = mount()
      await openLandscapeForm(user)
      await user.click(screen.getByRole('button', { name: 'Save' }))

      Object.assign(useTeamWorkspaceStore(), { workspaceId: 'workspace-b' })
      save.resolve(LANDSCAPE)
      await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())

      expect(telemetry.trackAgentSkillSaved).not.toHaveBeenCalled()
    })

    it('saves normally without throwing when telemetry is unavailable', async () => {
      vi.mocked(useTelemetry).mockReturnValue(null)
      vi.mocked(publishSkillPack).mockResolvedValueOnce(LANDSCAPE)
      const { user } = mount()
      await openLandscapeForm(user)

      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(
        await screen.findByRole('button', { name: 'landscape' }),
      ).toBeVisible()
    })
  })
})
