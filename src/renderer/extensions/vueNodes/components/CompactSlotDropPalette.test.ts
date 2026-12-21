import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

import CompactSlotDropPalette from './CompactSlotDropPalette.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function renderPalette(direction: SlotDirection) {
  return render(CompactSlotDropPalette, {
    props: {
      direction,
      rows: [
        {
          slot: { name: 'linked', type: '*' } as INodeSlot,
          index: 0,
          connected: true,
        },
        {
          slot: { name: 'free', type: '*' } as INodeSlot,
          index: 1,
          connected: false,
        },
      ],
      defaultIndex: 1,
      aimedIndex: undefined,
      rowHeight: 24,
      nodeId: toNodeId(1),
      nodeType: 'Test',
    },
    global: {
      plugins: [i18n],
      stubs: {
        CompactSlotSurface: { template: '<div><slot /></div>' },
        InputSlot: true,
        OutputSlot: true,
      },
    },
  })
}

describe('CompactSlotDropPalette row hints', () => {
  it.for<[SlotDirection, string[]]>([
    ['input', ['replace', 'default']],
    ['output', ['default']],
  ])('a %s palette shows hints %j', ([direction, hints]) => {
    renderPalette(direction)

    expect(
      screen
        .queryAllByText(/^(replace|default)$/)
        .map((el) => el.textContent.trim()),
    ).toEqual(hints)
  })
})
