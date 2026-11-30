import type {
  HookDrawing,
  NodeMeasure,
  ProbeOutcome,
  SurveyedNode,
  WidgetMeasure
} from '@e2e/reporters/nodes2Acceptance/layout'

export function widget(overrides: Partial<WidgetMeasure> = {}): WidgetMeasure {
  return {
    name: 'slider',
    type: 'custom',
    custom: true,
    shownInOwner: false,
    coveredBy: null,
    visible: true,
    reachable: true,
    rect: { x: 0, y: 40, width: 200, height: 20 },
    clippedPixels: 0,
    ...overrides
  }
}

export function measure(overrides: Partial<NodeMeasure> = {}): NodeMeasure {
  return {
    rendered: true,
    rect: { x: 0, y: 0, width: 200, height: 100 },
    widgets: [widget()],
    overflow: 0,
    drawing: null,
    drawingFound: null,
    drawCalls: null,
    bodyInteractive: false,
    errors: [],
    image: 'layout/img/pack/0.classic.png',
    ...overrides
  }
}

export function hookDrawingOf(distinctPixels: number): HookDrawing {
  return {
    pixels: Math.max(distinctPixels, 500),
    distinctPixels,
    colours: [0xf00],
    box: { x: 180, y: -24, width: 16, height: 16 },
    nodeSize: { width: 200, height: 100 }
  }
}

export function probe(overrides: Partial<ProbeOutcome> = {}): ProbeOutcome {
  return {
    target: 'slider',
    x: 0.5,
    y: 0.5,
    changed: [],
    popup: false,
    pixels: 0,
    ...overrides
  }
}

export function surveyed(
  classic: Partial<NodeMeasure> = {},
  nodes2: Partial<NodeMeasure> = {},
  probes: Partial<SurveyedNode['probes']> = {}
): SurveyedNode {
  return {
    type: 'Pack Node',
    classic: measure(classic),
    nodes2: measure({ image: 'layout/img/pack/0.nodes2.png', ...nodes2 }),
    probes: { classic: [], nodes2: [], ...probes }
  }
}
