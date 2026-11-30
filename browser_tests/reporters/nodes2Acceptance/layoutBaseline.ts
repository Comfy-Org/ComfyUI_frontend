import type {
  LayoutData,
  LayoutFinding,
  SurveyedNode
} from '@e2e/reporters/nodes2Acceptance/layout'
import {
  couldDetect,
  layoutFindings
} from '@e2e/reporters/nodes2Acceptance/layout'

export interface BaselineEntry {
  pack: string
  type: string
  kind: LayoutFinding['kind']
  status: 'broken' | 'by-design'
  summary: string
  ticket?: string | null
}

export type FindingStatus = 'new' | 'stillBroken' | 'byDesign'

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
  'differentResponse'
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
    typeof entry.summary === 'string'
  )
}

/** The baseline's entries, failing on any entry that is not a valid triage record. */
export function readBaseline(json: {
  entries: readonly unknown[]
}): BaselineEntry[] {
  const invalid = json.entries.filter((entry) => !isBaselineEntry(entry))
  if (invalid.length > 0)
    throw new Error(`Invalid baseline entries: ${JSON.stringify(invalid)}`)
  return json.entries.filter(isBaselineEntry)
}

const matches = (entry: BaselineEntry, pack: string, type: string) =>
  entry.pack === pack && entry.type === type

/** Each finding on one surveyed node, judged against the triaged baseline, plus the baseline breakages that no longer show and those this run could not measure. */
export function triageNode(
  pack: string,
  node: SurveyedNode,
  baseline: readonly BaselineEntry[]
): TriagedNode {
  const entries = baseline.filter((entry) => matches(entry, pack, node.type))
  const findings = layoutFindings(node).map((finding) => {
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
    (entry) => entry.status === 'broken' && !kinds.has(entry.kind)
  )
  return {
    pack,
    node,
    findings,
    fixed: absent.filter((entry) => couldDetect(entry.kind, node)),
    unmeasured: absent.filter((entry) => !couldDetect(entry.kind, node))
  }
}

const isOpen = ({ status }: { status: FindingStatus }) => status !== 'byDesign'

/** Whether a triaged node still has a problem: a new finding, or a known breakage that shows or could not be measured. */
export const hasOpenProblem = (triaged: TriagedNode) =>
  triaged.findings.some(isOpen) || triaged.unmeasured.length > 0

export interface SurveyTotals {
  packs: number
  surveyed: number
  typeCount: number
  newProblems: number
  stillBroken: number
  fixed: number
  unmeasured: number
  byDesign: number
  cloudUsers: number
  cloudUsersWithoutProblems: number
}

/** Survey totals, with each surveyed node weighted by how many Cloud users ran it. */
export function surveyTotals(
  packs: readonly LayoutData[],
  triaged: readonly TriagedNode[]
): SurveyTotals {
  const count = (status: FindingStatus) =>
    triaged.reduce(
      (sum, entry) =>
        sum + entry.findings.filter((item) => item.status === status).length,
      0
    )
  const users = (entries: readonly TriagedNode[]) =>
    entries.reduce((sum, entry) => sum + (entry.node.cloudUsers ?? 0), 0)
  return {
    packs: packs.length,
    surveyed: triaged.length,
    typeCount: packs.reduce(
      (sum, data) => sum + (data.typeCount ?? data.nodes.length),
      0
    ),
    newProblems: count('new'),
    stillBroken: count('stillBroken'),
    fixed: triaged.reduce((sum, entry) => sum + entry.fixed.length, 0),
    unmeasured: triaged.reduce(
      (sum, entry) => sum + entry.unmeasured.length,
      0
    ),
    byDesign: count('byDesign'),
    cloudUsers: users(triaged),
    cloudUsersWithoutProblems: users(
      triaged.filter((entry) => !hasOpenProblem(entry))
    )
  }
}
