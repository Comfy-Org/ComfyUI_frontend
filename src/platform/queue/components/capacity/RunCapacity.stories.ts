import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { computed } from 'vue'

import type { CapacityOffer, CapacityScope, RunCapacity } from './runCapacity'
import RunCapacityMeter from './RunCapacityMeter.vue'
import RunCapacityNote from './RunCapacityNote.vue'
import RunCapacityPlanStrip from './RunCapacityPlanStrip.vue'

type OfferKind = CapacityOffer['kind']

type Args = {
  limit: number
  running: number
  waiting: number
  scope: CapacityScope
  offerKind: OfferKind
  offerPlan: string
  offerLimit: number
  upgraded: boolean
}

function toCapacity(args: Args): RunCapacity {
  const offer: CapacityOffer =
    args.offerKind === 'upgrade'
      ? { kind: 'upgrade', planName: args.offerPlan, limit: args.offerLimit }
      : { kind: args.offerKind }
  return {
    limit: args.limit,
    running: args.running,
    waiting: args.waiting,
    scope: args.scope,
    offer,
  }
}

const meta: Meta<Args> = {
  title: 'Queue/Parallel runs/Capacity pieces',
  parameters: { layout: 'padded' },
  argTypes: {
    limit: { control: { type: 'number', min: 1, max: 50 } },
    running: { control: { type: 'number', min: 0, max: 50 } },
    waiting: { control: { type: 'number', min: 0, max: 20 } },
    scope: {
      control: 'inline-radio',
      options: ['plan', 'workspace', 'partner'],
    },
    offerKind: {
      control: 'inline-radio',
      options: ['upgrade', 'askOwner', 'contactSales', 'none'],
    },
    offerPlan: { control: 'text' },
    offerLimit: { control: { type: 'number', min: 1, max: 50 } },
    upgraded: { control: 'boolean' },
  },
  args: {
    limit: 3,
    running: 3,
    waiting: 2,
    scope: 'plan',
    offerKind: 'upgrade',
    offerPlan: 'Pro',
    offerLimit: 5,
    upgraded: false,
  },
}

export default meta
type Story = StoryObj<Args>

export const Meter: Story = {
  render: (args) => ({
    components: { RunCapacityMeter },
    setup: () => ({ capacity: computed(() => toCapacity(args)) }),
    template:
      '<div class="w-80"><RunCapacityMeter :capacity="capacity" /></div>',
  }),
}

export const Note: Story = {
  render: (args) => ({
    components: { RunCapacityNote },
    setup: () => ({
      capacity: computed(() => toCapacity(args)),
      upgradedTo: computed(() => (args.upgraded ? args.offerLimit : undefined)),
    }),
    template:
      '<div class="w-80"><RunCapacityNote :capacity="capacity" :upgraded-to="upgradedTo" /></div>',
  }),
}

export const PlanStrip: Story = {
  render: (args) => ({
    components: { RunCapacityPlanStrip },
    setup: () => ({ args }),
    template:
      '<div class="w-[26rem]"><RunCapacityPlanStrip :current-limit="args.limit" :plan-name="args.offerPlan" :limit="args.offerLimit" /></div>',
  }),
}

const SHEET: { label: string; capacity: RunCapacity; upgradedTo?: number }[] = [
  {
    label: 'Standard, one at a time',
    capacity: {
      limit: 1,
      running: 1,
      waiting: 3,
      scope: 'plan',
      offer: { kind: 'upgrade', planName: 'Creator', limit: 3 },
    },
  },
  {
    label: 'Creator, runs waiting',
    capacity: {
      limit: 3,
      running: 3,
      waiting: 2,
      scope: 'plan',
      offer: { kind: 'upgrade', planName: 'Pro', limit: 5 },
    },
  },
  {
    label: 'Team member',
    capacity: {
      limit: 25,
      running: 25,
      waiting: 3,
      scope: 'workspace',
      offer: { kind: 'askOwner' },
    },
  },
  {
    label: 'Team owner',
    capacity: {
      limit: 25,
      running: 25,
      waiting: 4,
      scope: 'workspace',
      offer: { kind: 'contactSales' },
    },
  },
  {
    label: 'Desktop, partner nodes',
    capacity: {
      limit: 5,
      running: 5,
      waiting: 2,
      scope: 'partner',
      offer: { kind: 'none' },
    },
  },
  {
    label: 'After upgrading to Pro',
    capacity: {
      limit: 5,
      running: 5,
      waiting: 0,
      scope: 'plan',
      offer: { kind: 'upgrade', planName: 'Team', limit: 25 },
    },
    upgradedTo: 5,
  },
]

export const AllNotes: StoryObj = {
  name: 'All notes',
  render: () => ({
    components: { RunCapacityMeter, RunCapacityNote },
    setup: () => ({ sheet: SHEET }),
    template: `
      <div class="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-6">
        <div v-for="item in sheet" :key="item.label" class="flex flex-col gap-2">
          <div class="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">{{ item.label }}</div>
          <div class="flex flex-col gap-2 rounded-xl border border-foreground/10 bg-background p-2">
            <div class="flex h-7 items-center px-1.5"><RunCapacityMeter :capacity="item.capacity" /></div>
            <RunCapacityNote :capacity="item.capacity" :upgraded-to="item.upgradedTo" />
          </div>
        </div>
      </div>
    `,
  }),
}
