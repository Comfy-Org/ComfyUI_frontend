import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { markRaw } from 'vue'
import { createI18n } from 'vue-i18n'

import { LGraph, LGraphGroup, LGraphNode } from '@/lib/litegraph/src/litegraph'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

import TabSettings from './TabSettings.vue'

function renderTabSettings(props: {
  nodes: LGraphNode[]
  groups: LGraphGroup[]
}) {
  render(TabSettings, {
    props,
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
}

describe('TabSettings', () => {
  it('offers node state for selected nodes', () => {
    renderTabSettings({ nodes: [new LGraphNode('A')], groups: [] })

    expect(screen.getByRole('button', { name: 'Bypass' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Pinned' })).toBeInTheDocument()
  })

  it('shows the new state and keeps focus on the control after it changes the node', async () => {
    const user = userEvent.setup()
    const node = markRaw(new LGraphNode('A'))
    new LGraph().add(node)
    renderTabSettings({ nodes: [node], groups: [] })

    await user.click(screen.getByRole('button', { name: 'Bypass' }))
    await user.click(screen.getByRole('switch', { name: 'Pinned' }))

    expect(
      screen.getByRole('button', { name: 'Bypass', pressed: true }),
    ).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Pinned' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Pinned' })).toHaveFocus()
  })

  it('offers color and pin but no node state for groups alone', () => {
    renderTabSettings({ nodes: [], groups: [new LGraphGroup('G')] })

    expect(
      screen.queryByRole('button', { name: 'Bypass' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'No Color' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Pinned' })).toBeInTheDocument()
  })
})
