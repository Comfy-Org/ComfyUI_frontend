import type {
  ProjectData,
  RecordedTest,
  Row,
} from '@e2e/reporters/nodes2Acceptance/report'
import {
  buildSection,
  failedInSetup,
  orderedSections,
  renderReport,
  summarizeError,
  summarizeMeasurement,
  totals,
} from '@e2e/reporters/nodes2Acceptance/report'
import { REQUIREMENTS } from '@e2e/reporters/nodes2Acceptance/requirements'
import { PACK_LOAD_STEP } from '@e2e/reporters/nodes2Acceptance/steps'
import { describe, expect, it } from 'vitest'

const ROW_HEIGHT_TEST = 'widget rows are 20 px tall'
const ROW_HEIGHT_REQUIREMENT = 'Widget row height is 20 px'
const MIN_WIDTH_TEST =
  'a node with widgets cannot be resized narrower than 210 px'
const MIN_WIDTH_REQUIREMENT = 'Minimum node width with widgets is 210 px'
const SLIDER_TEST =
  'Slider draws its knob and commits the dragged value on release'
const SLIDER_2D_TEST =
  'Slider 2D draws its knob and commits the dragged point on release'
const SLIDERS_REQUIREMENT = 'Slider and Slider 2D'
const DECIDED_TEST = 'a disabled number hides its value'
const DECIDED_REQUIREMENT = 'A disabled widget hides its value'

function recorded(overrides: Partial<RecordedTest>): RecordedTest {
  return {
    file: 'inputs.core.spec.ts',
    describe: 'Node input acceptance: classic',
    title: ROW_HEIGHT_TEST,
    renderer: 'classic',
    status: 'passed',
    error: '',
    measurements: [],
    ...overrides,
  }
}

function pair(
  classic: Partial<RecordedTest>,
  nodes2: Partial<RecordedTest>,
): RecordedTest[] {
  return [
    recorded({ ...classic, renderer: 'classic' }),
    recorded({
      describe: 'Node input acceptance: Nodes 2.0',
      title: classic.title ?? ROW_HEIGHT_TEST,
      ...nodes2,
      renderer: 'nodes2',
    }),
  ]
}

function rows(tests: RecordedTest[], project = 'nodes2-acceptance') {
  const data: ProjectData = {
    project,
    commit: 'abc',
    finishedAt: '2026-11-20T00:00:00Z',
    tests,
  }
  return buildSection(data).rows
}

const rowNamed = (all: Row[], text: string) =>
  all.find((row) => row.description === text)!

