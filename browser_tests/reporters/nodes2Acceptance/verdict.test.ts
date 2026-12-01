import { describe, expect, it } from 'vitest'

import type { BaselineEntry } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import { triageNode } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import { surveyed } from '@e2e/reporters/nodes2Acceptance/layoutTestData'
import type {
  Nodes2Status,
  Row,
  Section
} from '@e2e/reporters/nodes2Acceptance/report'
import type { Requirement } from '@e2e/reporters/nodes2Acceptance/requirements'
import {
  renderVerdict,
  verdictItems
} from '@e2e/reporters/nodes2Acceptance/verdict'

const INPUTS = 'Node inputs'
const PACKS = 'Popular node packs'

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

const brokenNode = (punted?: string) => {
  const entry: BaselineEntry = {
    pack: 'some-pack',
    type: 'Broken Node',
    kind: 'notRendered',
    status: 'broken',
    summary: 'The node never appears.',
    ticket: 'FRONT-1',
    punted
  }
  return triageNode(
    'some-pack',
    { ...surveyed({}, { rendered: false }), type: 'Broken Node' },
    [entry]
  )
}

const gates = (sections: Section[], triaged = [brokenNode('later')]) =>
  verdictItems(sections, triaged).map((item) => [item.description, item.gate])

const verdictOf = (sections: Section[], triaged = [brokenNode('later')]) =>
  renderVerdict(verdictItems(sections, triaged), ['main abc'], 'now').match(
    /<h1>Nodes 2.0 acceptance: <span class="\w+">(\w+)<\/span>/
  )?.[1]

describe('verdictItems', () => {
  it.for([
    ['a failing MUST input', INPUTS, 'fail', { priority: 'MUST' }, 'blocks'],
    [
      'a failing SHOULD input',
      INPUTS,
      'fail',
      { priority: 'SHOULD' },
      'blocks'
    ],
    [
      'an unmeasured MUST input',
      INPUTS,
      'notTested',
      { priority: 'MUST' },
      'unverified'
    ],
    [
      'a failing NICE custom node feature',
      PACKS,
      'fail',
      { priority: 'NICE' },
      'blocks'
    ],
    [
      'a punted custom node feature',
      PACKS,
      'fail',
      { punted: 'Later' },
      'punted'
    ],
    [
      'a criterion the GTM gate exempts',
      INPUTS,
      'fail',
      { priority: 'MUST', notGating: 'GTM' },
      'exempt'
    ]
  ] as const)('judges %s', ([, area, nodes2, requirement, gate]) => {
    expect(gates([section(area, [row(nodes2, requirement)])])).toContainEqual([
      'A criterion',
      gate
    ])
  })

  it('ignores NICE and TBD inputs, and pack features that were never meant to be tested', () => {
    const items = verdictItems(
      [
        section(INPUTS, [row('fail', { priority: 'NICE' })]),
        section(PACKS, [row('notTested', { notTested: 'Source read only' })])
      ],
      []
    )

    expect(items).toEqual([])
  })

  it('blocks on a confirmed custom node breakage until it is punted', () => {
    expect(gates([], [brokenNode()])).toEqual([['Broken Node', 'blocks']])
    expect(gates([], [brokenNode('Pack is rarely used')])).toEqual([
      ['Broken Node', 'punted']
    ])
  })

  it('counts a surveyed custom node with no problems as passing', () => {
    const clean = triageNode('some-pack', surveyed(), [])

    expect(verdictItems([], [clean])).toMatchObject([{ gate: 'passes' }])
  })

  it('treats a missing layout survey as unverified', () => {
    expect(verdictItems([], null)).toMatchObject([{ gate: 'unverified' }])
  })
})

describe('renderVerdict', () => {
  it('passes only when nothing blocks and nothing is unverified', () => {
    expect(
      verdictOf([section(INPUTS, [row('pass', { priority: 'MUST' })])])
    ).toBe('PASS')
    expect(
      verdictOf([section(INPUTS, [row('fail', { priority: 'MUST' })])])
    ).toBe('FAIL')
  })

  it('says whether punting every SHOULD input fix would pass', () => {
    const html = renderVerdict(
      verdictItems(
        [section(INPUTS, [row('fail', { priority: 'SHOULD' })])],
        []
      ),
      ['main abc'],
      'now'
    )

    expect(html).toContain(
      'With every SHOULD fix in node inputs and performance punted: <span class="pass">PASS</span>'
    )
  })
})
