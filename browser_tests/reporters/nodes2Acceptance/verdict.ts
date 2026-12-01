import type { Row, Section } from '@e2e/reporters/nodes2Acceptance/report'
import type { Priority } from '@e2e/reporters/nodes2Acceptance/requirements'

type Outcome = 'PASS' | 'FAIL' | 'NO RESULT'

interface Criterion {
  section: string
  group: string
  text: string
  priority: Priority
  outcome: Outcome
  detail: string
  ticket?: string
  nodeTypes: string[]
}

export interface Screenshots {
  classic: string | null
  nodes2: string | null
}

const SECTION_ORDER = ['Popular node packs', 'Node inputs', 'Performance']

const isRequired = (row: Row) => {
  const { priority, punted, notGating } = row.requirement
  return (priority === 'MUST' || priority === 'SHOULD') && !punted && !notGating
}

function outcomeOf(row: Row): Outcome {
  if (row.nodes2 === 'pass') return 'PASS'
  return row.nodes2 === 'fail' ? 'FAIL' : 'NO RESULT'
}

function criterion(section: string, row: Row): Criterion {
  return {
    section,
    group: row.group,
    text: row.description,
    priority: row.requirement.priority ?? 'TBD',
    outcome: outcomeOf(row),
    detail: row.result,
    ticket: row.requirement.ticket,
    nodeTypes: row.requirement.nodeTypes ?? []
  }
}

/** The required (MUST and SHOULD, not punted or exempted) criteria of the acceptance page, in its order and grouped by category. */
export function verdictCriteria(sections: Section[]): Criterion[] {
  return SECTION_ORDER.flatMap((title) => {
    const items = sections
      .filter((section) => section.title === title && !section.historical)
      .flatMap((section) =>
        section.rows.filter(isRequired).map((row) => criterion(title, row))
      )
    const groups = [...new Set(items.map((item) => item.group))]
    return items.toSorted(
      (a, b) => groups.indexOf(a.group) - groups.indexOf(b.group)
    )
  })
}

const escapeHtml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const word = (pass: boolean) =>
  pass ? '<span class="pass">PASS</span>' : '<span class="fail">FAIL</span>'

const ticketLinks = (ticket: string | undefined) =>
  (ticket ?? '')
    .split(', ')
    .filter(Boolean)
    .map(
      (id) =>
        `<a href="https://linear.app/comfyorg/issue/${escapeHtml(id)}">${escapeHtml(id)}</a>`
    )
    .join(', ')

const image = (path: string | null, label: string) =>
  path
    ? `<figure><img src="${escapeHtml(path)}" alt="${escapeHtml(label)}"><figcaption>${escapeHtml(label)}</figcaption></figure>`
    : ''

function comparisonRow(
  item: Criterion,
  screenshots: ReadonlyMap<string, Screenshots>
) {
  if (item.outcome !== 'FAIL') return ''
  const pairs = item.nodeTypes.flatMap((type) => {
    const shots = screenshots.get(type)
    return shots
      ? [
          `<div class="pair"><b>${escapeHtml(type)}</b>${image(shots.classic, 'Litegraph')}${image(shots.nodes2, 'Nodes 2.0')}</div>`
        ]
      : []
  })
  if (pairs.length === 0) return ''
  return `\n<tr class="failing"><td colspan="5"><small>The node as drawn on each renderer, from the layout survey:</small>${pairs.join('')}</td></tr>`
}

function groupedRows(
  items: Criterion[],
  columns: number,
  cells: (item: Criterion) => string,
  extra: (item: Criterion) => string = () => ''
) {
  return items
    .map((item, index) => {
      const heading =
        index === 0 || items[index - 1].group !== item.group
          ? `<tr><th colspan="${columns}" class="group">${escapeHtml(item.group)}</th></tr>\n`
          : ''
      return `${heading}<tr${item.outcome === 'FAIL' ? ' class="failing"' : ''}>${cells(item)}</tr>${extra(item)}`
    })
    .join('\n')
}

const resultCell = (item: Criterion) =>
  item.outcome === 'PASS'
    ? '<td class="pass">PASS</td>'
    : '<td class="fail">FAIL</td>'

