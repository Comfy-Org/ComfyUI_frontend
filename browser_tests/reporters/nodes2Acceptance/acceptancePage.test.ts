import {
  acceptanceItems,
  renderAcceptance,
} from '@e2e/reporters/nodes2Acceptance/acceptancePage'
import { BODY_POINT_SKIPPED } from '@e2e/reporters/nodes2Acceptance/layout'
import type { BaselineEntry } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import {
  baselineForRun,
  triageNode,
} from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import {
  hookDrawingOf,
  probe,
  surveyed,
} from '@e2e/reporters/nodes2Acceptance/layoutTestData'
import type {
  Nodes2Status,
  Row,
  Section,
} from '@e2e/reporters/nodes2Acceptance/report'
import type { Requirement } from '@e2e/reporters/nodes2Acceptance/requirements'
import { describe, expect, it } from 'vitest'

const INPUTS = 'Node inputs'
const PACKS = 'Popular node packs'
const PACK = 'some-pack'

function row(nodes2: Nodes2Status, requirement: Partial<Requirement>): Row {
  const full: Requirement = {
    group: 'Group',
    text: 'A criterion',
    ...requirement,
  }
  return {
    requirement: full,
    group: full.group,
    description: full.text,
    result: nodes2 === 'pass' ? 'Meets the requirement' : 'Differs',
    litegraph: 'pass',
    nodes2,
  }
}

const section = (title: string, rows: Row[]): Section => ({
  title,
  note: '',
  commit: 'main abc',
  finishedAt: '',
  historical: false,
  rows,
  leftOut: [],
})

function broken(overrides: Partial<BaselineEntry> = {}): BaselineEntry {
  return {
    pack: PACK,
    type: 'Broken Node',
    kind: 'notRendered',
    status: 'broken',
    summary: 'The node never appears.',
    ticket: 'FRONT-1',
    ...overrides,
  }
}

const nodeRun = (stillBroken: boolean, baseline: BaselineEntry[]) =>
  triageNode(
    PACK,
    {
      ...surveyed({}, stillBroken ? { rendered: false } : {}),
      type: 'Broken Node',
    },
    baseline,
  )

