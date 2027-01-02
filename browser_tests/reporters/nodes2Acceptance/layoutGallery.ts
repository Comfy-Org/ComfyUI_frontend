import type { LayoutData } from '@e2e/reporters/nodes2Acceptance/layout'
import {
  findingText,
  surveyedTypeLabel,
} from '@e2e/reporters/nodes2Acceptance/layout'
import type {
  BaselineEntry,
  FindingStatus,
  TriagedNode,
} from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import {
  hasOpenProblem,
  surveyTotals,
  triageNode,
} from '@e2e/reporters/nodes2Acceptance/layoutBaseline'

const STATUS_LABELS: Record<FindingStatus, string> = {
  new: 'New, needs triage',
  stillBroken: 'Still broken',
  byDesign: 'By design',
  unavailable: 'Could not compare',
}

const escapeHtml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const percent = (part: number, whole: number) =>
  whole === 0 ? 'n/a' : `${Math.round((part / whole) * 1000) / 10}%`

function imageCell(image: string | null) {
  return image
    ? `<td><img src="${escapeHtml(image)}" alt=""></td>`
    : '<td>no image</td>'
}

function findingItem({
  finding,
  status,
  entry,
}: TriagedNode['findings'][number]) {
  const ticket = entry?.ticket ? ` (${escapeHtml(entry.ticket)})` : ''
  return `<li><b>${STATUS_LABELS[status]}${ticket}:</b> ${escapeHtml(findingText(finding))}</li>`
}

function nodeRow(triaged: TriagedNode) {
  const { node } = triaged
  const users = node.cloudUsers ? ` · ${node.cloudUsers} Cloud users` : ''
  const why = node.reasons?.length
    ? ` · ${escapeHtml(node.reasons.join(', '))}`
    : ''
  const items = triaged.findings
    .filter(({ status }) => status !== 'byDesign')
    .map(findingItem)
    .join('')
  return `<tr><td><b>${escapeHtml(triaged.pack)} · ${escapeHtml(surveyedTypeLabel(node))}</b><br><small>${users}${why}</small><ul>${items}</ul></td>${imageCell(node.classic.image)}${imageCell(node.nodes2.image)}</tr>`
}

function nodeTable(title: string, rows: TriagedNode[]) {
  if (rows.length === 0) return ''
  const sorted = rows.toSorted(
    (a, b) => (b.node.cloudUsers ?? 0) - (a.node.cloudUsers ?? 0),
  )
  return `<h2>${escapeHtml(title)} (${rows.length})</h2><table><tr><th>Node</th><th>Litegraph</th><th>Nodes 2.0</th></tr>${sorted.map(nodeRow).join('')}</table>`
}

function baselineList(title: string, entries: BaselineEntry[]) {
  if (entries.length === 0) return ''
  const items = entries
    .map(
      (entry) =>
        `<li>${escapeHtml(entry.pack)} · ${escapeHtml(entry.type)}: ${escapeHtml(entry.summary)}${entry.ticket ? ` (${escapeHtml(entry.ticket)})` : ''}</li>`,
    )
    .join('')
  return `<h2>${escapeHtml(title)} (${entries.length})</h2><ul>${items}</ul>`
}

function packTable(packs: LayoutData[], triaged: TriagedNode[]) {
  const rows = packs
    .toSorted((a, b) => a.pack.localeCompare(b.pack))
    .map((data) => {
      const own = triaged.filter((entry) => entry.pack === data.pack)
      const open = own.filter(hasOpenProblem).length
      const users = own.reduce(
        (sum, entry) => sum + (entry.node.cloudUsers ?? 0),
        0,
      )
      return `<tr><td>${escapeHtml(data.pack)}</td><td>${own.length} of ${data.typeCount ?? data.nodes.length}</td><td>${open}</td><td>${users}</td></tr>`
    })
    .join('')
  return `<h2>Packs</h2><table><tr><th>Pack</th><th>Node types surveyed</th><th>With open problems</th><th>Cloud users of surveyed nodes</th></tr>${rows}</table>`
}

export function renderLayoutGallery(
  packs: LayoutData[],
  baseline: readonly BaselineEntry[] = [],
) {
  const triaged = packs.flatMap((data) =>
    data.nodes.map((node) => triageNode(data.pack, node, baseline)),
  )
  const totals = surveyTotals(packs, triaged)
  const withStatus = (status: FindingStatus) =>
    triaged.filter((entry) =>
      entry.findings.some((item) => item.status === status),
    )
  const headline = `<p><b>${percent(totals.cloudUsersWithoutProblems, totals.cloudUsers)}</b> of Comfy Cloud use of the surveyed nodes Litegraph could render (weighted by distinct users) behaves the same on Nodes 2.0 as on Litegraph.</p>`
  const counts = `<p>${totals.surveyed} node types surveyed in ${totals.packs} packs (of ${totals.typeCount} node types in those packs). New problems: ${totals.newProblems} · still broken: ${totals.stillBroken} · fixed: ${totals.fixed} · not measured: ${totals.unmeasured} · by design: ${totals.byDesign}. Measured pairs: ${totals.measuredPairs} · Classic controls unavailable: ${totals.classicUnavailable} · comparisons unavailable: ${totals.unavailableComparisons}. Each problem is a measurement against Litegraph; the screenshots are there to confirm it.</p>`
  return `<!doctype html><html><head><meta charset="utf-8"><title>Nodes 2.0 pack survey</title><style>body{font:12pt sans-serif;margin:24px}table{border-collapse:collapse;margin-bottom:24px}td,th{border:1px solid #ccc;padding:6px;vertical-align:top;text-align:left}img{max-width:420px}</style></head><body><h1>Nodes 2.0 pack survey</h1>${headline}${counts}${nodeTable('New problems, need triage', withStatus('new'))}${nodeTable('Still broken', withStatus('stillBroken'))}${nodeTable('Could not compare', withStatus('unavailable'))}${baselineList(
    'Fixed since the baseline',
    triaged.flatMap((entry) => entry.fixed),
  )}${baselineList(
    'Known breakages this run could not measure',
    triaged.flatMap((entry) => entry.unmeasured),
  )}${packTable(packs, triaged)}</body></html>`
}
