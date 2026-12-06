import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import StartScreenResults from './StartScreenResults.vue'
import {
  NO_RESULTS,
  groupStartScreenResults
} from './search/startScreenResults'
import type { RecentRow } from './search/useRecentWorkflows'

function template(
  name: string,
  title: string,
  extra: Partial<TemplateInfo> & { categoryType?: string } = {}
): TemplateInfo {
  return {
    name,
    title,
    description: '',
    mediaType: 'image',
    mediaSubtype: 'webp',
    sourceModule: 'default',
    ...extra
  }
}

function recent(name: string, open = false): RecentRow {
  return {
    key: `workflows/${name}.json`,
    name,
    path: `workflows/${name}.json`,
    editedAt: Date.now() - 2 * 60 * 60 * 1000,
    open,
    unsaved: false,
    workflow: {} as RecentRow['workflow']
  }
}

const results = groupStartScreenResults({
  recent: [recent('street-night', true), recent('street-portraits')],
  templates: [
    template('flux_street', 'Street photo with Flux', {
      categoryType: 'image'
    }),
    template('wan_street', 'Street scene video', {
      categoryType: 'video',
      openSource: false
    }),
    template('sdxl_street', 'Street art', { categoryType: 'image' })
  ],
  canAskAgent: true
})

const meta: Meta<typeof StartScreenResults> = {
  title: 'NewTabStart/StartScreenResults',
  component: StartScreenResults,
  tags: ['autodocs'],
  decorators: [
    () => ({
      template: '<div class="relative w-xl"><story /></div>'
    })
  ],
  args: {
    query: 'street',
    results,
    activeTarget: results.targets[0],
    canAskAgent: true,
    onPick: fn(),
    onHighlight: fn()
  }
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Finding: Story = {
  args: { isPending: true, results: NO_RESULTS, activeTarget: null }
}

export const NoMatches: Story = {
  args: {
    query: 'a knitted octopus playing jazz',
    results: groupStartScreenResults({
      recent: [],
      templates: [],
      canAskAgent: true
    }),
    activeTarget: { kind: 'agent' }
  }
}