describe('buildSection', () => {
  it('has one row per document requirement the team holds Nodes 2.0 to, in document order', () => {
    const texts = rows([]).map((row) => row.description)

    expect(texts).toEqual(
      REQUIREMENTS['nodes2-acceptance']
        .filter((requirement) => !requirement.decision)
        .map((requirement) => requirement.text),
    )
  })

  it('leaves a criterion the team decided against out of the rows, without listing its test under Other tests', () => {
    const section = buildSection({
      project: 'nodes2-acceptance',
      commit: 'abc',
      finishedAt: '',
      tests: pair({ title: DECIDED_TEST }, { status: 'failed' }),
    })

    expect(section.rows.map((row) => row.description)).not.toContain(
      DECIDED_REQUIREMENT,
    )
    expect(section.rows.map((row) => row.description)).not.toContain(
      DECIDED_TEST,
    )
    expect(section.leftOut).toContainEqual(
      expect.objectContaining({ description: DECIDED_REQUIREMENT }),
    )
  })

  it.for([
    ['passes on both renderers', 'passed', 'passed', 'pass', 'pass'],
    ['fails only on Nodes 2.0', 'passed', 'failed', 'pass', 'fail'],
    [
      'is a test failure when Litegraph fails',
      'failed',
      'failed',
      'fail',
      'testFailed',
    ],
    [
      'is a test failure when Nodes 2.0 times out',
      'passed',
      'timedOut',
      'pass',
      'testFailed',
    ],
  ] as const)(
    'a requirement that %s',
    ([, classicStatus, nodes2Status, litegraph, nodes2]) => {
      const row = rowNamed(
        rows(pair({ status: classicStatus }, { status: nodes2Status })),
        ROW_HEIGHT_REQUIREMENT,
      )

      expect(row.litegraph).toBe(litegraph)
      expect(row.nodes2).toBe(nodes2)
    },
  )

  it('accepts a Nodes 2.0 result without a Litegraph control when the required value is a LiteGraph constant', () => {
    const row = rowNamed(
      rows([recorded({ renderer: 'nodes2', status: 'passed' })]),
      ROW_HEIGHT_REQUIREMENT,
    )

    expect(row).toMatchObject({ litegraph: 'none', nodes2: 'pass' })
  })

  const SETUP_ERROR = 'Failed to setup settings: Internal Server Error'
  const LORA_TEST = 'LoRA Stacker shows as many LoRA rows as lora_count'
  const SEED_TEST = 'KSampler (Efficient) seed button sets the seed to -1'
  const LORA_REQUIREMENT = 'LoRA Stacker row hiding; seed button'
  const packPair = (title: string, nodes2: Partial<RecordedTest>) =>
    pair({ title, file: 'packs.efficiency.spec.ts' }, nodes2)

  it.for([
    ['passes', { status: 'passed' }, 'pass'],
    [
      'fails in the test',
      { status: 'failed', error: 'Expected: 20', failedInSetup: false },
      'fail',
    ],
    [
      'fails in setup',
      { status: 'failed', error: SETUP_ERROR, failedInSetup: true },
      'testFailed',
    ],
  ] as const)(
    'judges a Nodes 2.0 result checked against a LiteGraph constant when it %s',
    ([, run, nodes2]) => {
      const row = rowNamed(
        rows([recorded({ renderer: 'nodes2', ...run })]),
        ROW_HEIGHT_REQUIREMENT,
      )

      expect(row.nodes2).toBe(nodes2)
    },
  )

  it.for([
    { order: 'before', attempts: ['setup', 'test'] },
    { order: 'after', attempts: ['test', 'setup'] },
  ] as const)(
    'fails a row on its test failure when a setup failure retried $order it',
    ({ attempts }) => {
      const setupFailure = recorded({
        renderer: 'nodes2',
        status: 'failed',
        error: SETUP_ERROR,
        failedInSetup: true,
      })
      const testFailure = recorded({
        renderer: 'nodes2',
        status: 'failed',
        error: 'Expected: 20',
        failedInSetup: false,
      })
      const failures = { setup: setupFailure, test: testFailure }
      const row = rowNamed(
        rows(attempts.map((kind) => failures[kind])),
        ROW_HEIGHT_REQUIREMENT,
      )

      expect(row).toMatchObject({ nodes2: 'fail' })
      expect(row.result).toContain('Expected: 20')
    },
  )

  it.for([
    ['fails in setup', SETUP_ERROR, true, 'testFailed'],
    [
      'throws in the test itself',
      'Error: the node shows no preview image of the sent file',
      false,
      'fail',
    ],
  ] as const)(
    'judges a row with a Litegraph control whose Nodes 2.0 test %s',
    ([, error, failedInSetup, nodes2]) => {
      const row = rowNamed(
        rows(
          pair(
            { title: MIN_WIDTH_TEST },
            { status: 'failed', error, failedInSetup },
          ),
        ),
        MIN_WIDTH_REQUIREMENT,
      )

      expect(row).toMatchObject({ litegraph: 'pass', nodes2 })
      expect(row.result).toContain(error)
    },
  )

  it('fails a row when one of its tests fails in the test and another in setup', () => {
    const row = rowNamed(
      rows(
        [
          ...packPair(LORA_TEST, {
            status: 'failed',
            error: 'Expected: 3',
            failedInSetup: false,
          }),
          ...packPair(SEED_TEST, {
            status: 'failed',
            error: SETUP_ERROR,
            failedInSetup: true,
          }),
        ],
        'nodes2-acceptance-packs',
      ),
      LORA_REQUIREMENT,
    )

    expect(row.nodes2).toBe('fail')
    expect(row.result).toContain('Expected: 3')
  })

  it('names the test that failed in setup on a row with several tests', () => {
    const row = rowNamed(
      rows(
        [
          ...packPair(LORA_TEST, {}),
          ...packPair(SEED_TEST, {
            status: 'failed',
            error: SETUP_ERROR,
            failedInSetup: true,
          }),
        ],
        'nodes2-acceptance-packs',
      ),
      LORA_REQUIREMENT,
    )

    expect(row).toMatchObject({
      nodes2: 'testFailed',
      result: `${SEED_TEST}: Test failed in a fixture or hook, not in the test itself: ${SETUP_ERROR}`,
    })
  })

  const TIMEOUT = 'Test timeout of 30000ms exceeded.'

  it('fails a row on another test failure when one of its tests timed out', () => {
    const row = rowNamed(
      rows(
        [
          ...packPair(LORA_TEST, {
            status: 'failed',
            error: 'Expected: 3',
            failedInSetup: false,
          }),
          ...packPair(SEED_TEST, { status: 'timedOut', error: TIMEOUT }),
        ],
        'nodes2-acceptance-packs',
      ),
      LORA_REQUIREMENT,
    )

    expect(row.nodes2).toBe('fail')
    expect(row.result).toContain(`${LORA_TEST}: Expected: 3`)
    expect(row.result).toContain(`${SEED_TEST}: ${TIMEOUT}`)
  })

  it('shows the status of a failing test that left no error text', () => {
    const row = rowNamed(
      rows(
        [
          ...packPair(LORA_TEST, {
            status: 'failed',
            error: 'Expected: 3',
            failedInSetup: false,
          }),
          ...packPair(SEED_TEST, { status: 'interrupted' }),
        ],
        'nodes2-acceptance-packs',
      ),
      LORA_REQUIREMENT,
    )

    expect(row.result).toContain(`${SEED_TEST}: interrupted`)
  })

  it('names the test that timed out when no other test in the row failed', () => {
    const row = rowNamed(
      rows(
        [
          ...packPair(LORA_TEST, {}),
          ...packPair(SEED_TEST, { status: 'timedOut', error: TIMEOUT }),
        ],
        'nodes2-acceptance-packs',
      ),
      LORA_REQUIREMENT,
    )

    expect(row).toMatchObject({
      nodes2: 'testFailed',
      result: `${SEED_TEST}: Test timedOut before reaching a result`,
    })
  })

  const nodes2Attempt = (attempt: Partial<RecordedTest>) =>
    recorded({
      title: SLIDER_TEST,
      describe: 'Node input acceptance: Nodes 2.0',
      renderer: 'nodes2',
      ...attempt,
    })
  const IN_TEST_FAILURE = {
    status: 'failed',
    error: 'Expected: 1',
    failedInSetup: false,
  } as const
  const SETUP_FAILURE = {
    status: 'failed',
    error: SETUP_ERROR,
    failedInSetup: true,
  } as const

  const SLIDER_2D_PASSES = pair({ title: SLIDER_2D_TEST }, {})
  const sliderControl = (attempt: Partial<RecordedTest> = {}) =>
    recorded({ title: SLIDER_TEST, ...attempt })

  it.for([
    [
      'times out',
      true,
      [
        sliderControl(),
        nodes2Attempt({ status: 'timedOut' }),
        ...SLIDER_2D_PASSES,
      ],
    ],
    [
      'fails in setup',
      true,
      [sliderControl(), nodes2Attempt(SETUP_FAILURE), ...SLIDER_2D_PASSES],
    ],
    [
      'times out on one retry and fails on the next',
      true,
      [
        sliderControl(),
        nodes2Attempt({ status: 'timedOut', error: TIMEOUT }),
        nodes2Attempt(IN_TEST_FAILURE),
        ...SLIDER_2D_PASSES,
      ],
    ],
    [
      'times out on one retry and passes on the next',
      true,
      [
        sliderControl(),
        nodes2Attempt({ status: 'timedOut', error: TIMEOUT }),
        nodes2Attempt({}),
        ...SLIDER_2D_PASSES,
      ],
    ],
    [
      'passes behind a Litegraph control that timed out',
      true,
      [
        sliderControl({ status: 'timedOut', error: TIMEOUT }),
        nodes2Attempt({}),
        ...SLIDER_2D_PASSES,
      ],
    ],
    [
      'fails in the test on one retry and passes on the next',
      false,
      [
        sliderControl(),
        nodes2Attempt(IN_TEST_FAILURE),
        nodes2Attempt({}),
        ...SLIDER_2D_PASSES,
      ],
    ],
    [
      'fails in setup on one retry and passes on the next',
      true,
      [
        sliderControl(),
        nodes2Attempt(SETUP_FAILURE),
        nodes2Attempt({}),
        ...SLIDER_2D_PASSES,
      ],
    ],
    [
      'is cut off on one retry and passes on the next',
      true,
      [
        sliderControl(),
        nodes2Attempt({ status: 'interrupted' }),
        nodes2Attempt({}),
        ...SLIDER_2D_PASSES,
      ],
    ],
    [
      'passes behind a Litegraph control that fails in the test on one retry and passes on the next',
      false,
      [
        sliderControl({ status: 'failed', error: 'Expected: 1' }),
        sliderControl(),
        nodes2Attempt({}),
        ...SLIDER_2D_PASSES,
      ],
    ],
    ['has no Nodes 2.0 result', false, [sliderControl(), ...SLIDER_2D_PASSES]],
    [
      'times out beside a test with no Nodes 2.0 result',
      false,
      [
        sliderControl(),
        nodes2Attempt({ status: 'timedOut', error: TIMEOUT }),
        recorded({ title: SLIDER_2D_TEST }),
      ],
    ],
    [
      'passes behind a Litegraph control that failed in the test and timed out',
      false,
      [
        sliderControl({ status: 'failed', error: 'Expected: 1' }),
        sliderControl({ status: 'timedOut', error: TIMEOUT }),
        nodes2Attempt({}),
        ...SLIDER_2D_PASSES,
      ],
    ],
  ] as const)(
    'marks a test failure on a row whose test %s as coming only from timeouts or setup: %s',
    ([, noVerdict, runs]) => {
      const row = rowNamed(
        rows([...runs], 'nodes2-acceptance-packs'),
        SLIDERS_REQUIREMENT,
      )

      expect(row.nodes2).toBe('testFailed')
      expect(Boolean(row.noVerdict)).toBe(noVerdict)
    },
  )

  it('judges a row without its compatibility-pack stand-in checks when they did not run', () => {
    const tests = [
      'Image Adjuster hides its original inputs',
      'Image Adjuster shows its adjusted output as the node preview',
    ].flatMap((title) => pair({ title, file: 'packs.fillNodes.spec.ts' }, {}))

    const row = rowNamed(
      rows(tests, 'nodes2-acceptance-packs'),
      'Image Adjuster preview',
    )

    expect(row).toMatchObject({ litegraph: 'pass', nodes2: 'pass' })
  })

  it('judges a row on its compatibility-pack stand-in checks when they ran', () => {
    const standIn =
      'each adjuster shows the image it made, not the last one that ran'
    const tests = [
      'Image Adjuster hides its original inputs',
      'Image Adjuster shows its adjusted output as the node preview',
      standIn,
      'preview listeners live only while an adjuster is in the graph',
      'the Hue slider sets the hidden hue input and Reset clears every input',
    ].flatMap((title) =>
      pair(
        { title, file: 'packs.fillNodes.spec.ts' },
        title === standIn ? { status: 'failed', error: 'shows the last' } : {},
      ),
    )

    const row = rowNamed(
      rows(tests, 'nodes2-acceptance-packs'),
      'Image Adjuster preview',
    )

    expect(row).toMatchObject({ nodes2: 'fail' })
  })

  it('is a test failure when repeated runs disagree', () => {
    const row = rowNamed(
      rows([
        ...pair({}, { status: 'failed' }),
        ...pair({}, { status: 'passed' }),
      ]),
      ROW_HEIGHT_REQUIREMENT,
    )

    expect(row.nodes2).toBe('testFailed')
    expect(row.result).toContain('inconsistent')
  })

  it.for([
    ['classic only', 'classic', 'passed', 'pass', 'testFailed'],
    ['failed classic only', 'classic', 'failed', 'fail', 'testFailed'],
    ['Nodes 2.0 only', 'nodes2', 'passed', 'none', 'testFailed'],
    ['failed Nodes 2.0 only', 'nodes2', 'failed', 'none', 'testFailed'],
    ['single-session comparison passes', 'both', 'passed', 'none', 'pass'],
    ['single-session comparison fails', 'both', 'failed', 'none', 'fail'],
  ] as const)(
    'requires complete evidence: %s',
    ([, renderer, status, litegraph, nodes2]) => {
      const row = rowNamed(
        rows([recorded({ title: MIN_WIDTH_TEST, renderer, status })]),
        MIN_WIDTH_REQUIREMENT,
      )

      expect(row).toMatchObject({ litegraph, nodes2 })
    },
  )

  it.for([
    ['no results', [], 'none', 'notTested'],
    ['one pair passes', pair({ title: SLIDER_TEST }, {}), 'pass', 'testFailed'],
    [
      'one pair fails',
      pair({ title: SLIDER_TEST }, { status: 'failed' }),
      'pass',
      'testFailed',
    ],
    [
      'a sibling has only a passing control',
      [
        ...pair({ title: SLIDER_TEST }, {}),
        recorded({ title: SLIDER_2D_TEST }),
      ],
      'pass',
      'testFailed',
    ],
    [
      'a sibling has only a failed control',
      [
        ...pair({ title: SLIDER_TEST }, {}),
        recorded({ title: SLIDER_2D_TEST, status: 'failed' }),
      ],
      'fail',
      'testFailed',
    ],
    [
      'a sibling lacks its control',
      [
        ...pair({ title: SLIDER_TEST }, {}),
        recorded({ title: SLIDER_2D_TEST, renderer: 'nodes2' }),
      ],
      'pass',
      'testFailed',
    ],
    [
      'both pairs pass',
      [
        ...pair({ title: SLIDER_TEST }, {}),
        ...pair({ title: SLIDER_2D_TEST }, {}),
      ],
      'pass',
      'pass',
    ],
    [
      'a sibling is a single-session comparison',
      [
        ...pair({ title: SLIDER_TEST }, {}),
        recorded({ title: SLIDER_2D_TEST, renderer: 'both' }),
      ],
      'pass',
      'pass',
    ],
  ] as const)(
    'requires every referenced test: %s',
    ([, runs, litegraph, nodes2]) => {
      const row = rowNamed(
        rows([...runs], 'nodes2-acceptance-packs'),
        SLIDERS_REQUIREMENT,
      )

      expect(row).toMatchObject({ litegraph, nodes2 })
    },
  )

  it.for([
    { status: 'passed', measurements: [], expected: 'testFailed' },
    { status: 'failed', measurements: [], expected: 'testFailed' },
    {
      status: 'failed',
      measurements: [
        '{"scenario":"load","heap":{"classic":{"median":10},"nodes2":{"median":20},"ratio":2}}',
      ],
      expected: 'fail',
    },
    {
      status: 'passed',
      measurements: [
        '{"scenario":"load","heap":{"classic":{"median":10},"nodes2":{"median":12},"ratio":1.2}}',
      ],
      expected: 'pass',
    },
  ])(
    'requires completed ratio measurements: $status / $expected',
    ({ status, measurements, expected }) => {
      const row = rowNamed(
        rows(
          [
            recorded({
              file: 'performance.ratios.spec.ts',
              title:
                'loading reaches interactive within 1.5x classic time and heap',
              describe: '1000 nodes',
              renderer: 'both',
              status,
              measurements,
              error: 'classic must not mount Vue nodes',
            }),
          ],
          'nodes2-acceptance-perf',
        ),
        'Load at 1,000 nodes: time to interactive and heap within 1.5× classic',
      )
      expect(row.nodes2).toBe(expected)
    },
  )

  it('treats a frame-time test that failed before measuring as no result', () => {
    const frames = (renderer: string) => ({
      file: 'performance.frames.spec.ts',
      describe: `Performance acceptance: ${renderer} 1000 nodes`,
      title: 'panning at working zoom keeps p95 frame time within 33 ms',
    })
    const load =
      '{"load":{"timeToInteractiveMs":900,"heapMB":120,"vueNodeElements":0}}'
    const row = rowNamed(
      rows(
        pair(
          {
            ...frames('classic'),
            measurements: [load, '{"scenario":"pan-working","p95":20}'],
          },
          {
            ...frames('Nodes 2.0'),
            measurements: [load],
            status: 'failed',
            error: 'The gesture produced no measurable frames',
          },
        ),
        'nodes2-acceptance-perf',
      ),
      'Pan at working zoom: p95 ≤ 33 ms at 1,000 nodes',
    )

    expect(row).toMatchObject({
      nodes2: 'testFailed',
      result:
        'Comparison did not complete: The gesture produced no measurable frames',
    })
  })

  it('shows the failure detail as the result', () => {
    const row = rowNamed(
      rows(pair({}, { status: 'failed', error: 'Expected: 20; Received: 24' })),
      ROW_HEIGHT_REQUIREMENT,
    )

    expect(row.result).toBe('Expected: 20; Received: 24')
  })

  it('marks requirements without a result as not tested, with the reason', () => {
    const all = rows([])

    expect(rowNamed(all, ROW_HEIGHT_REQUIREMENT).nodes2).toBe('notTested')
    expect(rowNamed(all, 'Double-click window is 300 ms').result).toContain(
      'timing',
    )
  })

  it('shows a test that no requirement maps to under Other tests', () => {
    const all = rows(pair({ title: 'an extra check' }, {}))

    expect(all.at(-1)).toMatchObject({
      group: 'Other tests',
      description: 'an extra check',
      nodes2: 'pass',
    })
  })

  it('reports a single-session perf ratio with measurements and no Litegraph column', () => {
    const row = rowNamed(
      rows(
        [
          recorded({
            file: 'performance.ratios.spec.ts',
            describe:
              'Performance acceptance: Nodes 2.0 against classic › 1000 nodes',
            title:
              'loading reaches interactive within 1.5x classic time and heap',
            renderer: 'both',
            status: 'failed',
            measurements: [
              JSON.stringify({
                scenario: 'load',
                heap: {
                  classic: { median: 65 },
                  nodes2: { median: 640 },
                  ratio: 9.846,
                },
              }),
            ],
          }),
        ],
        'nodes2-acceptance-perf',
      ),
      'Load at 1,000 nodes: time to interactive and heap within 1.5× classic',
    )

    expect(row).toMatchObject({
      litegraph: 'none',
      nodes2: 'fail',
      result: 'heap: Litegraph 65, Nodes 2.0 640 (9.85×)',
    })
  })
})

