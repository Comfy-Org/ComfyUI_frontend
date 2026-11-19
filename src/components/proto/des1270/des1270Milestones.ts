import type { Des1270Options } from '@/workbench/extensions/agent/proto/des1270'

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
  examplePrompts: 'chips',
  actionPrompts: 'canvas',
  canvasPins: 'on',
  nodeMenuAsk: 'on',
  topbarAgent: 'show',
  composerNodePick: 'show',
  sendTo: 'canvasChat',
  chatLanding: 'hybrid',
  historyTiles: 'tiles'
}

/** The milestones at the top of the tune panel. Edit a preset here to change what picking it sets. */
export const MILESTONES: readonly Milestone[] = [
  {
    id: 'today',
    label: '0 · Today (main)',
    preset: {
      ...PRD_M1,
      reveal: 'off',
      pinStyle: 'bubble',
      examplePrompts: 'off',
      canvasPins: 'off',
      nodeMenuAsk: 'off',
      chatLanding: 'titleList',
      historyTiles: 'rows'
    }
  },
  {
    id: 'mvp',
    label: '1 · M1 (MVP)',
    preset: {
      ...PRD_M1,
      composerOpens: 'morph',
      examplePrompts: 'list',
      canvasPins: 'off',
      nodeMenuAsk: 'off',
      sendTo: 'panelChat',
      chatLanding: 'titleList',
      historyTiles: 'rows'
    }
  },
  { id: 'm2', label: '2 · M2 (PRD)', preset: PRD_M1 },
  {
    id: 'm3',
    label: '3 · M3 (PRD)',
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
