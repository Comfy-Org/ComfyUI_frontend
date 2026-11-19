import { describe, expect, it } from 'vitest'

import type { Des1270Options } from '@/workbench/extensions/agent/proto/des1270'

import { MILESTONES, currentMilestone } from './des1270Milestones'

const OLD_M1: Des1270Options = {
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

const preset = (id: string) =>
  MILESTONES.find((milestone) => milestone.id === id)?.preset

function changedKeys(a: Des1270Options, b: Des1270Options): string[] {
  return (Object.keys(a) as (keyof Des1270Options)[]).filter(
    (key) => a[key] !== b[key]
  )
}

describe('tune milestones', () => {
  it('lists Today, the MVP, then the two PRD milestones', () => {
    expect(MILESTONES.map((milestone) => milestone.label)).toEqual([
      '0 · Today (main)',
      '1 · M1 (MVP)',
      '2 · M2 (PRD)',
      '3 · M3 (PRD)'
    ])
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

  it('keeps M2 as the old PRD M1 and M3 as the old PRD M2, with chat tiles', () => {
    expect(preset('m2')).toEqual(OLD_M1)
    expect(preset('m3')).toEqual({
      ...OLD_M1,
      composerOpens: 'bottom',
      chatHistory: 'menu',
      pinsControl: 'history',
      topbarAgent: 'hide',
      composerNodePick: 'hide'
    })
  })

  it('sets the MVP apart from M2 only where the shipped MVP differs', () => {
    const mvp = preset('mvp')!
    expect(changedKeys(mvp, OLD_M1)).toEqual(
      expect.arrayContaining([
        'composerOpens',
        'examplePrompts',
        'canvasPins',
        'nodeMenuAsk',
        'sendTo',
        'chatLanding',
        'historyTiles'
      ])
    )
    expect(changedKeys(mvp, OLD_M1)).toHaveLength(7)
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

  it('gives Today and the MVP the title list, and the PRD milestones tiles', () => {
    expect(
      MILESTONES.map(({ id, preset }) => [
        id,
        preset.chatLanding,
        preset.historyTiles
      ])
    ).toEqual([
      ['today', 'titleList', 'rows'],
      ['mvp', 'titleList', 'rows'],
      ['m2', 'hybrid', 'tiles'],
      ['m3', 'hybrid', 'tiles']
    ])
  })
})