describe('orderedSections', () => {
  it('retains build and time while excluding incompatible historical evidence from totals', () => {
    const sections = orderedSections(
      [
        {
          project: 'nodes2-acceptance',
          commit: 'current',
          finishedAt: '2026-11-26T12:00:00Z',
          tests: pair({}, {}),
        },
        {
          project: 'nodes2-acceptance-packs',
          commit: 'old',
          finishedAt: '2026-11-20T12:00:00Z',
          tests: [
            recorded({ title: 'historical pack result', renderer: 'both' }),
          ],
        },
      ],
      'current',
    )
    const html = renderReport(sections, ['current', 'old'], 'now')
    expect(sections[1].rows.every((row) => row.nodes2 === 'notTested')).toBe(
      true,
    )
    expect(sections[2]).toMatchObject({
      commit: 'old',
      finishedAt: '2026-11-20T12:00:00Z',
      historical: true,
    })
    expect(html).toContain(
      'Historical evidence — excluded from current totals. Frontend old · finished 2026-11-20T12:00:00Z',
    )
    expect(html).toContain('Nodes 2.0: <span class="pass">✅ 1 passed</span>')
    expect(html).not.toContain(
      'Nodes 2.0: <span class="pass">✅ 2 passed</span>',
    )
  })
  it('shows the run mode beside the build', () => {
    const [section] = orderedSections([
      {
        project: 'nodes2-acceptance',
        commit: 'abc',
        mode: 'Run A',
        finishedAt: '2026-11-26T12:00:00Z',
        tests: pair({}, {}),
      },
    ])

    expect(renderReport([section], ['abc'], 'now')).toContain(
      'Frontend abc (Run A: ComfyCompatibilityNodes stand-ins) · finished 2026-11-26T12:00:00Z',
    )
  })
  it('includes every section, even one with no data', () => {
    const sections = orderedSections([])

    expect(sections.map((section) => section.title)).toEqual([
      'Node inputs',
      'Popular node packs',
      'Performance',
    ])
    expect(
      sections.every((section) =>
        section.rows.every((row) => row.nodes2 === 'notTested'),
      ),
    ).toBe(true)
  })
})

