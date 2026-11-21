import { render } from '@testing-library/vue'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { buildStructuredMenu } from '@/renderer/extensions/graphContextMenu/contextMenuConverter'
import { useSelectionMenuOptions } from '@/renderer/extensions/graphContextMenu/useSelectionMenuOptions'

const mocks = vi.hoisted(() => ({
  convertToSubgraph: vi.fn(),
  unpackSubgraph: vi.fn(),
  addSubgraphToLibrary: vi.fn(),
  frameNodes: vi.fn(),
  canDistribute: { value: true }
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false
})

vi.mock<unknown>(
  import('@/renderer/extensions/graphContextMenu/useSelectionOperations'),
  () => ({
    useSelectionOperations: () => ({
      copySelection: vi.fn(),
      duplicateSelection: vi.fn(),
      deleteSelection: vi.fn(),
      renameSelection: vi.fn()
    })
  })
)

vi.mock<unknown>(
  import('@/renderer/extensions/graphContextMenu/useNodeArrangement'),
  () => ({
    useNodeArrangement: () => ({
      alignOptions: [{ localizedName: 'align-left', icon: 'align-left' }],
      distributeOptions: [{ localizedName: 'distribute', icon: 'distribute' }],
      applyAlign: vi.fn(),
      applyDistribute: vi.fn(),
      canDistribute: mocks.canDistribute
    })
  })
)

vi.mock<unknown>(import('@/composables/graph/useSubgraphOperations'), () => ({
  useSubgraphOperations: () => ({
    convertToSubgraph: mocks.convertToSubgraph,
    unpackSubgraph: mocks.unpackSubgraph,
    addSubgraphToLibrary: mocks.addSubgraphToLibrary
  })
}))

vi.mock<unknown>(import('@/composables/graph/useFrameNodes'), () => ({
  useFrameNodes: () => ({
    frameNodes: mocks.frameNodes
  })
}))

function setupComposable() {
  let composable!: ReturnType<typeof useSelectionMenuOptions>
  const Wrapper = defineComponent({
    setup() {
      composable = useSelectionMenuOptions()
      return () => null
    }
  })
  render(Wrapper, { global: { plugins: [i18n] } })
  return composable
}

describe('useSelectionMenuOptions - multiple nodes options', () => {
  it('keeps Tidy up beside alignment actions outside Extensions', () => {
    const { getAlignmentOptions } = setupComposable()
    const menu = buildStructuredMenu(getAlignmentOptions(), {
      extensions: 'Extensions',
      repair: 'Repair'
    })

    expect(menu.map((option) => option.label)).toEqual([
      'contextMenu.Align Selected To',
      'contextMenu.Distribute Nodes',
      'g.tidyUp'
    ])
  })

  it.for([true, false])(
    'disables Distribute Nodes unless the selection can distribute (%s)',
    (canDistribute) => {
      mocks.canDistribute.value = canDistribute
      onTestFinished(() => {
        mocks.canDistribute.value = true
      })
      const { getAlignmentOptions } = setupComposable()

      const distribute = getAlignmentOptions().find(
        (option) => option.label === 'contextMenu.Distribute Nodes'
      )

      expect(distribute?.disabled).toBe(!canDistribute)
    }
  )

  it('returns Frame Nodes option that invokes frameNodes when called', () => {
    const { getMultipleNodesOptions } = setupComposable()
    const options = getMultipleNodesOptions()

    const frameOption = options.find((opt) => opt.label === 'g.frameNodes')
    expect(frameOption).toBeDefined()
    expect(frameOption?.action).toBeDefined()

    frameOption?.action?.()
    expect(mocks.frameNodes).toHaveBeenCalledOnce()
  })

  it('does not include a Convert to Group Node option', () => {
    const { getMultipleNodesOptions } = setupComposable()
    const options = getMultipleNodesOptions()

    const groupNodeOption = options.find(
      (opt) => opt.label === 'contextMenu.Convert to Group Node'
    )
    expect(groupNodeOption).toBeUndefined()
  })
})

describe('useSelectionMenuOptions - subgraph options', () => {
  it('returns only convert option when no subgraphs are selected', () => {
    const { getSubgraphOptions } = setupComposable()
    const options = getSubgraphOptions({
      hasSubgraphs: false,
      hasMultipleSelection: true
    })

    expect(options).toHaveLength(1)
    expect(options[0]?.label).toBe('contextMenu.Convert to Subgraph')
    expect(options[0]?.action).toBe(mocks.convertToSubgraph)
  })

  it('includes convert and unpack but hides add to library when multiple items with subgraphs are selected', () => {
    const { getSubgraphOptions } = setupComposable()
    const options = getSubgraphOptions({
      hasSubgraphs: true,
      hasMultipleSelection: true
    })
    const labels = options.map((option) => option.label)

    expect(labels).toContain('contextMenu.Convert to Subgraph')
    expect(labels).not.toContain('contextMenu.Add Subgraph to Library')
    expect(labels).toContain('contextMenu.Unpack Subgraph')
  })

  it('shows add to library and unpack when a single subgraph is selected', () => {
    const { getSubgraphOptions } = setupComposable()
    const options = getSubgraphOptions({
      hasSubgraphs: true,
      hasMultipleSelection: false
    })

    const labels = options.map((option) => option.label)
    expect(labels).toEqual([
      'contextMenu.Convert to Subgraph',
      'contextMenu.Add Subgraph to Library',
      'contextMenu.Unpack Subgraph'
    ])

    const addToLibraryOption = options.find(
      (option) => option.label === 'contextMenu.Add Subgraph to Library'
    )
    expect(addToLibraryOption?.action).toBe(mocks.addSubgraphToLibrary)
  })
})
