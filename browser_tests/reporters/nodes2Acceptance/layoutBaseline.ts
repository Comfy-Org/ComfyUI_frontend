import type {
  LayoutData,
  LayoutFinding,
  SurveyedNode,
} from '@e2e/reporters/nodes2Acceptance/layout'
import {
  couldDetect,
  layoutFindings,
} from '@e2e/reporters/nodes2Acceptance/layout'
import { isPunted } from '@e2e/reporters/nodes2Acceptance/requirements'
import type { Punted } from '@e2e/reporters/nodes2Acceptance/requirements'
import type { RunMode } from '@e2e/reporters/nodes2Acceptance/runMode'

export interface BaselineEntry {
  pack: string
  type: string
  kind: LayoutFinding['kind']
  status: 'broken' | 'by-design'
  summary: string
  ticket?: string | null
  punted?: Punted
  causes?: string[]
}

export type FindingStatus = 'new' | 'stillBroken' | 'byDesign' | 'unavailable'

const UNAVAILABLE_KINDS: ReadonlySet<LayoutFinding['kind']> = new Set([
  'classicUnavailable',
  'comparisonUnavailable',
])

export interface TriagedNode {
  pack: string
  node: SurveyedNode
  findings: {
    finding: LayoutFinding
    status: FindingStatus
    entry?: BaselineEntry
  }[]
  fixed: BaselineEntry[]
  unmeasured: BaselineEntry[]
}

const FINDING_KINDS: ReadonlySet<string> = new Set<LayoutFinding['kind']>([
  'notRendered',
  'tooBig',
  'tooSmall',
  'hidden',
  'covered',
  'clipped',
  'overflow',
  'drawingMissing',
  'error',
  'noResponse',
  'differentResponse',
])

function isBaselineEntry(value: unknown): value is BaselineEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.pack === 'string' &&
    typeof entry.type === 'string' &&
    typeof entry.kind === 'string' &&
    FINDING_KINDS.has(entry.kind) &&
    (entry.status === 'broken' || entry.status === 'by-design') &&
    typeof entry.summary === 'string' &&
    (entry.punted === undefined || isPunted(entry.punted)) &&
    (entry.causes === undefined ||
      (Array.isArray(entry.causes) &&
        entry.causes.every((code) => typeof code === 'string')))
  )
}

export function readBaseline(json: {
  entries: readonly unknown[]
}): BaselineEntry[] {
  const invalid = json.entries.filter((entry) => !isBaselineEntry(entry))
  if (invalid.length > 0)
    throw new Error(`Invalid baseline entries: ${JSON.stringify(invalid)}`)
  return json.entries.filter(isBaselineEntry)
}

/** The type ComfyCompatibilityNodes gives the stand-in it registers for a node. */
export const STAND_IN_TYPE = / \(Compat\)$/

/** The entries that apply to a layout run: a stand-in's apply only to a pack surveyed in Run A, where Nodes 2.0 measures the stand-in. */
export const baselineForRun = (
  baseline: BaselineEntry[],
  modeOf: (pack: string) => RunMode | undefined,
) =>
  baseline.filter(
    (entry) =>
      modeOf(entry.pack) === 'Run A' || !STAND_IN_TYPE.test(entry.type),
  )

/** Whether a baseline entry is about this surveyed node, under its own type or its Nodes 2.0 stand-in's. */
export const entryMatches = (
  entry: BaselineEntry,
  pack: string,
  { type, nodes2Type }: SurveyedNode,
) => entry.pack === pack && (entry.type === type || entry.type === nodes2Type)

export function triageNode(
  pack: string,
  node: SurveyedNode,
  baseline: readonly BaselineEntry[],
): TriagedNode {
  const entries = baseline.filter((entry) => entryMatches(entry, pack, node))
  const findings = layoutFindings(node).map((finding) => {
    if (UNAVAILABLE_KINDS.has(finding.kind))
      return { finding, status: 'unavailable' as const }
    const entry = entries.find((candidate) => candidate.kind === finding.kind)
    const status: FindingStatus = !entry
      ? 'new'
      : entry.status === 'broken'
        ? 'stillBroken'
        : 'byDesign'
    return { finding, status, entry }
  })
  const kinds = new Set(findings.map(({ finding }) => finding.kind))
  const absent = entries.filter(
    (entry) => entry.status === 'broken' && !kinds.has(entry.kind),
  )
  return {
    pack,
    node,
    findings,
    fixed: absent.filter((entry) => couldDetect(entry.kind, node)),
    unmeasured: absent.filter((entry) => !couldDetect(entry.kind, node)),
  }
}

const isOpen = ({ status }: { status: FindingStatus }) =>
  status === 'new' || status === 'stillBroken'

export const hasOpenProblem = (triaged: TriagedNode) =>
  triaged.findings.some(isOpen) || triaged.unmeasured.length > 0

const classicRendered = ({ classic }: SurveyedNode) =>
  Boolean(classic.rendered && classic.rect)

const isMeasuredPair = (node: SurveyedNode) =>
  classicRendered(node) && Boolean(node.nodes2.rendered && node.nodes2.rect)

export interface SurveyTotals {
  packs: number
  surveyed: number
  typeCount: number
  newProblems: number
  stillBroken: number
  fixed: number
  unmeasured: number
  byDesign: number
  measuredPairs: number
  classicUnavailable: number
  unavailableComparisons: number
  cloudUsers: number
  cloudUsersWithoutProblems: number
}

export function surveyTotals(
  packs: readonly LayoutData[],
  triaged: readonly TriagedNode[],
): SurveyTotals {
  const count = (status: FindingStatus) =>
    triaged.reduce(
      (sum, entry) =>
        sum + entry.findings.filter((item) => item.status === status).length,
      0,
    )
  const users = (entries: readonly TriagedNode[]) =>
    entries.reduce((sum, entry) => sum + (entry.node.cloudUsers ?? 0), 0)
  const comparable = triaged.filter(({ node }) => classicRendered(node))
  return {
    packs: packs.length,
    surveyed: triaged.length,
    typeCount: packs.reduce(
      (sum, data) => sum + (data.typeCount ?? data.nodes.length),
      0,
    ),
    newProblems: count('new'),
    stillBroken: count('stillBroken'),
    fixed: triaged.reduce((sum, entry) => sum + entry.fixed.length, 0),
    unmeasured: triaged.reduce(
      (sum, entry) => sum + entry.unmeasured.length,
      0,
    ),
    byDesign: count('byDesign'),
    measuredPairs: triaged.filter(({ node }) => isMeasuredPair(node)).length,
    classicUnavailable: triaged.length - comparable.length,
    unavailableComparisons: count('unavailable'),
    cloudUsers: users(comparable),
    cloudUsersWithoutProblems: users(
      comparable.filter((entry) => !hasOpenProblem(entry)),
    ),
  }
}