describe('failedInSetup', () => {
  it.for([
    [
      'a fixture error',
      true,
      [
        {
          category: 'hook',
          error: {},
          steps: [{ category: 'fixture', error: {} }],
        },
      ],
    ],
    [
      'a failed expect inside a fixture',
      false,
      [
        {
          category: 'hook',
          error: {},
          steps: [
            {
              category: 'fixture',
              error: {},
              steps: [{ category: 'expect', error: {} }],
            },
          ],
        },
      ],
    ],
    [
      'an expect error after setup',
      false,
      [{ category: 'hook' }, { category: 'expect', error: {} }],
    ],
    ['a throw in the test body', false, [{ category: 'hook' }]],
    [
      'a failed expect inside the pack-load step',
      true,
      [
        {
          category: 'hook',
          error: {},
          steps: [
            {
              category: 'test.step',
              title: PACK_LOAD_STEP,
              error: {},
              steps: [{ category: 'expect', error: {} }],
            },
          ],
        },
      ],
    ],
    [
      'a teardown error after a failed expect',
      false,
      [
        { category: 'hook' },
        { category: 'expect', error: {} },
        { category: 'hook', error: {} },
      ],
    ],
    [
      'a teardown error after a passing body',
      true,
      [{ category: 'hook' }, { category: 'hook', error: {} }],
    ],
  ] as const)('reads %s as failing in setup: %s', ([, expected, steps]) => {
    expect(failedInSetup(steps)).toBe(expected)
  })
})