const outcomes = (
  sections: Section[],
  triaged = [nodeRun(false, [])],
  baseline: BaselineEntry[] = [],
) =>
  acceptanceItems(sections, triaged, baseline).map((item) => [
    item.text,
    item.outcome,
    item.blocks,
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
          row('fail', { text: 'exempt', priority: 'MUST', notGating: 'GTM' }),
        ]),
      ]),
    ).toEqual([
      ['required pass', 'PASS', false],
      ['required fail', 'FAIL', true],
      ['nice fail', 'FAIL', false],
    ])
  })

  it('keeps every custom node pack feature on the page, blocking while it fails and SKIP once punted', () => {
    expect(
      outcomes([
        section(PACKS, [
          row('pass', { text: 'fixed', priority: 'NICE' }),
          row('fail', { text: 'broken', priority: 'NICE' }),
          row('fail', {
            text: 'accepted',
            priority: 'NICE',
            punted: "WON'T FIX: minor",
          }),
        ]),
      ]),
    ).toEqual([
      ['fixed', 'PASS', false],
      ['broken', 'FAIL', true],
      ['accepted', 'SKIP', false],
    ])
  })

  it.for([
    [PACKS, 'fail', 'SKIP', false],
    [PACKS, 'testFailed', 'NO RESULT', true],
    [PACKS, 'notTested', 'NO RESULT', true],
    [INPUTS, 'fail', 'SKIP', false],
  ] as const)(
    'shows a punted %s test whose Nodes 2.0 result is %s as %s',
    ([title, nodes2, outcome, blocks]) => {
      expect(
        outcomes([
          section(title, [
            row(nodes2, {
              text: 'punted',
              priority: 'MUST',
              punted: "WON'T FIX: minor",
            }),
          ]),
        ]),
      ).toEqual([['punted', outcome, blocks]])
    },
  )

  it.for([
    ['punted', 'SKIP', false, "WON'T FIX: minor"],
    ['non-punted', 'NO RESULT', true, undefined],
  ] as const)(
    'shows a %s pack test that failed only through timeouts or setup as %s',
    ([text, outcome, blocks, punted]) => {
      expect(
        outcomes([
          section(PACKS, [
            {
              ...row('testFailed', { text, priority: 'MUST', punted }),
              noVerdict: true,
            },
          ]),
        ]),
      ).toEqual([[text, outcome, blocks]])
    },
  )

  it('says which mode runs a row this run skipped', () => {
    const [item] = acceptanceItems(
      [
        section(PACKS, [
          {
            ...row('notTested', {
              priority: 'MUST',
              otherRun: 'Runs only with the upstream patches applied.',
            }),
            result: 'Runs only with the upstream patches applied.',
          },
        ]),
      ],
      [],
      [],
    )

    expect(item).toMatchObject({
      outcome: 'SKIP',
      skippedAs: 'NOT RUN IN THIS MODE',
      detail:
        'Not run in this mode: Runs only with the upstream patches applied.',
    })
  })

  it('skips a test that runs only in another mode, and blocks a required criterion with no test', () => {
    expect(
      outcomes([
        section(PACKS, [
          row('notTested', {
            text: 'other run only',
            priority: 'MUST',
            otherRun: 'Runs only with the upstream patches applied.',
          }),
          row('notTested', {
            text: 'no test yet',
            priority: 'MUST',
            notTested: 'No test yet.',
          }),
          row('notTested', {
            text: 'optional, no test yet',
            priority: 'NICE',
            notTested: 'No test yet.',
          }),
          row('notTested', { text: 'no result', priority: 'NICE' }),
        ]),
      ]),
    ).toEqual([
      ['other run only', 'SKIP', false],
      ['no test yet', 'NO RESULT', true],
      ['no result', 'NO RESULT', true],
    ])
  })

  it.for([
    ['still broken', true, broken(), 'FAIL', true],
    ['fixed', false, broken(), 'PASS', false],
    [
      'accepted as only slightly different',
      true,
      broken({ punted: "WON'T FIX: minor" }),
      'SKIP',
      false,
    ],
    [
      'left for kijai to fix',
      true,
      broken({ punted: 'KIJAI WILL FIX: kijai ships it' }),
      'SKIP',
      false,
    ],
  ] as const)(
    'keeps a known broken node on the page when it is %s',
    ([, stillBroken, entry, outcome, blocks]) => {
      expect(outcomes([], [nodeRun(stillBroken, [entry])], [entry])).toEqual([
        ['Broken Node', outcome, blocks],
      ])
    },
  )

  it('lists a pack once, its feature tests followed by its broken node types, even when the names are spelt differently', () => {
    const entry = broken({ pack: 'Comfy_Some_Pack' })
    const items = acceptanceItems(
      [
        section(PACKS, [
          row('fail', {
            group: 'comfy-some-pack',
            text: 'feature',
            priority: 'MUST',
          }),
        ]),
      ],
      [],
      [entry],
    )

    expect(items.map((item) => [item.group, item.text])).toEqual([
      ['comfy-some-pack', 'feature'],
      ['comfy-some-pack', 'Broken Node'],
    ])
  })

  it('splits node inputs into the acceptance page categories', () => {
    const items = acceptanceItems(
      [
        section(INPUTS, [
          row('fail', {
            group: 'Events, states and menus',
            text: 'event',
            priority: 'MUST',
          }),
          row('fail', {
            group: 'Size and layout',
            text: 'size',
            priority: 'TBD',
          }),
          row('fail', {
            group: 'Value behavior',
            text: 'value',
            priority: 'MUST',
          }),
        ]),
      ],
      [],
      [],
    )

    expect(items.map((item) => [item.category, item.text])).toEqual([
      ['Node inputs: size and layout', 'size'],
      ['Node inputs: value behavior', 'value'],
      ['Node inputs: events, states and menus', 'event'],
    ])
  })

  it('shows a punted broken node this run could not measure as having no result', () => {
    const entry = broken({ kind: 'drawingMissing', punted: "WON'T FIX: minor" })
    const unmeasured = triageNode(
      PACK,
      {
        ...surveyed({ drawing: hookDrawingOf(0) }, { drawCalls: 0 }),
        type: 'Broken Node',
      },
      [entry],
    )

    expect(outcomes([], [unmeasured], [entry])).toEqual([
      ['Broken Node', 'NO RESULT', true],
    ])
  })

  it('reports a new difference on a known broken node', () => {
    const entry = broken()
    const grown = triageNode(
      PACK,
      {
        ...surveyed({}, { rect: { x: 0, y: 0, width: 200, height: 300 } }),
        type: 'Broken Node',
      },
      [entry],
    )

    expect(outcomes([], [grown], [entry])).toEqual([
      ['Broken Node', 'PASS', false],
      ['Broken Node', 'NO RESULT', true],
    ])
  })

  it('matches a known breakage of a stand-in to the node surveyed through it', () => {
    const entry = broken({ type: 'Broken Node (Compat)' })
    const standIn = (rendered: boolean) =>
      triageNode(
        PACK,
        {
          ...surveyed({}, rendered ? {} : { rendered: false }),
          type: 'Broken Node',
          nodes2Type: 'Broken Node (Compat)',
        },
        [entry],
      )

    expect(outcomes([], [standIn(false)], [entry])).toEqual([
      ['Broken Node (Compat)', 'FAIL', true],
    ])
    expect(outcomes([], [standIn(true)], [entry])).toEqual([
      ['Broken Node (Compat)', 'PASS', false],
    ])
    expect(
      renderAcceptance([], [standIn(false)], [entry], ['main abc'], 'now'),
    ).toContain('layout/img/pack/0.nodes2.png')
  })

  const surveyedOriginal = { ...surveyed({}, {}), type: 'Broken Node' }
  const surveyedStandIn = {
    ...surveyed({}, { rendered: false }),
    type: 'Broken Node',
    nodes2Type: 'Broken Node (Compat)',
  }

  it.for([
    { mode: 'plain', surveyedNode: surveyedOriginal, expected: [] },
    {
      mode: 'Run A',
      surveyedNode: surveyedStandIn,
      expected: [['Broken Node (Compat)', 'FAIL', true]],
    },
    { mode: 'Run B', surveyedNode: surveyedOriginal, expected: [] },
  ] as const)(
    "applies a stand-in's known breakage only in Run A: $mode",
    ({ mode, surveyedNode, expected }) => {
      const baseline = baselineForRun(
        [broken({ type: 'Broken Node (Compat)' })],
        () => mode,
      )
      const node = triageNode(PACK, surveyedNode, baseline)

      expect(outcomes([], [node], baseline)).toEqual(expected)
    },
  )

  it('treats a stand-in with a known breakage as known when the survey could not compare it', () => {
    const entry = broken({ type: 'Broken Node (Compat)' })
    const uncompared = triageNode(
      PACK,
      {
        ...surveyed({ rendered: false, errors: ['Construction failed'] }),
        type: 'Broken Node',
        nodes2Type: 'Broken Node (Compat)',
      },
      [entry],
    )

    expect(outcomes([], [uncompared], [entry])).toEqual([
      ['Broken Node (Compat)', 'NO RESULT', true],
    ])
    expect(
      renderAcceptance([], [uncompared], [entry], ['main abc'], 'now'),
    ).toContain('probe points that could not be compared: 1.')
  })

  it('blocks on a node the survey could not compare, but not on one probe point it could not compare', () => {
    const node = (type: string, classic = {}, probes = {}) =>
      triageNode(PACK, { ...surveyed(classic, {}, probes), type }, [])
    const clicked = probe({ changed: ['widget slider'], pixels: 300 })

    expect(
      outcomes(
        [],
        [
          node('No Classic', {
            rendered: false,
            errors: ['Construction failed'],
          }),
          node('Lost Click', {}, { classic: [clicked], nodes2: [] }),
          node(
            'Skipped Point',
            {},
            { classic: [probe({ unavailable: BODY_POINT_SKIPPED })] },
          ),
          triageNode(
            PACK,
            {
              ...surveyed({}, { settleCapped: ['http://pack/never-finishes'] }),
              type: 'Still Loading',
            },
            [],
          ),
          triageNode(
            PACK,
            {
              ...surveyed(
                { drawing: hookDrawingOf(400) },
                { drawCalls: 0, drawingFound: null },
              ),
              type: 'Drawing Unread',
            },
            [],
          ),
        ],
      ),
    ).toEqual([
      ['Drawing Unread', 'NO RESULT', true],
      ['No Classic', 'NO RESULT', true],
      ['Still Loading', 'NO RESULT', true],
    ])
  })

  it('shows a known click breakage as fixed when the node also has a skipped body point', () => {
    const entry = broken({ kind: 'noResponse' })
    const clicked = probe({ changed: ['widget slider'], pixels: 300 })
    const fixed = triageNode(
      PACK,
      {
        ...surveyed(
          {},
          {},
          {
            classic: [clicked, probe({ unavailable: BODY_POINT_SKIPPED })],
            nodes2: [clicked],
          },
        ),
        type: 'Broken Node',
      },
      [entry],
    )

    expect(outcomes([], [fixed], [entry])).toEqual([
      ['Broken Node', 'PASS', false],
    ])
  })

  it('leaves a known click breakage unmeasured when no classic click responded', () => {
    const entry = broken({ kind: 'noResponse' })
    const unanswered = triageNode(
      PACK,
      {
        ...surveyed(
          {},
          {},
          {
            classic: [probe(), probe({ unavailable: BODY_POINT_SKIPPED })],
            nodes2: [probe()],
          },
        ),
        type: 'Broken Node',
      },
      [entry],
    )

    expect(outcomes([], [unanswered], [entry])).toEqual([
      ['Broken Node', 'NO RESULT', true],
    ])
  })

  it('reports a known broken node the survey could not compare once', () => {
    const entry = broken({ kind: 'tooBig' })
    const uncompared = triageNode(
      PACK,
      { ...surveyed({ rendered: false }), type: 'Broken Node' },
      [entry],
    )

    expect(outcomes([], [uncompared], [entry])).toEqual([
      ['Broken Node', 'NO RESULT', true],
    ])
  })

  it('shows a known broken node the survey did not reach as having no result', () => {
    expect(outcomes([], [], [broken()])).toEqual([
      ['Broken Node', 'NO RESULT', true],
    ])
  })
})

