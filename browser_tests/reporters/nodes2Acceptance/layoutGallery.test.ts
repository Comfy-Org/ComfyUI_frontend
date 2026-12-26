import layoutBaseline from '@e2e/fixtures/data/nodes2LayoutBaseline.json' with { type: 'json' }
import type {
  LayoutData,
  SurveyedNode,
} from '@e2e/reporters/nodes2Acceptance/layout'
import type { BaselineEntry } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import {
  hasOpenProblem,
  readBaseline,
  surveyTotals,
  triageNode,
} from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import { renderLayoutGallery } from '@e2e/reporters/nodes2Acceptance/layoutGallery'
import {
  hookDrawingOf,
  probe,
  surveyed,
} from '@e2e/reporters/nodes2Acceptance/layoutTestData'
import { describe, expect, it } from 'vitest'

const PACK = 'some-pack'

const hiddenOnNodes2 = (users: number): SurveyedNode => ({
  ...surveyed({}, { rendered: false }),
  type: 'Broken Node',
  cloudUsers: users,
})

const unavailableOnClassic = (users: number): SurveyedNode => ({
  ...surveyed({ rendered: false, errors: ['Construction failed'] }),
  type: 'Unavailable Classic',
  cloudUsers: users,
})

const healthy = (users: number): SurveyedNode => ({
  ...surveyed(),
  type: 'Healthy Node',
  cloudUsers: users,
})

function entry(overrides: Partial<BaselineEntry> = {}): BaselineEntry {
  return {
    pack: PACK,
    type: 'Broken Node',
    kind: 'notRendered',
    status: 'broken',
    summary: 'the node never appears',
    ticket: 'FRONT-1',
    ...overrides,
  }
}

const data = (nodes: SurveyedNode[]): LayoutData => ({
  pack: PACK,
  commit: 'main abc',
  finishedAt: '2026-11-30T00:00:00Z',
  typeCount: 10,
  nodes,
})

describe('triageNode', () => {
  it.for([
    ['a problem the baseline does not know', [], 'new'],
    ['a known breakage', [entry()], 'stillBroken'],
    [
      'a difference accepted as intended',
      [entry({ status: 'by-design' })],
      'byDesign',
    ],
  ] as const)('marks %s', ([, baseline, status]) => {
    const triaged = triageNode(PACK, hiddenOnNodes2(5), baseline)

    expect(triaged.findings.map((item) => item.status)).toEqual([status])
  })

  it('reports a known breakage that no longer shows as fixed', () => {
    const triaged = triageNode(PACK, { ...healthy(5), type: 'Broken Node' }, [
      entry(),
    ])

    expect(triaged.fixed).toEqual([entry()])
    expect(triaged.findings).toEqual([])
  })

  it('does not report a breakage as fixed when classic gave nothing to measure it against', () => {
    const drawingHook = entry({ kind: 'drawingMissing' })
    const unmeasurable = {
      ...surveyed({ drawing: hookDrawingOf(0) }, { drawCalls: 0 }),
      type: 'Broken Node',
    }

    const triaged = triageNode(PACK, unmeasurable, [drawingHook])

    expect(triaged.fixed).toEqual([])
    expect(triaged.unmeasured).toEqual([drawingHook])
    expect(hasOpenProblem(triaged)).toBe(true)
  })

  it.for([
    ['has no draw hook left', { drawCalls: null }, 'fixed'],
    ['was not rendered', { rendered: false, drawCalls: null }, 'unmeasured'],
  ] as const)(
    'reports a drawing breakage as %s when the node %s',
    ([, nodes2, outcome]) => {
      const drawingHook = entry({ kind: 'drawingMissing' })
      const patched = { ...surveyed({}, nodes2), type: 'Broken Node' }

      const triaged = triageNode(PACK, patched, [drawingHook])

      expect(triaged[outcome]).toEqual([drawingHook])
    },
  )

  const capped = { settleCapped: ['http://pack/never-finishes'] }

  it.for([
    { renderer: 'classic', classic: capped, nodes2: {} },
    { renderer: 'nodes2', classic: {}, nodes2: capped },
  ] as const)(
    'does not report a breakage as fixed when $renderer was measured with requests still open',
    ({ classic, nodes2 }) => {
      const raced = { ...surveyed(classic, nodes2), type: 'Broken Node' }

      const triaged = triageNode(PACK, raced, [entry()])

      expect(triaged.fixed).toEqual([])
      expect(triaged.unmeasured).toEqual([entry()])
      expect(triaged.findings.map((item) => item.status)).toEqual([
        'unavailable',
      ])
    },
  )

  it('does not report a click breakage as fixed when Nodes 2.0 could not make the click', () => {
    const clicks = entry({ kind: 'noResponse' })
    const skipped = {
      ...surveyed(
        {},
        {},
        {
          classic: [probe({ changed: ['widget slider'], pixels: 300 })],
          nodes2: [
            probe({ unavailable: 'Probe point is outside the viewport' }),
          ],
        },
      ),
      type: 'Broken Node',
    }

    const triaged = triageNode(PACK, skipped, [clicks])

    expect(triaged.fixed).toEqual([])
    expect(triaged.unmeasured).toEqual([clicks])
  })

  it.for(['tooBig', 'noResponse'] as const)(
    'does not report a %s breakage as fixed when Nodes 2.0 did not render',
    (kind) => {
      const known = entry({ kind })
      const click = probe({ changed: ['widget slider'], pixels: 300 })
      const missing = {
        ...surveyed(
          {},
          { rendered: false },
          {
            classic: [click],
            nodes2: [click],
          },
        ),
        type: 'Broken Node',
      }

      const triaged = triageNode(PACK, missing, [known])

      expect(triaged.fixed).toEqual([])
      expect(triaged.unmeasured).toEqual([known])
    },
  )

  it.for([
    [
      'one of its clicks went unmade on Nodes 2.0',
      [
        probe({ changed: ['widget slider'], pixels: 300 }),
        probe({ x: 0.2, changed: ['widget slider'], pixels: 300 }),
      ],
      [probe({ changed: ['widget slider'], pixels: 300 })],
    ],
    ['classic made no clicks', [], []],
  ] as const)(
    'does not report a click breakage as fixed when %s',
    ([, classic, nodes2]) => {
      const clicks = entry({ kind: 'noResponse' })
      const partial = {
        ...surveyed({}, {}, { classic: [...classic], nodes2: [...nodes2] }),
        type: 'Broken Node',
      }

      const triaged = triageNode(PACK, partial, [clicks])

      expect(triaged.fixed).toEqual([])
      expect(triaged.unmeasured).toEqual([clicks])
    },
  )

  it.for([
    ['the original', undefined, 'new'],
    ['its stand-in', 'Broken Node (Compat)', 'byDesign'],
  ] as const)(
    "applies a stand-in's entry only when Nodes 2.0 measured %s",
    ([, nodes2Type, status]) => {
      const standInEntry = entry({
        type: 'Broken Node (Compat)',
        status: 'by-design',
      })

      const triaged = triageNode(PACK, { ...hiddenOnNodes2(5), nodes2Type }, [
        standInEntry,
      ])

      expect(triaged.findings.map((item) => item.status)).toEqual([status])
    },
  )

  it('ignores baseline entries for other nodes', () => {
    const triaged = triageNode(PACK, healthy(5), [entry()])

    expect(triaged.fixed).toEqual([])
  })
})

