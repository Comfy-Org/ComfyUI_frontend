import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'

import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { i18n } from '@/i18n'
import { api } from '@/scripts/api'
import { registerTestWidget } from '@/renderer/extensions/vueNodes/widgets/components/widgetTestUtils'
import { useWidgetHistoryStore } from '@/stores/widgetHistoryStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import WidgetPromptComposition from './WidgetPromptComposition.vue'

vi.mock(import('@/scripts/api'))

vi.mock(import('@/composables/widgetHistoryScope'), () => ({
  widgetHistoryScope: (widgetId) => ({ rootGraphId: 'root', widgetId }),
}))

function renderWidget(initial = '{"text":"cup","variables":[]}') {
  const value = ref(initial)
  const widgetId = registerTestWidget({ name: 'document', value: initial })
  render(
    defineComponent({
      components: { WidgetPromptComposition },
      setup: () => ({ value, widgetId }),
      template:
        '<WidgetPromptComposition v-model="value" :widget-id="widgetId" />',
    }),
    { global: { plugins: [i18n] } },
  )
  return { value, widgetId }
}

describe('prompt composition references', () => {
  it('groups reference chips by type in prompt order', () => {
    renderWidget(
      JSON.stringify({
        text: '<Video 3> <d>hi</d> <Picture 2> [[b]] <Video 2> [[a]] <Picture 1>',
        referenceFormat: 'minimax-h3',
        variables: [
          { id: 'a', label: 'Alpha', value: '' },
          { id: 'b', label: 'Beta', value: '' },
        ],
      }),
    )
    expect(screen.getByLabelText('References in this prompt').textContent).toBe(
      'BetaAlpha<Picture 2><Picture 1><Video 3><Video 2><d></d>',
    )
  })
})

describe('prompt composition variables', () => {
  it('edits only the selected variable and keeps unused variables reachable', async () => {
    const { value } = renderWidget(
      JSON.stringify({
        text: '[[who]]',
        variables: [
          { id: 'who', label: 'Who', value: 'knight' },
          { id: 'where', label: 'Where', value: 'forest' },
        ],
      }),
    )
    const user = userEvent.setup()
    expect(screen.queryAllByRole('textbox', { name: 'Label' })).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Who' }))
    await user.clear(screen.getByRole('textbox', { name: 'Who value' }))
    await user.type(screen.getByRole('textbox', { name: 'Who value' }), 'witch')
    await user.click(screen.getByRole('button', { name: 'Where' }))
    expect(screen.queryByRole('textbox', { name: 'Who value' })).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Where value' })).toHaveValue(
      'forest',
    )
    await user.click(screen.getByRole('button', { name: 'Who' }))
    expect(screen.getByRole('textbox', { name: 'Who value' })).toHaveValue(
      'witch',
    )
    await user.click(screen.getByRole('button', { name: 'Who' }))
    expect(screen.queryAllByRole('textbox', { name: 'Label' })).toHaveLength(0)
    expect(JSON.parse(value.value).variables).toEqual([
      { id: 'who', label: 'Who', value: 'witch' },
      { id: 'where', label: 'Where', value: 'forest' },
    ])
  })

  it('numbers each added variable in its label and reference', async () => {
    renderWidget('{"text":"","variables":[]}')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Add variable' }))
    await user.click(screen.getByRole('button', { name: 'Add variable' }))
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      '[[variable_1]][[variable_2]]',
    )
    expect(
      screen.getByRole('textbox', { name: 'Variable 2 value' }),
    ).toBeVisible()
  })
})

describe('prompt composition saved library', () => {
  it('saves a variable under its label and offers the saved value back', async () => {
    vi.mocked(api.getUserData).mockImplementation(async () =>
      Response.json({ entries: [{ name: 'red_hat', value: 'beret' }] }),
    )
    const { value } = renderWidget(
      JSON.stringify({
        text: '[[hat]]',
        variables: [{ id: 'hat', label: 'red hat', value: 'cap' }],
      }),
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'red hat' }))
    await user.click(screen.getByRole('button', { name: 'red hat actions' }))
    await user.click(screen.getByRole('menuitem', { name: 'Save to library' }))
    await waitFor(() =>
      expect(api.storeUserData).toHaveBeenCalledWith(
        'prompt-composition/library.json',
        { entries: [{ name: 'red_hat', value: 'cap' }] },
        expect.objectContaining({ overwrite: true }),
      ),
    )
    expect(JSON.parse(value.value).variables[0].library).toBe('red_hat')
    await user.click(screen.getByRole('button', { name: 'red hat actions' }))
    expect(
      screen.queryByRole('menuitem', { name: 'Use saved value' }),
    ).toBeNull()
  })

  it('adopts a newer saved value only when asked', async () => {
    vi.mocked(api.getUserData).mockImplementation(async () =>
      Response.json({ entries: [{ name: 'hat', value: 'beret' }] }),
    )
    const { value } = renderWidget(
      JSON.stringify({
        text: '[[hat]]',
        variables: [{ id: 'hat', label: 'hat', value: 'cap', library: 'hat' }],
      }),
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'hat' }))
    await user.click(screen.getByRole('button', { name: 'hat actions' }))
    const item = await screen.findByRole('menuitem', {
      name: 'Use saved value',
    })
    expect(JSON.parse(value.value).variables[0].value).toBe('cap')
    await user.click(item)
    expect(JSON.parse(value.value).variables[0].value).toBe('beret')
  })
})

