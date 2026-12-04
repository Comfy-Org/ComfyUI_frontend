import { describe, expect, it } from 'vitest'

import type { Des1270Options } from '@/workbench/extensions/agent/proto/des1270'
import { options } from '@/workbench/extensions/agent/proto/des1270'

import { MILESTONES, currentMilestone } from './des1270Milestones'

const OLD_M1: Des1270Options = {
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

const preset = (id: string) =>
  MILESTONES.find((milestone) => milestone.id === id)?.preset

function changedKeys(a: Des1270Options, b: Des1270Options): string[] {
  return (Object.keys(a) as (keyof Des1270Options)[]).filter(
    (key) => a[key] !== b[key]
  )
}

describe('tune milestones', () => {
  it('lists the MVP, Agent threads, then Orchestrated, with M3 hidden', () => {
    expect(MILESTONES.map((milestone) => milestone.label)).toEqual([
      '1 · MVP (today)',
      '2 · Agent threads',
      '3 · Orchestrated'
    ])
  })

  it('makes Orchestrated Agent threads with a lead and subagents', () => {
    expect(changedKeys(preset('orchestrated')!, OLD_M1)).toEqual([
      'orchestration'
    ])
  })

  it('opens on the MVP when nothing is saved yet', () => {
    expect(currentMilestone(options.value)?.id).toBe('mvp')
  })

  it('finds the milestone whose preset matches every option', () => {
    for (const milestone of MILESTONES)
      expect(currentMilestone({ ...milestone.preset })?.id).toBe(milestone.id)
  })

  it('is custom once any option differs from every preset', () => {
    expect(
      currentMilestone({ ...preset('mvp')!, chatHistory: 'menu' })
    ).toBeUndefined()
  })

  it('keeps Agent threads as the old PRD M1', () => {
    expect(preset('threads')).toEqual(OLD_M1)
  })

  it('sets the MVP apart from Agent threads only where the shipped MVP differs', () => {
    const mvp = preset('mvp')!
    expect(changedKeys(mvp, OLD_M1)).toEqual(
      expect.arrayContaining([
        'composerOpens',
        'canvasPins',
        'nodeMenuAsk',
        'sendTo',
        'chatLanding',
        'historyTiles',
        'cardComposer',
        'threadSurface'
      ])
    )
    expect(changedKeys(mvp, OLD_M1)).toHaveLength(8)
    expect(mvp).toMatchObject({
      reveal: 'toolbar',
      toolbarFill: 'white',
      composerOpens: 'morph',
      composerNodes: 'none',
      examplePrompts: 'list',
      canvasPins: 'off',
      nodeMenuAsk: 'off',
      chatHistory: 'screen',
      topbarAgent: 'show',
      composerNodePick: 'show',
      sendTo: 'panelChat'
    })
  })

  it('turns the workflow chat list off for the MVP and gives Agent threads tiles', () => {
    expect(
      MILESTONES.map(({ id, preset }) => [
        id,
        preset.chatLanding,
        preset.historyTiles
      ])
    ).toEqual([
      ['mvp', 'off', 'rows'],
      ['threads', 'hybrid', 'tiles'],
      ['orchestrated', 'hybrid', 'tiles']
    ])
  })
})
