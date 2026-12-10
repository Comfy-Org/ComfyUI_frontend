import { getActivePinia } from 'pinia'
import { fireEvent, render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { h } from 'vue'

import { toNodeId } from '@comfyorg/graph-model/nodeId'
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import type { NodeState } from '@comfyorg/graph-model/nodeState'
import enMessages from '@/locales/en/main.json'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { Settings } from '@comfyorg/settings-core/types'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import NodeHeader from './NodeHeader.vue'
import SharedNodeTooltip from './SharedNodeTooltip.vue'

const makeNodeData = (overrides: Partial<NodeState> = {}): NodeState => ({
  inputs: [],
  outputs: [],
  id: toNodeId('1'),
  graphId: 'test-graph',
  title: 'KSampler',
  type: 'KSampler',
  mode: 0,
  flags: { collapsed: false },
  ...overrides,
  properties: overrides.properties ?? {}
})

const setupMockStores = () => {
  const pinia = getActivePinia()!

  const settingStore = useSettingStore()
  const nodeDefStore = useNodeDefStore()

  vi.spyOn(settingStore, 'get').mockImplementation(
    <K extends keyof Settings>(key: K): Settings[K] => {
      switch (key) {
        case 'Comfy.EnableTooltips':
          return true as Settings[K]
        default:
          return undefined as Settings[K]
      }
    }
  )

  // Mock node definition store
  const baseMockNodeDef: ComfyNodeDef = {
    name: 'KSampler',
    display_name: 'KSampler',
    category: 'sampling',
    python_module: 'test_module',
    description: 'Advanced sampling node for diffusion models',
    input: {
      required: {
        model: ['MODEL', {}],
        positive: ['CONDITIONING', {}],
        negative: ['CONDITIONING', {}]
      },
      optional: {},
      hidden: {}
    },
    output: ['LATENT'],
    output_is_list: [false],
    output_name: ['samples'],
    output_node: false,
    deprecated: false,
    experimental: false
  }

  const mockNodeDef = new ComfyNodeDefImpl(baseMockNodeDef)

  vi.spyOn(nodeDefStore, 'nodeDefsByName', 'get').mockReturnValue({
    KSampler: mockNodeDef
  })

  return { settingStore, nodeDefStore, pinia }
}

const createGlobalConfig = () => {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: enMessages }
  })

  const { pinia } = setupMockStores()

  return {
    global: {
      plugins: [i18n, pinia]
    }
  }
}

const renderHeader = (props?: Partial<ComponentProps<typeof NodeHeader>>) => {
  const { global } = createGlobalConfig()
  const onCollapse = vi.fn()
  const onUpdateTitle = vi.fn()
  const user = userEvent.setup()

  const result = render(NodeHeader, {
    global,
    props: {
      nodeData: makeNodeData(),
      collapsed: false,
      onCollapse,
      'onUpdate:title': onUpdateTitle,
      ...props
    }
  })

  return { ...result, user, onCollapse, onUpdateTitle }
}

