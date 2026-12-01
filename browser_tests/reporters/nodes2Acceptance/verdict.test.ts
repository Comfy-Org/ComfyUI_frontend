import { describe, expect, it } from 'vitest'

import type {
  Nodes2Status,
  Row,
  Section
} from '@e2e/reporters/nodes2Acceptance/report'
import type { Requirement } from '@e2e/reporters/nodes2Acceptance/requirements'
import {
  renderVerdict,
  verdictCriteria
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

const page = (sections: Section[]) =>
  renderVerdict(verdictCriteria(sections), ['main abc'], 'now')

const headline = (sections: Section[]) =>
  page(sections).match(
    /<h1>Nodes 2.0 acceptance: <span class="\w+">(\w+)<\/span>/
  )?.[1]

describe('verdictCriteria', () => {
  it('keeps only required criteria, packs first as on the acceptance page', () => {
    const criteria = verdictCriteria([
      section(INPUTS, [
        row('fail', { text: 'must input', priority: 'MUST' }),
        row('fail', { text: 'nice input', priority: 'NICE' }),
        row('fail', { text: 'punted', priority: 'MUST', punted: 'Later' }),
        row('fail', { text: 'exempt', priority: 'MUST', notGating: 'GTM' })
      ]),
      section(PACKS, [
        row('fail', { text: 'should pack', priority: 'SHOULD' }),
        row('fail', { text: 'tbd pack', priority: 'TBD' })
      ])
    ])

    expect(criteria.map((item) => item.text)).toEqual([
      'should pack',
      'must input'
    ])
  })

  it('keeps each group together when a later criterion returns to an earlier group', () => {
    const criteria = verdictCriteria([
      section(INPUTS, [
        row('pass', { group: 'Values', text: 'first', priority: 'MUST' }),
        row('pass', { group: 'Events', text: 'second', priority: 'MUST' }),
        row('pass', { group: 'Values', text: 'third', priority: 'MUST' })
      ])
    ])

    expect(criteria.map((item) => item.text)).toEqual([
      'first',
      'third',
      'second'
    ])
  })
})

describe('renderVerdict', () => {
  it('passes only when every required criterion has a passing result', () => {
    expect(
      headline([section(INPUTS, [row('pass', { priority: 'MUST' })])])
    ).toBe('PASS')
    expect(
      headline([section(INPUTS, [row('fail', { priority: 'SHOULD' })])])
    ).toBe('FAIL')
    expect(
      headline([section(INPUTS, [row('notTested', { priority: 'MUST' })])])
    ).toBe('FAIL')
  })

  it('says what is left to fix before shipping', () => {
    const html = page([
      section(INPUTS, [
        row('fail', { priority: 'MUST' }),
        row('fail', { priority: 'SHOULD' }),
        row('notTested', { text: 'untested', priority: 'MUST' })
      ])
    ])

    expect(html).toContain(
      'To ship: fix the 2 red rows (1 MUST, 1 SHOULD), and give the requirement at the end a working test.'
    )
    expect(html).toMatch(
      /Required but without a working test yet \(1\)[\s\S]*untested/
    )
  })

  it('shows the Litegraph and Nodes 2.0 screenshots under a failing custom node criterion', () => {
    const html = renderVerdict(
      verdictCriteria([
        section(PACKS, [
          row('fail', { priority: 'MUST', nodeTypes: ['Broken Node'] }),
          row('pass', {
            text: 'passing',
            priority: 'MUST',
            nodeTypes: ['Fine Node']
          })
        ])
      ]),
      ['main abc'],
      'now',
      new Map([
        ['Broken Node', { classic: 'a.classic.png', nodes2: 'a.nodes2.png' }],
        ['Fine Node', { classic: 'b.classic.png', nodes2: 'b.nodes2.png' }]
      ])
    )

    expect(html).toContain('src="a.classic.png"')
    expect(html).toContain('src="a.nodes2.png"')
    expect(html).not.toContain('b.classic.png')
  })
})