describe('renderAcceptance', () => {
  it('embeds the screenshots through the image source it is given', () => {
    const entry = broken()
    const html = renderAcceptance(
      [],
      [nodeRun(true, [entry])],
      [entry],
      ['main abc'],
      'now',
      (path) => `data:image/png;base64,${path.length}`,
    )

    expect(html).toContain('src="data:image/png;base64,')
    expect(html).not.toContain('src="layout/img/')
  })

  it('summarizes every test and shows the A/B screenshots of a broken node', () => {
    const entry = broken()
    const html = renderAcceptance(
      [section(PACKS, [row('fail', { priority: 'MUST' })])],
      [nodeRun(true, [entry])],
      [entry],
      ['main abc'],
      'now',
    )

    expect(html).toContain(
      '<h1>Nodes 2.0 acceptance: <span class="fail">FAIL</span>',
    )
    expect(html).toContain('To ship, fix the 2 red rows.')
    expect(html).toContain('src="layout/img/pack/0.classic.png"')
    expect(html).toContain('src="layout/img/pack/0.nodes2.png"')
  })

  it('lists each Nodes 2.0 feature custom nodes rely on, failing while a test that cites it fails', () => {
    const html = renderAcceptance(
      [
        section(PACKS, [
          row('fail', {
            text: 'drag release',
            priority: 'NICE',
            causes: ['NC-02'],
          }),
          row('pass', {
            text: 'key shortcut',
            priority: 'MUST',
            causes: ['NC-03'],
          }),
        ]),
      ],
      [],
      [],
      ['main abc'],
      'now',
    )

    expect(html).toMatch(
      /<tr id="NC-02" class="failing">[\s\S]*?FAIL[\s\S]*?drag release/,
    )
    expect(html).toMatch(/<tr id="NC-03" class="">[\s\S]*?PASS/)
    expect(html).toContain('Cause: <a href="#NC-02">NC-02</a>')
  })

  it('skips a Nodes 2.0 feature when no custom node test that depends on it ran in this mode', () => {
    const html = renderAcceptance(
      [
        section(PACKS, [
          {
            ...row('notTested', {
              text: 'other mode',
              priority: 'NICE',
              causes: ['NC-03'],
              otherRun: 'Runs only with the upstream patches applied.',
            }),
            result: 'Runs only with the upstream patches applied.',
          },
        ]),
      ],
      [],
      [],
      ['main abc'],
      'now',
    )

    expect(html).toMatch(
      /<tr id="NC-03" class="">[\s\S]*?SKIP[\s\S]*?None of the 1 custom node tests that depend on it ran in this mode/,
    )
  })

  it("marks a feature the team won't fix as a skip, naming the custom node tests it leaves unmet", () => {
    const html = renderAcceptance(
      [
        section(PACKS, [
          row('fail', {
            text: 'drawn badge',
            priority: 'NICE',
            causes: ['NC-01'],
          }),
        ]),
      ],
      [],
      [],
      ['main abc'],
      'now',
    )

    expect(html).toMatch(
      /<tr id="NC-01" class="">[\s\S]*?SKIP[\s\S]*?WON'T FIX[\s\S]*?drawn badge/,
    )
    expect(html).toContain('0 of 18 breaking custom nodes')
  })

  it("counts KIJAI WILL FIX skips apart from WON'T FIX ones, and fails any other unmet row", () => {
    const entry = broken({ punted: 'KIJAI WILL FIX: kijai ships it' })
    const html = renderAcceptance(
      [
        section(PACKS, [
          row('fail', { text: 'won’t fix', punted: "WON'T FIX: minor" }),
          row('fail', {
            text: 'kijai will fix',
            punted: 'KIJAI WILL FIX: kijai ships it',
          }),
          row('fail', { text: 'still to do', priority: 'NICE' }),
        ]),
      ],
      [nodeRun(true, [entry])],
      [entry],
      ['main abc'],
      'now',
    )

    expect(html).toContain(
      "Skipped: 1 WON'T FIX, 2 KIJAI WILL FIX, 0 NOT RUN IN THIS MODE.",
    )
    expect(html).toMatch(
      /<tr class="overall"><td>All tests<\/td><td>4<\/td><td class="pass">0<\/td><td class="fail">1<\/td><td>0<\/td><td>3<\/td>/,
    )
  })

  it('counts a node input test outside the named groups in the category it is listed under', () => {
    const html = renderAcceptance(
      [
        section(INPUTS, [
          row('fail', {
            group: 'Other tests',
            text: 'other',
            priority: 'MUST',
          }),
        ]),
      ],
      [],
      [],
      ['main abc'],
      'now',
    )

    expect(html).toContain(
      '<tr><td>Node inputs: value behavior</td><td>1</td><td class="pass">0</td><td class="fail">1</td>',
    )
  })

  it('counts the node types with probe points the survey could not compare, without blocking', () => {
    const lostClick = triageNode(
      PACK,
      {
        ...surveyed(
          {},
          {},
          { classic: [probe({ changed: ['widget slider'], pixels: 300 })] },
        ),
        type: 'Lost Click',
      },
      [],
    )
    const skippedPoint = triageNode(
      PACK,
      {
        ...surveyed(
          {},
          {},
          { classic: [probe({ unavailable: BODY_POINT_SKIPPED })] },
        ),
        type: 'Skipped Point',
      },
      [],
    )
    const html = renderAcceptance(
      [],
      [lostClick, skippedPoint],
      [],
      ['main abc'],
      'now',
    )

    expect(html).toContain('Nothing blocks shipping.')
    expect(html).toContain(
      'Surveyed node types with probe points that could not be compared: 1.',
    )
  })

  it('counts a fixed known broken node whose drawing could not be read', () => {
    const entry = broken({ kind: 'noResponse' })
    const clicked = probe({ changed: ['widget slider'], pixels: 300 })
    const fixedButUnread = triageNode(
      PACK,
      {
        ...surveyed(
          { drawing: hookDrawingOf(400) },
          { drawCalls: 0, drawingFound: null },
          { classic: [clicked], nodes2: [clicked] },
        ),
        type: 'Broken Node',
      },
      [entry],
    )
    const html = renderAcceptance(
      [],
      [fixedButUnread],
      [entry],
      ['main abc'],
      'now',
    )

    expect(html).toContain(
      'Surveyed node types with probe points that could not be compared: 1.',
    )
  })

  it('leaves a category marked unreliable out of the totals and the verdict, and says why', () => {
    const html = renderAcceptance(
      [
        section('Performance', [
          row('fail', { text: 'pan', priority: 'MUST' }),
        ]),
      ],
      [],
      [],
      ['main abc'],
      'now',
      (path) => path,
      new Map([
        ['Performance comparable to Litegraph', 'The machine was under load.'],
      ]),
    )

    expect(html).toContain(
      '<h1>Nodes 2.0 acceptance: <span class="pass">PASS</span>',
    )
    expect(html).toContain('Not counted: unreliable this run')
    expect(html).toContain('The machine was under load.')
    expect(html).toMatch(/<tr class="overall"><td>All tests<\/td><td>0<\/td>/)
  })
})
