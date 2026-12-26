import type {
  LayoutFinding,
  NodeMeasure,
  ProbeOutcome,
  SurveyedNode,
} from '@e2e/reporters/nodes2Acceptance/layout'
import {
  NODE_BODY,
  findingText,
  layoutFindings,
} from '@e2e/reporters/nodes2Acceptance/layout'
import {
  hookDrawingOf,
  probe,
  surveyed,
  widget,
} from '@e2e/reporters/nodes2Acceptance/layoutTestData'
import { describe, expect, it } from 'vitest'

const kinds = (node: SurveyedNode) =>
  layoutFindings(node).map((finding) => finding.kind)

describe('layoutFindings', () => {
  it('finds nothing when both renderers draw and respond the same', () => {
    const same = probe({ changed: ['widget slider'], pixels: 300 })

    expect(
      layoutFindings(surveyed({}, {}, { classic: [same], nodes2: [same] })),
    ).toEqual([])
  })

  const flaggedCases: [
    string,
    Partial<NodeMeasure>,
    Partial<NodeMeasure>,
    LayoutFinding['kind'],
  ][] = [
    ['a node Nodes 2.0 never renders', {}, { rendered: false }, 'notRendered'],
    [
      'a node more than 1.5x and 40 px wider',
      {},
      { rect: { x: 0, y: 0, width: 320, height: 100 } },
      'tooBig',
    ],
    [
      'a node shorter by a fifth and 20 px',
      {},
      { rect: { x: 0, y: 0, width: 200, height: 70 } },
      'tooSmall',
    ],
    [
      'a control visible on classic but not on Nodes 2.0',
      {},
      { widgets: [widget({ visible: false })] },
      'hidden',
    ],
    [
      'a control something else covers',
      {},
      { widgets: [widget({ reachable: false })] },
      'covered',
    ],
    [
      'a widget drawing that spills out of its strip',
      {},
      { widgets: [widget({ clippedPixels: 400 })] },
      'clipped',
    ],
    ['a widget row past the node edge', {}, { overflow: 12 }, 'overflow'],
    [
      'a hook drawing classic shows and Nodes 2.0 does not',
      { drawing: hookDrawingOf(900) },
      { drawCalls: 0, drawingFound: 0 },
      'drawingMissing',
    ],
    [
      'an error only Nodes 2.0 throws',
      {},
      { errors: ['TypeError: x is undefined'] },
      'error',
    ],
  ]

  it.for(flaggedCases)('flags %s', ([, classic, nodes2, kind]) => {
    expect(kinds(surveyed(classic, nodes2))).toEqual([kind])
  })

  it.for([
    ['the usual row growth', { width: 225, height: 112 }],
    ['a row-pitch increase on a small node', { width: 200, height: 130 }],
  ] as const)('does not flag %s as a size problem', ([, size]) => {
    expect(kinds(surveyed({}, { rect: { x: 0, y: 0, ...size } }))).toEqual([])
  })

  it('does not flag a control Nodes 2.0 shows inside its owner widget', () => {
    const control = widget({
      name: 'control_after_generate',
      shownInOwner: true,
    })

    expect(
      kinds(
        surveyed(
          { widgets: [control] },
          { widgets: [{ ...control, visible: false }] },
        ),
      ),
    ).toEqual([])
  })

  it('reports when a successful classic click has no Nodes 2.0 target', () => {
    expect(
      kinds(
        surveyed(
          {},
          {},
          { classic: [probe({ changed: ['widget slider'] })], nodes2: [] },
        ),
      ),
    ).toEqual(['comparisonUnavailable'])
  })

  it('compares changed values, not just changed keys', () => {
    expect(
      kinds(
        surveyed(
          {},
          {},
          {
            classic: [
              probe({
                changed: ['widget slider'],
                transitions: { 'widget slider': { before: '0', after: '1' } },
              }),
            ],
            nodes2: [
              probe({
                changed: ['widget slider'],
                transitions: { 'widget slider': { before: '0', after: '2' } },
              }),
            ],
          },
        ),
      ),
    ).toEqual(['differentResponse'])
  })

  it('reports an unsuccessful classic control as unavailable', () => {
    expect(kinds(surveyed({ rendered: false }))).toEqual(['classicUnavailable'])
  })

  it('shows intentionally unperformed clicks as unavailable, not a broken control', () => {
    const classic = probe({ changed: ['widget slider'] })
    const nodes2 = probe({
      unavailable:
        'Body point is occupied by a widget; click intentionally skipped',
    })

    expect(
      kinds(surveyed({}, {}, { classic: [classic], nodes2: [nodes2] })),
    ).toEqual(['comparisonUnavailable'])
  })

  it('does not turn missing spatial evidence into a drawing failure', () => {
    expect(
      kinds(
        surveyed(
          { drawing: hookDrawingOf(900) },
          { drawCalls: 0, drawingFound: null },
        ),
      ),
    ).toEqual(['comparisonUnavailable'])
  })

  const settleCapped =
    'Comparison unavailable: settle capped, Nodes 2.0 measured with requests still open: http://pack/never-finishes'

  it.for([
    ['a node that rendered', {}, [settleCapped]],
    [
      'a node that did not render',
      { rendered: false },
      ['Not rendered', settleCapped],
    ],
  ] as const)(
    'names the requests still open after the survey stopped waiting on %s',
    ([, nodes2, expected]) => {
      const findings = layoutFindings(
        surveyed(
          {},
          { ...nodes2, settleCapped: ['http://pack/never-finishes'] },
        ),
      )

      expect(findings.map(findingText)).toEqual(expected)
    },
  )

  it.for([
    ['the pack draws its own Nodes 2.0 version', hookDrawingOf(900), 800],
    ['the hook only uses colors the node already has', hookDrawingOf(0), 0],
    ['the hook draws nothing visible', null, 0],
  ] as const)(
    'does not flag a hook Nodes 2.0 skips when %s',
    ([, drawing, found]) => {
      expect(
        kinds(surveyed({ drawing }, { drawCalls: 0, drawingFound: found })),
      ).toEqual([])
    },
  )

  it('flags a control that responds on classic and does nothing on Nodes 2.0', () => {
    const [finding] = layoutFindings(
      surveyed(
        {},
        {},
        {
          classic: [probe({ changed: ['widget slider'], pixels: 300 })],
          nodes2: [probe()],
        },
      ),
    )

    expect(finding).toMatchObject({ kind: 'noResponse', widget: 'slider' })
  })

  it('names the popups a click opened', () => {
    const [finding] = layoutFindings(
      surveyed(
        {},
        {},
        {
          classic: [
            probe({ popup: true, popups: ['div role=menu "Copy Paste"'] }),
          ],
          nodes2: [probe()],
        },
      ),
    )

    expect(finding).toHaveProperty(
      'detail',
      expect.stringContaining('opened a popup (div role=menu "Copy Paste")'),
    )
  })

  it('flags a body click that changes different state on Nodes 2.0', () => {
    const at = { target: NODE_BODY, x: 0.2, y: 0.25 }
    const [finding] = layoutFindings(
      surveyed(
        {},
        {},
        {
          classic: [probe({ ...at, changed: ['property value', 'widget Xi'] })],
          nodes2: [probe({ ...at, changed: ['property value'] })],
        },
      ),
    )

    expect(finding).toMatchObject({ kind: 'differentResponse' })
    expect(finding).toHaveProperty(
      'detail',
      expect.stringContaining('20% across, 25% down'),
    )
  })

  it('compares a click on a DOM widget control with the click on the same control on Nodes 2.0', () => {
    const table = { target: 'metadata_preview', control: 'button "Table"' }
    const text = { target: 'metadata_preview', control: 'button "Text"' }
    const switchesTo = (view: string) => ({
      changed: ['property metadataView'],
      transitions: {
        'property metadataView': { before: 'null', after: `"${view}"` },
      },
    })
    const node = (nodes2Table: Partial<ProbeOutcome>) =>
      surveyed(
        {},
        {},
        {
          classic: [
            probe({ ...table, ...switchesTo('table') }),
            probe({ ...text, ...switchesTo('text') }),
          ],
          nodes2: [
            probe({ ...text, ...switchesTo('text') }),
            probe({ ...table, ...nodes2Table }),
          ],
        },
      )

    expect(layoutFindings(node(switchesTo('table')))).toEqual([])
    expect(layoutFindings(node({}))).toEqual([
      {
        kind: 'noResponse',
        widget: 'metadata_preview',
        detail:
          'click on button "Table": classic property metadataView: null → "table"; Nodes 2.0 nothing',
      },
    ])
  })
})