describe('readBaseline', () => {
  it('accepts every entry of the committed baseline', () => {
    expect(readBaseline(layoutBaseline)).toHaveLength(
      layoutBaseline.entries.length,
    )
  })

  it('accepts valid triage records', () => {
    expect(readBaseline({ entries: [entry()] })).toEqual([entry()])
  })

  it('rejects an entry with an unknown kind or status', () => {
    expect(() =>
      readBaseline({ entries: [{ ...entry(), kind: 'wobbly' }] }),
    ).toThrow('Invalid baseline entries')
  })

  it.for([
    "WON'T FIX: minor (Ben, 1 Dec)",
    'KIJAI WILL FIX: kijai ships the fix (Ben, 10 Dec)',
  ] as const)('accepts the skip %s', (punted) => {
    expect(readBaseline({ entries: [entry({ punted })] })).toEqual([
      entry({ punted }),
    ])
  })

  it.for(['fixed by the upstream patch', 'KIJAI WILL FIX someday'])(
    'rejects the skip %s, which is neither label',
    (punted) => {
      expect(() => readBaseline({ entries: [{ ...entry(), punted }] })).toThrow(
        'Invalid baseline entries',
      )
    },
  )
})

describe('surveyTotals', () => {
  it('weights the share that behaves the same by Cloud users', () => {
    const packs = [data([hiddenOnNodes2(25), healthy(75)])]
    const triaged = packs[0].nodes.map((node) => triageNode(PACK, node, []))

    expect(surveyTotals(packs, triaged)).toMatchObject({
      surveyed: 2,
      typeCount: 10,
      newProblems: 1,
      cloudUsers: 100,
      cloudUsersWithoutProblems: 75,
    })
  })

  it('leaves nodes Litegraph could not render out of the usage share, and counts them', () => {
    const packs = [data([unavailableOnClassic(900), healthy(100)])]
    const triaged = packs[0].nodes.map((node) => triageNode(PACK, node, []))

    expect(surveyTotals(packs, triaged)).toMatchObject({
      newProblems: 0,
      measuredPairs: 1,
      classicUnavailable: 1,
      unavailableComparisons: 1,
      cloudUsers: 100,
      cloudUsersWithoutProblems: 100,
    })
  })

  it('does not count a by-design difference as a problem', () => {
    const packs = [data([hiddenOnNodes2(25)])]
    const triaged = packs[0].nodes.map((node) =>
      triageNode(PACK, node, [entry({ status: 'by-design' })]),
    )

    expect(surveyTotals(packs, triaged).cloudUsersWithoutProblems).toBe(25)
  })
})

describe('renderLayoutGallery', () => {
  it('leads with the usage-weighted share and lists new problems with both screenshots', () => {
    const html = renderLayoutGallery([data([hiddenOnNodes2(25), healthy(75)])])

    expect(html).toContain('<b>75%</b> of Comfy Cloud use')
    expect(html).toContain('New problems, need triage (1)')
    expect(html).toContain('src="layout/img/pack/0.classic.png"')
    expect(html).toContain('Not rendered')
  })

  it('lists nodes it could not compare apart from the problems', () => {
    const html = renderLayoutGallery([
      data([unavailableOnClassic(5), healthy(5)]),
    ])

    expect(html).toContain(
      'Measured pairs: 1 · Classic controls unavailable: 1',
    )
    expect(html).not.toContain('New problems, need triage')
    expect(html).toMatch(
      /Could not compare \(1\)[\s\S]*?Classic control unavailable: Construction failed/,
    )
  })

  it('names the stand-in a node was measured as on Nodes 2.0', () => {
    const html = renderLayoutGallery([
      data([{ ...hiddenOnNodes2(5), nodes2Type: 'Node (Compat)' }]),
    ])

    expect(html).toContain('(Nodes 2.0: Node (Compat))')
  })

  it('lists fixed breakages with their tickets', () => {
    const html = renderLayoutGallery(
      [data([{ ...healthy(5), type: 'Broken Node' }])],
      [entry()],
    )

    expect(html).toContain('Fixed since the baseline (1)')
    expect(html).toContain('FRONT-1')
  })
})