describe('NodeHeader.vue', () => {
  it('emits collapse when collapse button is clicked', async () => {
    const { user, onCollapse } = renderHeader()
    await user.click(screen.getByRole('button', { name: 'Collapse' }))
    expect(onCollapse).toHaveBeenCalled()
  })

  it('shows the current node title and updates when prop changes', async () => {
    const { rerender } = renderHeader({
      nodeData: makeNodeData({ title: 'Original' })
    })
    expect(screen.getByTestId('node-title').textContent).toContain('Original')

    await rerender({
      nodeData: makeNodeData({ title: 'Updated' }),
      collapsed: false
    })
    expect(screen.getByTestId('node-title').textContent).toContain('Updated')
  })

  it('allows renaming via double click and emits update:title on confirm', async () => {
    const { user, onUpdateTitle } = renderHeader({
      nodeData: makeNodeData({ title: 'Start' })
    })

    // Enter edit mode
    // oxlint-disable-next-line testing-library/prefer-user-event
    await fireEvent.dblClick(screen.getByTestId('node-header-1'))

    // Edit and confirm
    const input = screen.getByTestId('node-title-input')
    await user.clear(input)
    await user.type(input, 'My Custom Sampler')
    await user.keyboard('{Enter}')

    expect(onUpdateTitle).toHaveBeenCalledWith('My Custom Sampler')
  })

  it.for([
    {
      case: 'a drag',
      path: [{ clientX: 200, clientY: 140 }],
      opensEditor: false
    },
    {
      case: 'a drag back to the press position',
      path: [
        { clientX: 200, clientY: 140 },
        { clientX: 10, clientY: 10 }
      ],
      opensEditor: false
    },
    {
      case: 'a click with slight drift',
      path: [{ clientX: 13, clientY: 12 }],
      opensEditor: true
    }
  ])(
    'opens the title editor on a double click ending $case: $opensEditor',
    async ({ path, opensEditor }) => {
      const { user } = renderHeader()
      const target = screen.getByTestId('node-header-1')
      const start = { clientX: 10, clientY: 10 }
      const end = path[path.length - 1]

      await user.pointer([
        { keys: '[MouseLeft]', target, coords: start },
        { keys: '[MouseLeft>]', target, coords: start },
        ...path.map((coords) => ({ target, coords })),
        { keys: '[/MouseLeft]', target, coords: end }
      ])

      expect(screen.queryByTestId('node-title-input') !== null).toBe(
        opensEditor
      )
    }
  )

  it('cancels rename on escape and keeps previous title', async () => {
    const { user, onUpdateTitle } = renderHeader({
      nodeData: makeNodeData({ title: 'KeepMe' })
    })

    // oxlint-disable-next-line testing-library/prefer-user-event
    await fireEvent.dblClick(screen.getByTestId('node-header-1'))
    const input = screen.getByTestId('node-title-input')
    await user.clear(input)
    await user.type(input, 'Should Not Save')
    await user.keyboard('{Escape}')

    expect(onUpdateTitle).not.toHaveBeenCalled()

    expect(screen.getByTestId('node-title').textContent).toContain('KeepMe')
  })

  it('names the action and exposes the expanded state', async () => {
    const { rerender } = renderHeader({ collapsed: false })
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )

    await rerender({
      nodeData: makeNodeData(),
      collapsed: true
    })
    expect(screen.getByRole('button', { name: 'Expand' })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
  })

  it.for([
    { showMissingWarning: true, shown: true },
    { showMissingWarning: false, shown: false }
  ])(
    'shows the missing resources icon when showMissingWarning is $showMissingWarning',
    ({ showMissingWarning, shown }) => {
      renderHeader({ showMissingWarning })
      expect(
        screen.queryByRole('img', { name: 'Missing resources' }) !== null
      ).toBe(shown)
    }
  )

  describe('Tooltips', () => {
    it('shows the node description for its title', () => {
      renderHeader({
        nodeData: makeNodeData({ type: 'KSampler' })
      })

      expect(screen.getByTestId('node-title')).toHaveAttribute(
        'data-node-tooltip',
        'Advanced sampling node for diffusion models'
      )
    })

    it('describes the new type when the node data changes type', async () => {
      const { rerender } = renderHeader({
        nodeData: makeNodeData({ type: 'UnknownNode' })
      })
      await rerender({ nodeData: makeNodeData({ type: 'KSampler' }) })

      expect(screen.getByTestId('node-title')).toHaveAttribute(
        'data-node-tooltip',
        'Advanced sampling node for diffusion models'
      )
    })

    it('disables tooltip when editing is active', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 200, 20)
      )
      const title = 'A truncated KSampler title'
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      render(
        () =>
          h(TooltipProvider, { delayDuration: 100 }, () => [
            h(NodeHeader, {
              nodeData: makeNodeData({ type: 'KSampler', title })
            }),
            h(SharedNodeTooltip)
          ]),
        createGlobalConfig()
      )

      await user.hover(screen.getByTestId('node-title'))
      await vi.advanceTimersByTimeAsync(100)
      expect(screen.getByRole('tooltip')).toHaveTextContent(title)
      expect(screen.getByRole('tooltip')).toHaveTextContent(
        'Advanced sampling node for diffusion models'
      )

      await user.dblClick(screen.getByTestId('node-title'))

      expect(screen.getByTestId('node-title-input')).toBeInTheDocument()
      await user.unhover(screen.getByTestId('node-title'))
      await user.hover(screen.getByTestId('node-title'))
      await vi.advanceTimersByTimeAsync(1000)

      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    })
  })
})
