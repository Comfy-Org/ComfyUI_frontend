import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import { LGraphEventMode } from '@/lib/litegraph/src/litegraph'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

import SetNodeState from './SetNodeState.vue'

function renderSetNodeState(modes: LGraphEventMode[]) {
  const nodes = modes.map((mode) => ({ mode }))
  const { emitted } = render(SetNodeState, {
    props: { nodes },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages },
        }),
      ],
    },
  })
  return { nodes, emitted, user: userEvent.setup() }
}

describe('SetNodeState', () => {
  it('sets every node to the chosen mode', async () => {
    const { nodes, emitted, user } = renderSetNodeState([
      LGraphEventMode.ALWAYS,
      LGraphEventMode.NEVER,
    ])

    await user.click(screen.getByRole('button', { name: 'Bypass' }))

    expect(nodes.map((node) => node.mode)).toEqual([
      LGraphEventMode.BYPASS,
      LGraphEventMode.BYPASS,
    ])
    expect(emitted('changed')).toHaveLength(1)
  })

  it.for([
    {
      modes: [LGraphEventMode.BYPASS, LGraphEventMode.BYPASS],
      pressed: ['Bypass'],
    },
    { modes: [LGraphEventMode.ALWAYS, LGraphEventMode.BYPASS], pressed: [] },
  ])('presses the mode all nodes share: $pressed', ({ modes, pressed }) => {
    renderSetNodeState(modes)

    expect(
      screen
        .queryAllByRole('button', { pressed: true })
        .map((button) => button.textContent.trim()),
    ).toEqual(pressed)
  })

  it('keeps the mode when the active option is chosen again', async () => {
    const { nodes, user } = renderSetNodeState([LGraphEventMode.NEVER])

    await user.click(screen.getByRole('button', { name: 'Mute' }))

    expect(nodes[0].mode).toBe(LGraphEventMode.NEVER)
    expect(
      screen.getByRole('button', { name: 'Mute', pressed: true }),
    ).toBeInTheDocument()
  })
})