describe('summarizeError', () => {
  it('keeps the assertion label with expected and received values', () => {
    expect(
      summarizeError(
        'Error: row height\n\nexpect(received).toBeCloseTo(expected)\n\nExpected: 20\nReceived: 24\n',
      ),
    ).toBe('row height; Expected: 20; Received: 24')
  })
})

describe('summarizeMeasurement', () => {
  it('returns unparseable input unchanged', () => {
    expect(summarizeMeasurement('not json')).toBe('not json')
  })

  it('shows a latency at its timing floor as at most the floor, with the note', () => {
    const latency = {
      classic: { median: 16 },
      nodes2: { median: 120 },
      ratio: 7.5,
      floor: 16,
      note: 'keys measured: Litegraph 2; Nodes 2.0 14',
    }

    expect(
      summarizeMeasurement(JSON.stringify({ scenario: 'typing', latency })),
    ).toBe(
      'latency: Litegraph ≤16, Nodes 2.0 120 (7.50×); keys measured: Litegraph 2; Nodes 2.0 14',
    )
  })
})

describe('renderReport', () => {
  it('totals each status for the whole run', () => {
    const sections = orderedSections([])
    const overall = totals(sections.flatMap((section) => section.rows))

    expect(overall.notTested).toBe(overall.total)
    const html = renderReport(sections, ['abc'], 'now')
    expect(html).toContain(`Entire test: ${overall.total} requirements`)
    expect(html).toContain(
      'href="https://app.notion.com/p/41d6d73d365081dd807ff7e3623109a8"',
    )
  })

  it('lists the criteria the team decided against after the totals', () => {
    const html = renderReport(orderedSections([]), ['abc'], 'now')
    const leftOut = html.slice(html.indexOf('Left out by team decision'))

    expect(html.indexOf('<h2>Totals</h2>')).toBeLessThan(
      html.indexOf('Left out by team decision'),
    )
    expect(leftOut).toContain(DECIDED_REQUIREMENT)
    expect(leftOut).toContain('Marked SKIP')
  })
})
