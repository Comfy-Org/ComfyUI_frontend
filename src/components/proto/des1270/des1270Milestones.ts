import type { Des1270Options } from '@/workbench/extensions/agent/proto/des1270'
import { MVP_OPTIONS } from '@/workbench/extensions/agent/proto/des1270'

/** A tune preset: a milestone and every option it sets. */
export interface Milestone {
  id: string
  label: string
  preset: Des1270Options
}

const PRD_M1: Des1270Options = {
  reveal: 'toolbar',
  toolbarFill: 'white',
  composerOpens: 'aboveToolbar',
  pinsControl: 'toolbar',
  chatHistory: 'screen',
  pinStyle: 'buttonDot',
  composerNodes: 'none',
  examplePrompts: 'list',
  actionPrompts: 'canvas',
  canvasPins: 'on',
  nodeMenuAsk: 'on',
  topbarAgent: 'show',
  composerNodePick: 'show',
  sendTo: 'canvasChat',
  chatLanding: 'hybrid',
  historyTiles: 'tiles',
  cardComposer: 'mini',
  threadSurface: 'pills',
  orchestration: 'off'
}

/** Hidden milestones stay defined but don't show in the tune panel. */
interface MilestoneEntry extends Milestone {
  hidden?: boolean
}

const ALL: readonly MilestoneEntry[] = [
  { id: 'mvp', label: '1 · MVP (today)', preset: MVP_OPTIONS },
  { id: 'threads', label: '2 · Agent threads', preset: PRD_M1 },
  {
    id: 'orchestrated',
    label: '3 · Orchestrated',
    preset: { ...PRD_M1, orchestration: 'actors' }
  },
  {
    id: 'm3',
    label: '3 · M3 (PRD)',
    hidden: true,
    preset: {
      ...PRD_M1,
      composerOpens: 'bottom',
      chatHistory: 'menu',
      pinsControl: 'history',
      topbarAgent: 'hide',
      composerNodePick: 'hide'
    }
  }
]

/** The milestones at the top of the tune panel. Edit a preset here to change what picking it sets. */
export const MILESTONES: readonly Milestone[] = ALL.filter((m) => !m.hidden)

/** The milestone whose preset matches every option, or undefined for a custom mix. */
export function currentMilestone(
  current: Des1270Options
): Milestone | undefined {
  return MILESTONES.find((milestone) =>
    (Object.keys(milestone.preset) as (keyof Des1270Options)[]).every(
      (key) => milestone.preset[key] === current[key]
    )
  )
}
