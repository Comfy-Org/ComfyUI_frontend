import { findingText } from '@e2e/reporters/nodes2Acceptance/layout'
import type { TriagedNode } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import type { Row, Section } from '@e2e/reporters/nodes2Acceptance/report'
import type { Priority } from '@e2e/reporters/nodes2Acceptance/requirements'

type Gate = 'blocks' | 'unverified' | 'passes' | 'punted' | 'exempt'

interface VerdictItem {
  area: string
  group: string
  description: string
  priority?: Priority
  ticket?: string
  result: string
  gate: Gate
  reason?: string
  cloudUsers?: number
}

const CUSTOM_NODE_SECTION = 'Popular node packs'
const LAYOUT_AREA = 'Custom node layout survey'
const PRIORITY_ORDER: Priority[] = ['MUST', 'SHOULD', 'NICE', 'TBD']

const isOpen = (item: VerdictItem) =>
  item.gate === 'blocks' || item.gate === 'unverified'

const holdsNodes2 = (priority: Priority | undefined) =>
  priority === 'MUST' || priority === 'SHOULD'

function rowGate(area: string, row: Row): Gate | null {
  const { requirement } = row
  const customNode = area === CUSTOM_NODE_SECTION
  if (!customNode && !holdsNodes2(requirement.priority)) return null
  if (row.nodes2 === 'pass') return 'passes'
  if (customNode && row.nodes2 === 'notTested' && requirement.notTested)
    return null
  if (requirement.punted) return 'punted'
  if (requirement.notGating) return 'exempt'
  return row.nodes2 === 'fail' ? 'blocks' : 'unverified'
}

function rowItem(area: string, row: Row): VerdictItem[] {
  const gate = rowGate(area, row)
  if (!gate) return []
  const { requirement } = row
  return [
    {
      area,
      group: row.group,
      description: row.description,
      priority: requirement.priority ?? 'TBD',
      ticket: requirement.ticket,
      result: row.result,
      gate,
      reason: requirement.punted ?? requirement.notGating
    }
  ]
}

function layoutItem(triaged: TriagedNode): VerdictItem[] {
  const confirmed = triaged.findings.filter(
    (item) => item.status === 'stillBroken'
  )
  const unconfirmed = triaged.findings.filter((item) => item.status === 'new')
  const openConfirmed = confirmed.filter((item) => !item.entry?.punted)
  if (confirmed.length + unconfirmed.length + triaged.unmeasured.length === 0)
    return [
      {
        area: LAYOUT_AREA,
        group: triaged.pack,
        description: triaged.node.type,
        result: 'Behaves the same on Nodes 2.0',
        gate: 'passes',
        cloudUsers: triaged.node.cloudUsers
      }
    ]
  const gate: Gate = openConfirmed.length
    ? 'blocks'
    : unconfirmed.length || triaged.unmeasured.length
      ? 'unverified'
      : 'punted'
  const summaries = [
    ...confirmed.map((item) => item.entry?.summary ?? ''),
    ...triaged.unmeasured.map(
      (entry) => `${entry.summary} (not measurable this run)`
    ),
    ...unconfirmed.map((item) => `Needs triage: ${findingText(item.finding)}`)
  ]
  const tickets = [
    ...new Set(
      [...confirmed.map((item) => item.entry), ...triaged.unmeasured].flatMap(
        (entry) => (entry?.ticket ? [entry.ticket] : [])
      )
    )
  ]
  return [
    {
      area: LAYOUT_AREA,
      group: triaged.pack,
      description: triaged.node.type,
      ticket: tickets.join(', ') || undefined,
      result: [...new Set(summaries.filter(Boolean))].join(' · '),
      gate,
      reason: confirmed.find((item) => item.entry?.punted)?.entry?.punted,
      cloudUsers: triaged.node.cloudUsers
    }
  ]
}

const missingLayoutSurvey: VerdictItem = {
  area: LAYOUT_AREA,
  group: 'All surveyed packs',
  description: 'Layout survey results',
  result: 'The layout survey has no results in this run.',
  gate: 'unverified'
}

/** Every criterion and custom-node breakage the verdict judges, with its gate. */
export function verdictItems(
  sections: Section[],
  triaged: TriagedNode[] | null
): VerdictItem[] {
  return [
    ...sections
      .filter((section) => !section.historical)
      .flatMap((section) =>
        section.rows.flatMap((row) => rowItem(section.title, row))
      ),
    ...(triaged ? triaged.flatMap(layoutItem) : [missingLayoutSurvey])
  ]
}

const escapeHtml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const ticketLinks = (ticket: string | undefined) =>
  ticket
    ? ticket
        .split(', ')
        .map(
          (id) =>
            `<a href="https://linear.app/comfyorg/issue/${escapeHtml(id)}">${escapeHtml(id)}</a>`
        )
        .join(', ')
    : 'none yet'