function sectionHtml(
  title: string,
  items: Criterion[],
  screenshots: ReadonlyMap<string, Screenshots>
) {
  const passing = items.filter((item) => item.outcome === 'PASS').length
  const rows = groupedRows(
    items,
    5,
    (item) =>
      `<td>${escapeHtml(item.text)}</td><td>${item.priority}</td>${resultCell(item)}<td>${escapeHtml(item.detail)}</td><td>${ticketLinks(item.ticket)}</td>`,
    (item) => comparisonRow(item, screenshots)
  )
  return `<h2>${escapeHtml(title)}: ${passing} of ${items.length} pass</h2>
<table>
<tr><th>Requirement</th><th>Priority</th><th>Nodes 2.0</th><th>Measured</th><th>Ticket</th></tr>
${rows}
</table>`
}

function untestedHtml(items: Criterion[]) {
  if (items.length === 0) return ''
  const rows = items
    .map(
      (item) =>
        `<tr><td>${escapeHtml(item.section)} · ${escapeHtml(item.group)}</td><td>${escapeHtml(item.text)}</td><td>${item.priority}</td><td>${escapeHtml(item.detail)}</td></tr>`
    )
    .join('\n')
  return `<h2>Required but without a working test yet (${items.length})</h2>
<p>These are required, but this run has no valid result for them, so they cannot count as passing. Each needs its test written or fixed.</p>
<table>
<tr><th>Category</th><th>Requirement</th><th>Priority</th><th>Why there is no result</th></tr>
${rows}
</table>`
}

/** One page: PASS or FAIL for Nodes 2.0, then every required criterion we test, one row each, grouped by category. */
export function renderVerdict(
  criteria: Criterion[],
  builds: string[],
  generatedAt: string,
  screenshots: ReadonlyMap<string, Screenshots> = new Map()
) {
  const tested = criteria.filter((item) => item.outcome !== 'NO RESULT')
  const untested = criteria.filter((item) => item.outcome === 'NO RESULT')
  const failing = tested.filter((item) => item.outcome === 'FAIL')
  const failingMust = failing.filter((item) => item.priority === 'MUST')
  const untestedMust = untested.filter((item) => item.priority === 'MUST')
  const sections = SECTION_ORDER.map((title) => ({
    title,
    items: tested.filter((item) => item.section === title)
  })).filter((section) => section.items.length > 0)
  const ships = failing.length + untested.length === 0
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Nodes 2.0 acceptance</title>
<style>
body { font-family: system-ui, sans-serif; font-size: 12pt; margin: 24px; max-width: 1200px; }
table { border-collapse: collapse; width: 100%; margin-bottom: 24px; }
th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; vertical-align: top; }
th.group { background: #eee; }
td.pass, .pass { color: #080; font-weight: bold; white-space: nowrap; }
td.fail, .fail { color: #c00; font-weight: bold; white-space: nowrap; }
tr.failing td { background: #fdecec; }
.pair { display: inline-block; margin: 8px 16px 0 0; vertical-align: top; }
figure { display: inline-block; margin: 4px 8px 0 0; }
figure img { max-width: 320px; border: 1px solid #ccc; }
figcaption { font-size: 10pt; color: #555; }
</style>
</head>
<body>
<h1>Nodes 2.0 acceptance: ${word(ships)}</h1>
<p>Frontend ${escapeHtml([...new Set(builds)].join(', '))} · generated ${escapeHtml(generatedAt)}</p>
<p><b>${tested.length - failing.length} of ${tested.length} required criteria we test pass.</b> ${ships ? 'Nodes 2.0 can ship.' : `To ship: fix the ${failing.length} red rows (${failingMust.length} MUST, ${failing.length - failingMust.length} SHOULD)${untested.length ? `, and give the ${untested.length === 1 ? 'requirement' : `${untested.length} requirements`} at the end a working test` : ''}.`}</p>
<p>The requirements are the MUST and SHOULD items on the <a href="https://app.notion.com/p/41d6d73d365081dd807ff7e3623109a8">acceptance criteria page</a>, grouped by its categories. Items the team has removed, marked NICE or TBD, punted, or exempted under the GTM gate are not listed. If the SHOULD items are punted: ${word(failingMust.length + untestedMust.length === 0)}.</p>
${sections.map((section) => sectionHtml(section.title, section.items, screenshots)).join('\n')}
${untestedHtml(untested)}
</body>
</html>
`
}
