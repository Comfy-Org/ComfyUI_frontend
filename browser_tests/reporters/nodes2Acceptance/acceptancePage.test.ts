import { describe, expect, it } from 'vitest'

import {
  acceptanceItems,
  renderAcceptance
} from '@e2e/reporters/nodes2Acceptance/acceptancePage'
import type { BaselineEntry } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import { triageNode } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import { surveyed } from '@e2e/reporters/nodes2Acceptance/layoutTestData'
import type {
  Nodes2Status,
  Row,
  Section
} from '@e2e/reporters/nodes2Acceptance/report'
import type { Requirement } from '@e2e/reporters/nodes2Acceptance/requirements'

const INPUTS = 'Node inputs'
const PACKS = 'Popular node packs'
const PACK = 'some-pack'

function row(nodes2: Nodes2Status, requirement: Partial<Requirement>): Row {
  const full: Requirement = {
    group: 'Group',
    text: 'A criterion',
    ...requirement
  }
  return {
    requirement: full,
    group: full.group,
    description: full.text,
    result: nodes2 === 'pass' ? 'Meets the requirement' : 'Differs',
    litegraph: 'pass',
    nodes2
  }
}

const section = (title: string, rows: Row[]): Section => ({
  title,
  note: '',
  commit: 'main abc',
  finishedAt: '',
  historical: false,
  rows,
  leftOut: []
})

function broken(overrides: Partial<BaselineEntry> = {}): BaselineEntry {
  return {
    pack: PACK,
    type: 'Broken Node',
    kind: 'notRendered',
    status: 'broken',
    summary: 'The node never appears.',
    ticket: 'FRONT-1',
    ...overrides
  }
}

const nodeRun = (stillBroken: boolean, baseline: BaselineEntry[]) =>
  triageNode(
    PACK,
    {
      ...surveyed({}, stillBroken ? { rendered: false } : {}),
      type: 'Broken Node'
    },
    baseline
  )

const outcomes = (
  sections: Section[],
  triaged = [nodeRun(false, [])],
  baseline: BaselineEntry[] = []
) =>
  acceptanceItems(sections, triaged, baseline).map((item) => [
    item.text,
    item.outcome,
    item.blocks
  ])

describe('acceptanceItems', () => {
  it('lists required criteria that pass or fail, and other tests only when they fail', () => {
    expect(
      outcomes([
        section(INPUTS, [
          row('pass', { text: 'required pass', priority: 'MUST' }),
          row('fail', { text: 'required fail', priority: 'SHOULD' }),
          row('pass', { text: 'nice pass', priority: 'NICE' }),
          row('fail', { text: 'nice fail', priority: 'NICE' }),
          row('fail', { text: 'exempt', priority: 'MUST', notGating: 'GTM' })
        ])
      ])
    ).toEqual([
      ['required pass', 'PASS', false],
      ['required fail', 'FAIL', true],
      ['nice fail', 'FAIL', false]
    ])
  })

  it('keeps every custom node pack feature on the page, blocking while it fails and SKIP once punted', () => {
    expect(
      outcomes([
        section(PACKS, [
          row('pass', { text: 'fixed', priority: 'NICE' }),
          row('fail', { text: 'broken', priority: 'NICE' }),
          row('fail', { text: 'accepted', priority: 'NICE', punted: 'Minor' })
        ])
      ])
    ).toEqual([
      ['fixed', 'PASS', false],
      ['broken', 'FAIL', true],
      ['accepted', 'SKIP', false]
    ])
  })

  it.for([
    ['still broken', true, broken(), 'FAIL', true],
    ['fixed', false, broken(), 'PASS', false],
    [
      'accepted as only slightly different',
      true,
      broken({ punted: 'Minor' }),
      'SKIP',
      false
    ]
  ] as const)(
    'keeps a known broken node on the page when it is %s',
    ([, stillBroken, entry, outcome, blocks]) => {
      expect(outcomes([], [nodeRun(stillBroken, [entry])], [entry])).toEqual([
        ['Broken Node', outcome, blocks]
      ])
    }
  )

  it('shows a known broken node the survey did not reach as having no result', () => {
    expect(outcomes([], [], [broken()])).toEqual([
      ['Broken Node', 'NO RESULT', true]
    ])
  })
})

describe('renderAcceptance', () => {
  it('summarises every test and shows the A/B screenshots of a broken node', () => {
    const entry = broken()
    const html = renderAcceptance(
      [section(PACKS, [row('fail', { priority: 'MUST' })])],
      [nodeRun(true, [entry])],
      [entry],
      ['main abc'],
      'now'
    )

    expect(html).toContain(
      '<h1>Nodes 2.0 acceptance: <span class="fail">FAIL</span>'
    )
    expect(html).toContain('To ship, fix the 2 red rows.')
    expect(html).toContain('src="layout/img/pack/0.classic.png"')
    expect(html).toContain('src="layout/img/pack/0.nodes2.png"')
  })
})