describe('prompt composition widget recovery', () => {
  it.for([
    { browser: 'Chromium and Firefox', event: { isComposing: true } },
    { browser: 'Safari', event: { keyCode: 229 } },
  ])(
    'keeps Expand open when Escape cancels composition in $browser',
    async ({ event }) => {
      renderWidget()
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Expand' }))
      const editor = within(screen.getByRole('dialog')).getByRole('textbox', {
        name: 'Prompt',
      })
      const escape = createEvent.keyDown(editor, { key: 'Escape', ...event })
      editor.dispatchEvent(escape)
      await nextTick()
      expect(escape.defaultPrevented).toBe(true)
      expect(screen.getByRole('dialog')).toBeVisible()
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    },
  )

  it('preserves an unaffected selection when the document changes elsewhere', async () => {
    const { value } = renderWidget(
      '{"text":"a portrait at dusk","variables":[]}',
    )
    const editor = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Prompt',
    })
    editor.setSelectionRange(2, 10, 'backward')
    await fireEvent.select(editor)
    value.value = '{"text":"a portrait at dawn","variables":[]}'
    await waitFor(() => expect(editor).toHaveValue('a portrait at dawn'))
    expect([
      editor.selectionStart,
      editor.selectionEnd,
      editor.selectionDirection,
    ]).toEqual([2, 10, 'backward'])
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Add variable' }))
    expect(
      screen.getByRole('textbox', { name: 'Variable 1 value' }),
    ).toHaveValue('portrait')
  })

  it('keeps repair and redo available when modal undo restores invalid JSON', async () => {
    renderWidget('broken')
    const user = userEvent.setup()
    await user.clear(
      screen.getByRole('textbox', { name: 'Prompt document JSON' }),
    )
    await user.paste('{"text":"cup","variables":[]}')
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(dialog.getByRole('textbox', { name: 'Prompt' }))
    await user.keyboard('{Control>}z{/Control}')
    expect(
      dialog.getByRole('textbox', { name: 'Prompt document JSON' }),
    ).toBeVisible()
    await user.click(
      dialog.getByRole('textbox', { name: 'Prompt document JSON' }),
    )
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
    expect(dialog.getByRole('textbox', { name: 'Prompt' })).toHaveValue('cup')
  })

  it.for(['read_only', 'disabled'] as const)(
    'preserves history while %s blocks node undo and redo',
    async (option) => {
      const { value, widgetId } = renderWidget()
      const user = userEvent.setup()
      const prompt = screen.getByRole('textbox', {
        name: 'Prompt',
      })
      await user.click(prompt)
      await user.keyboard('{Control>}a{/Control}')
      await user.paste('vase')
      const history = useWidgetHistoryStore()
      const node = {
        rootGraphId: 'root',
        graphId: '00000000-0000-4000-8000-0000000000aa',
        nodeId: toNodeId(1),
      }
      useWidgetValueStore().updateOptions(widgetId, { [option]: true })
      await nextTick()
      expect(history.latestTraveler(node, 'undo')).toBeUndefined()
      expect(value.value).toBe('{"text":"vase","variables":[]}')
      useWidgetValueStore().updateOptions(widgetId, { [option]: false })
      await nextTick()
      await history.latestTraveler(node, 'undo')?.travel()
      expect(prompt).toHaveValue('cup')
      useWidgetValueStore().updateOptions(widgetId, { [option]: true })
      await nextTick()
      expect(history.latestTraveler(node, 'redo')).toBeUndefined()
      useWidgetValueStore().updateOptions(widgetId, { [option]: false })
      await nextTick()
      await history.latestTraveler(node, 'redo')?.travel()
      expect(prompt).toHaveValue('vase')
    },
  )
})