const priorityRank = (item: VerdictItem) =>
  item.priority ? PRIORITY_ORDER.indexOf(item.priority) : PRIORITY_ORDER.length

function sorted(items: VerdictItem[], areas: string[]) {
  return items.toSorted(
    (a, b) =>
      areas.indexOf(a.area) - areas.indexOf(b.area) ||
      priorityRank(a) - priorityRank(b) ||
      (b.cloudUsers ?? 0) - (a.cloudUsers ?? 0)
  )
}

function itemTable(
  title: string,
  items: VerdictItem[],
  areas: string[],
  detail: (item: VerdictItem) => string
) {
  if (items.length === 0) return ''
  const rows = sorted(items, areas)
    .map(
      (item) =>
        `<tr><td>${escapeHtml(item.area)}<br><small>${escapeHtml(item.group)}</small></td><td>${escapeHtml(item.description)}${item.cloudUsers ? `<br><small>${item.cloudUsers} Comfy Cloud users</small>` : ''}</td><td>${item.priority ?? '—'}</td><td>${ticketLinks(item.ticket)}</td><td>${escapeHtml(detail(item))}</td></tr>`
    )
    .join('\n')
  return `<h2>${escapeHtml(title)} (${items.length})</h2>
<table>
<tr><th>Area</th><th>Criterion or node</th><th>Priority</th><th>Ticket</th><th>Detail</th></tr>
${rows}
</table>`
}

function countRow(area: string, items: VerdictItem[]) {
  const count = (gate: Gate) =>
    items.filter((item) => item.gate === gate).length
  return `<tr><td>${escapeHtml(area)}</td><td class="fail">${count('blocks')}</td><td class="warn">${count('unverified')}</td><td class="pass">${count('passes')}</td><td>${count('punted')}</td><td>${count('exempt')}</td></tr>`
}

const verdictWord = (open: VerdictItem[]) =>
  open.length === 0
    ? '<span class="pass">PASS</span>'
    : '<span class="fail">FAIL</span>'

/** One page that says whether Nodes 2.0 meets the acceptance criteria, and lists what stops it. */
export function renderVerdict(
  items: VerdictItem[],
  builds: string[],
  generatedAt: string
) {
  const areas = [...new Set(items.map((item) => item.area))]
  const open = items.filter(isOpen)
  const shouldPunted = open.filter(
    (item) =>
      item.area === CUSTOM_NODE_SECTION ||
      item.area === LAYOUT_AREA ||
      item.priority !== 'SHOULD'
  )
  const of = (gate: Gate) => items.filter((item) => item.gate === gate)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Nodes 2.0 acceptance verdict</title>
<style>
body { font-family: system-ui, sans-serif; font-size: 12pt; margin: 24px; }
table { border-collapse: collapse; width: 100%; margin-bottom: 16px; }
th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; vertical-align: top; }
.pass { color: #080; font-weight: bold; }
.fail { color: #c00; font-weight: bold; }
.warn { color: #a60; font-weight: bold; }
h1 span { font-size: 1.3em; }
</style>
</head>
<body>
<h1>Nodes 2.0 acceptance: ${verdictWord(open)}</h1>
<p>Frontend ${escapeHtml([...new Set(builds)].join(', '))} · generated ${escapeHtml(generatedAt)}</p>
<p><b>Rule:</b> Nodes 2.0 passes when every MUST and SHOULD criterion for node inputs and performance passes, and every confirmed bug in a popular custom node pack is fixed. A bug or criterion stops counting only when the team punts it (one at a time or in groups) or the GTM gate exempts it. A criterion with no valid result is unverified and also stops a pass.</p>
<p><b>${open.length} open:</b> ${of('blocks').length} blocking, ${of('unverified').length} unverified. With every SHOULD fix in node inputs and performance punted: ${verdictWord(shouldPunted)}${shouldPunted.length ? ` (${shouldPunted.length} open)` : ''}.</p>
<table>
<tr><th>Area</th><th>Blocking</th><th>Unverified</th><th>Passing</th><th>Punted</th><th>Not gating</th></tr>
${areas
  .map((area) =>
    countRow(
      area,
      items.filter((item) => item.area === area)
    )
  )
  .join('\n')}
${countRow('Total', items)}
</table>
${itemTable('Blocking', of('blocks'), areas, (item) => item.result)}
${itemTable('Unverified', of('unverified'), areas, (item) => item.result)}
${itemTable('Punted by the team', of('punted'), areas, (item) => item.reason ?? '')}
${itemTable('Not gating', of('exempt'), areas, (item) => `${item.reason ?? ''} Result: ${item.result}`)}
${itemTable(
  'Passing',
  of('passes').filter((item) => item.area !== LAYOUT_AREA),
  areas,
  (item) => item.result
)}
<p>Also passing: ${of('passes').filter((item) => item.area === LAYOUT_AREA).length} surveyed custom node types behave the same on Nodes 2.0 (listed in layout.html).</p>
</body>
</html>
`
}
