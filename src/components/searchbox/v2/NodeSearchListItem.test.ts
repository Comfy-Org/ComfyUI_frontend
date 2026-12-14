import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'

import NodeSearchListItem from '@/components/searchbox/v2/NodeSearchListItem.vue'
import { createMockNodeDef } from '@/components/searchbox/v2/__test__/testUtils'
import { testI18n } from '@/utils/__tests__/testI18n'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'

function renderItem(
  props: Partial<ComponentProps<typeof NodeSearchListItem>> = {}
) {
  return render(NodeSearchListItem, {
    props: { nodeDef: createMockNodeDef(), currentQuery: '', ...props },
    global: {
      plugins: [testI18n],
      stubs: {
        NodePricingBadge: {
          template: '<div data-testid="pricing-badge" />',
          props: ['nodeDef']
        }
      }
    }
  })
}

describe('NodeSearchListItem', () => {
  it('renders node names as text rather than HTML', () => {
    const displayName = '<img src=x onerror=alert(1)>Node'
    renderItem({
      nodeDef: createMockNodeDef({ display_name: displayName })
    })

    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.getByText(displayName)).toBeInTheDocument()
  })

  describe('id name badge', () => {
    it('shows id name when ShowIdName setting is enabled', () => {
      useSettingStore().settingValues['Comfy.NodeSearchBoxImpl.ShowIdName'] =
        true
      renderItem({
        nodeDef: createMockNodeDef({
          name: 'KSamplerNode',
          display_name: 'KSampler'
        })
      })
      expect(screen.getByText('KSamplerNode')).toBeInTheDocument()
    })

    it('hides id name by default', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          name: 'KSamplerNode',
          display_name: 'KSampler'
        })
      })
      expect(screen.queryByText('KSamplerNode')).not.toBeInTheDocument()
    })

    it('hides id name for subgraph blueprints even when ShowIdName is enabled', () => {
      useSettingStore().settingValues['Comfy.NodeSearchBoxImpl.ShowIdName'] =
        true
      renderItem({
        nodeDef: createMockNodeDef({
          name: 'SubgraphBlueprint.e21be61fc452df75e1324e3cc97c41fb0c01a08a5dad4dcd3a2ac118d8907025',
          display_name: 'My Blueprint',
          python_module: 'blueprint'
        })
      })
      expect(screen.queryByTestId('node-id-badge')).not.toBeInTheDocument()
    })
  })

  describe('showDescription mode', () => {
    it('renders description text', () => {
      renderItem({
        nodeDef: createMockNodeDef({ description: 'A sampler node' }),
        showDescription: true
      })
      expect(screen.getByText('A sampler node')).toBeInTheDocument()
    })

    it('renders category when ShowCategory setting is enabled', () => {
      useSettingStore().settingValues['Comfy.NodeSearchBoxImpl.ShowCategory'] =
        true
      renderItem({
        nodeDef: createMockNodeDef({ category: 'sampling/advanced' }),
        showDescription: true
      })
      expect(screen.getByText('sampling / advanced')).toBeInTheDocument()
    })

    it('hides category by default', () => {
      renderItem({
        nodeDef: createMockNodeDef({ category: 'sampling' }),
        showDescription: true
      })
      expect(screen.queryByText('sampling')).not.toBeInTheDocument()
    })
  })

  describe('source badge', () => {
    it('renders Comfy text badge for core node when showSourceBadge is true', () => {
      renderItem({
        nodeDef: createMockNodeDef({ python_module: 'nodes' }),
        showDescription: true,
        showSourceBadge: true
      })
      expect(screen.getByText('Comfy')).toBeInTheDocument()
    })

    it('renders custom node badge for custom node when showSourceBadge is true', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          python_module: 'custom_nodes.my_extension',
          display_name: 'CustomNode'
        }),
        showDescription: true,
        showSourceBadge: true
      })
      expect(screen.getByText('my_extension')).toBeInTheDocument()
    })

    it('does not render source badge when showSourceBadge is false', () => {
      renderItem({
        nodeDef: createMockNodeDef({ python_module: 'nodes' }),
        showDescription: true,
        showSourceBadge: false
      })
      expect(screen.queryByText('Comfy')).not.toBeInTheDocument()
    })

    it('renders Essentials badge for curated node when showSourceBadge is true', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          name: 'LoadImage',
          python_module: 'nodes'
        }),
        showDescription: true,
        showSourceBadge: true
      })
      expect(screen.getByText('Essentials')).toBeInTheDocument()
    })

    it('does not render Essentials badge for uncurated node', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          name: 'NotCurated',
          python_module: 'nodes'
        }),
        showDescription: true,
        showSourceBadge: true
      })
      expect(screen.queryByText('Essentials')).not.toBeInTheDocument()
    })

    it('renders essentials badge for essentials node when showSourceBadge is true', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          python_module: 'custom_nodes.my_essentials',
          essentials_category: 'essentials'
        }),
        showDescription: true,
        showSourceBadge: true
      })
      expect(screen.getByText('my_essentials')).toBeInTheDocument()
    })

    it('renders blueprint badge for blueprint node when showSourceBadge is true', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          python_module: 'blueprint.my_blueprint'
        }),
        showDescription: true,
        showSourceBadge: true
      })
      expect(screen.getByText('Blueprint')).toBeInTheDocument()
    })
  })

  describe('API node provider badge', () => {
    it('renders provider badge only when nodeDef.api_node is true', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          api_node: true,
          category: 'api/image/BFL'
        })
      })
      expect(screen.getByText('BFL')).toBeInTheDocument()
    })

    it('does not render provider badge when nodeDef.api_node is false', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          api_node: false,
          category: 'api/image/BFL'
        })
      })
      expect(screen.queryByText('BFL')).not.toBeInTheDocument()
    })
  })

  describe('status flags', () => {
    it('shows deprecated label when deprecated', () => {
      renderItem({ nodeDef: createMockNodeDef({ deprecated: true }) })
      expect(screen.getByText('DEPR')).toBeInTheDocument()
    })

    it('shows experimental label when experimental', () => {
      renderItem({ nodeDef: createMockNodeDef({ experimental: true }) })
      expect(screen.getByText('BETA')).toBeInTheDocument()
    })

    it('shows devOnly label when dev_only is set', () => {
      renderItem({ nodeDef: createMockNodeDef({ dev_only: true }) })
      expect(screen.getByText('DEV')).toBeInTheDocument()
    })

    it('does not show flags in description mode', () => {
      renderItem({
        nodeDef: createMockNodeDef({ deprecated: true, experimental: true }),
        showDescription: true
      })
      expect(screen.queryByText('DEPR')).not.toBeInTheDocument()
      expect(screen.queryByText('BETA')).not.toBeInTheDocument()
    })
  })

  describe('superseded badge', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
    })

    it('shows the sunset date and names the replacement', () => {
      useNodeDefStore().updateNodeDefs([
        {
          name: 'NewNode',
          display_name: 'New Node',
          category: 'test',
          python_module: 'nodes',
          description: '',
          output_node: false
        }
      ])
      renderItem({
        nodeDef: createMockNodeDef({
          superseded_by: 'NewNode',
          sunset_date: '2027-02-10'
        })
      })
      const badge = screen.getByTestId('superseded-badge')
      expect(badge).toHaveTextContent('Sunsets Feb 10, 2027')
      expect(badge).toHaveTextContent('Use New Node instead')
      expect(badge).toHaveAttribute('title', 'Use New Node instead')
    })

    it('uses past tense once the sunset date has passed', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          superseded_by: 'NewNode',
          sunset_date: '2026-11-10'
        })
      })
      expect(screen.getByTestId('superseded-badge')).toHaveTextContent(
        'Sunset Nov 10, 2026'
      )
    })

    it('refreshes the label when the UTC sunset passes while mounted', async () => {
      vi.setSystemTime(new Date('2026-12-01T23:59:00Z'))
      renderItem({
        nodeDef: createMockNodeDef({
          superseded_by: 'NewNode',
          sunset_date: '2026-12-02'
        })
      })
      const badge = screen.getByTestId('superseded-badge')
      expect(badge).toHaveTextContent('Sunsets Dec 2, 2026')

      await vi.advanceTimersByTimeAsync(60_000)

      expect(badge).toHaveTextContent('Sunset Dec 2, 2026')
    })

    it('treats a non-ISO sunset date as unknown', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          superseded_by: 'NewNode',
          sunset_date: 'February 10, 2027'
        })
      })
      expect(screen.getByTestId('superseded-badge')).toHaveTextContent('Legacy')
    })

    it('treats an impossible calendar date as unknown', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          superseded_by: 'NewNode',
          sunset_date: '2027-02-30'
        })
      })
      expect(screen.getByTestId('superseded-badge')).toHaveTextContent('Legacy')
    })

    it('shows a legacy label without a sunset date', () => {
      renderItem({
        nodeDef: createMockNodeDef({ superseded_by: 'MissingNode' })
      })
      const badge = screen.getByTestId('superseded-badge')
      expect(badge).toHaveTextContent('Legacy')
      expect(badge).toHaveAttribute('title', 'Use MissingNode instead')
    })

    it('is hidden for nodes that are not superseded', () => {
      renderItem({ nodeDef: createMockNodeDef() })
      expect(screen.queryByTestId('superseded-badge')).not.toBeInTheDocument()
    })
  })

  describe('node frequency badge', () => {
    it('shows frequency when ShowNodeFrequency is enabled and frequency > 0', () => {
      useSettingStore().settingValues[
        'Comfy.NodeSearchBoxImpl.ShowNodeFrequency'
      ] = true
      vi.spyOn(useNodeFrequencyStore(), 'getNodeFrequency').mockReturnValue(
        1500
      )
      renderItem({ nodeDef: createMockNodeDef() })
      const badge = screen.getByTestId('frequency-badge')
      expect(badge).toBeInTheDocument()
      expect(badge.textContent).toMatch(/1\.5k/i)
    })

    it('hides frequency when frequency is 0 even if setting is enabled', () => {
      useSettingStore().settingValues[
        'Comfy.NodeSearchBoxImpl.ShowNodeFrequency'
      ] = true
      vi.spyOn(useNodeFrequencyStore(), 'getNodeFrequency').mockReturnValue(0)
      renderItem({ nodeDef: createMockNodeDef() })
      expect(screen.queryByTestId('frequency-badge')).not.toBeInTheDocument()
    })

    it('hides frequency when setting is disabled even if frequency > 0', () => {
      useSettingStore().settingValues[
        'Comfy.NodeSearchBoxImpl.ShowNodeFrequency'
      ] = false
      vi.spyOn(useNodeFrequencyStore(), 'getNodeFrequency').mockReturnValue(
        9999
      )
      renderItem({ nodeDef: createMockNodeDef() })
      expect(screen.queryByTestId('frequency-badge')).not.toBeInTheDocument()
    })
  })

  describe('bookmark icon', () => {
    it('shows bookmark icon when node is bookmarked', () => {
      useSettingStore().settingValues['Comfy.NodeLibrary.Bookmarks.V2'] = [
        'TestNode'
      ]
      renderItem({ nodeDef: createMockNodeDef({ name: 'TestNode' }) })
      expect(
        screen.getByRole('img', { name: 'Bookmarked' })
      ).toBeInTheDocument()
    })

    it('does not show bookmark icon when node is not bookmarked', () => {
      renderItem({ nodeDef: createMockNodeDef({ name: 'TestNode' }) })
      expect(
        screen.queryByRole('img', { name: 'Bookmarked' })
      ).not.toBeInTheDocument()
    })

    it('hides bookmark icon when hideBookmarkIcon prop is true', () => {
      useSettingStore().settingValues['Comfy.NodeLibrary.Bookmarks.V2'] = [
        'TestNode'
      ]
      renderItem({
        nodeDef: createMockNodeDef({ name: 'TestNode' }),
        hideBookmarkIcon: true
      })
      expect(
        screen.queryByRole('img', { name: 'Bookmarked' })
      ).not.toBeInTheDocument()
    })
  })

  describe('query highlighting', () => {
    it('wraps matching portion of display_name in a highlight span', () => {
      renderItem({
        nodeDef: createMockNodeDef({ display_name: 'KSampler Advanced' }),
        currentQuery: 'Sampler'
      })
      expect(
        screen.getByText('Sampler', { selector: 'span.highlight' })
      ).toBeInTheDocument()
    })

    it('does not wrap anything when currentQuery is empty', () => {
      renderItem({
        nodeDef: createMockNodeDef({ display_name: 'KSampler' }),
        currentQuery: ''
      })
      expect(
        screen.queryByText('KSampler', { selector: 'span.highlight' })
      ).not.toBeInTheDocument()
    })
  })

  describe('node source display text', () => {
    it('shows custom node source displayText in non-description mode', () => {
      renderItem({
        nodeDef: createMockNodeDef({
          python_module: 'custom_nodes.my_extension'
        })
      })
      expect(screen.getByText('my_extension')).toBeInTheDocument()
    })
  })
})
