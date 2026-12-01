import { findingText } from '@e2e/reporters/nodes2Acceptance/layout'
import type {
  BaselineEntry,
  TriagedNode
} from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import type { Row, Section } from '@e2e/reporters/nodes2Acceptance/report'
import type { Priority } from '@e2e/reporters/nodes2Acceptance/requirements'

type Outcome = 'PASS' | 'FAIL' | 'NO RESULT' | 'SKIP'

interface Item {
  category: string
  group: string
  text: string
  priority?: Priority
  outcome: Outcome
  blocks: boolean
  detail: string
  ticket?: string
  nodeTypes: string[]
  cloudUsers?: number
}

interface Screenshots {
  classic: string | null
  nodes2: string | null
}

const PACKS = 'Popular node packs'
const SURVEY = 'Broken custom nodes (layout survey)'
const INPUTS = 'Node inputs'
const PERFORMANCE = 'Performance'
const CATEGORY_ORDER = [PACKS, SURVEY, INPUTS, PERFORMANCE]

const isRequired = (priority: Priority | undefined) =>
  priority === 'MUST' || priority === 'SHOULD'

function outcomeOf(row: Row): Outcome {
  if (row.nodes2 === 'pass') return 'PASS'
  return row.nodes2 === 'fail' ? 'FAIL' : 'NO RESULT'
}

function rowItem(category: string, row: Row): Item[] {
  const { priority, punted, notGating, notTested, ticket, nodeTypes } =
    row.requirement
  const customNode = category === PACKS
  if (notGating || (punted && !customNode)) return []
  const outcome = punted && row.nodes2 !== 'pass' ? 'SKIP' : outcomeOf(row)
  const required = isRequired(priority)
  if (outcome === 'PASS' && !required && !customNode) return []
  if (outcome === 'NO RESULT' && !required && notTested) return []
  return [
    {
      category,
      group: row.group,
      text: row.description,
      priority: priority ?? 'TBD',
      outcome,
      blocks:
        outcome !== 'PASS' && outcome !== 'SKIP' && (required || customNode),
      detail:
        punted && outcome === 'SKIP'
          ? `Skipped: ${punted} ${row.result}`
          : row.result,
      ticket,
      nodeTypes: nodeTypes ?? []
    }
  ]
}

const nodeKey = (pack: string, type: string) => `${pack}\u0000${type}`

function knownBrokenItem(
  entries: BaselineEntry[],
  triaged: TriagedNode | undefined
): Item {
  const [{ pack, type }] = entries
  const open = entries.filter((entry) => !entry.punted)
  const kinds = new Set(
    (triaged?.findings ?? []).map(({ finding }) => finding.kind)
  )
  const unmeasuredKinds = new Set(
    (triaged?.unmeasured ?? []).map((entry) => entry.kind)
  )
  const stillBroken = triaged
    ? open.filter((entry) => kinds.has(entry.kind))
    : []
  const unmeasured = triaged
    ? open.filter((entry) => unmeasuredKinds.has(entry.kind))
    : open
  const anyBroken = triaged
    ? entries.some((entry) => kinds.has(entry.kind))
    : true
  const outcome: Outcome = stillBroken.length
    ? 'FAIL'
    : unmeasured.length
      ? 'NO RESULT'
      : open.length < entries.length && anyBroken
        ? 'SKIP'
        : 'PASS'
  const summaries = [...new Set(entries.map((entry) => entry.summary))]
  const reasons = [
    ...new Set(entries.flatMap((entry) => (entry.punted ? [entry.punted] : [])))
  ]
  const detail = {
    PASS: `Fixed: ${summaries.join(' ')}`,
    FAIL: [...new Set(stillBroken.map((entry) => entry.summary))].join(' '),
    'NO RESULT': `${triaged ? 'Could not be measured this run.' : 'Not surveyed in this run.'} ${summaries.join(' ')}`,
    SKIP: `Skipped: ${reasons.join(' ')} ${summaries.join(' ')}`
  }[outcome]
  const tickets = [
    ...new Set(entries.flatMap((entry) => (entry.ticket ? [entry.ticket] : [])))
  ]
  return {
    category: SURVEY,
    group: pack,
    text: type,
    outcome,
    blocks: outcome === 'FAIL' || outcome === 'NO RESULT',
    detail,
    ticket: tickets.join(', ') || undefined,
    nodeTypes: [type],
    cloudUsers: triaged?.node.cloudUsers
  }
}

function untriagedItem(triaged: TriagedNode): Item[] {
  const fresh = triaged.findings.filter((item) => item.status === 'new')
  if (fresh.length === 0) return []
  return [
    {
      category: SURVEY,
      group: triaged.pack,
      text: triaged.node.type,
      outcome: 'NO RESULT',
      blocks: true,
      detail: `New difference, needs triage: ${fresh.map((item) => findingText(item.finding)).join(' · ')}`,
      nodeTypes: [triaged.node.type],
      cloudUsers: triaged.node.cloudUsers
    }
  ]
}

function surveyItems(
  triaged: TriagedNode[],
  baseline: readonly BaselineEntry[]
): Item[] {
  const surveyed = new Map(
    triaged.map((node) => [nodeKey(node.pack, node.node.type), node])
  )
  const known = new Map<string, BaselineEntry[]>()
  for (const entry of baseline) {
    if (entry.status !== 'broken') continue
    const key = nodeKey(entry.pack, entry.type)
    known.set(key, [...(known.get(key) ?? []), entry])
  }
  const items = [
    ...[...known].map(([key, entries]) =>
      knownBrokenItem(entries, surveyed.get(key))
    ),
    ...triaged
      .filter((node) => !known.has(nodeKey(node.pack, node.node.type)))
      .flatMap(untriagedItem)
  ]
  return items.toSorted(
    (a, b) =>
      a.group.localeCompare(b.group) ||
      (b.cloudUsers ?? 0) - (a.cloudUsers ?? 0) ||
      a.text.localeCompare(b.text)
  )
}

function groupTogether(items: Item[]) {
  const groups = [...new Set(items.map((item) => item.group))]
  return items.toSorted(
    (a, b) => groups.indexOf(a.group) - groups.indexOf(b.group)
  )
}

const currentRows = (sections: Section[], title: string) =>
  sections
    .filter((section) => section.title === title && !section.historical)
    .flatMap((section) => section.rows)

/** Every required criterion, every other failing test and every broken custom node, grouped by category in the acceptance page's order. */
export function acceptanceItems(
  sections: Section[],
  triaged: TriagedNode[] | null,
  baseline: readonly BaselineEntry[]
): Item[] {
  const fromSection = (title: string) =>
    groupTogether(
      currentRows(sections, title).flatMap((row) => rowItem(title, row))
    )
  const survey = surveyItems(triaged ?? [], baseline)
  return [
    ...fromSection(PACKS),
    ...survey,
    ...fromSection(INPUTS),
    ...fromSection(PERFORMANCE)
  ]
}

interface TestTotals {
  category: string
  total: number
  pass: number
  fail: number
  noResult: number
  skip: number
}

function sectionTotals(sections: Section[], title: string): TestTotals {
  const rows = currentRows(sections, title).filter(
    (row) =>
      !(row.requirement.punted && title !== PACKS) &&
      !row.requirement.notGating &&
      !(row.nodes2 === 'notTested' && row.requirement.notTested)
  )
  const outcome = (row: Row): Outcome =>
    row.requirement.punted && row.nodes2 !== 'pass' ? 'SKIP' : outcomeOf(row)
  const count = (wanted: Outcome) =>
    rows.filter((row) => outcome(row) === wanted).length
  return {
    category: title,
    total: rows.length,
    pass: count('PASS'),
    fail: count('FAIL'),
    noResult: count('NO RESULT'),
    skip: count('SKIP')
  }
}

function surveyTotals(items: Item[]): TestTotals {
  const survey = items.filter((item) => item.category === SURVEY)
  const count = (outcome: Outcome) =>
    survey.filter((item) => item.outcome === outcome).length
  return {
    category: SURVEY,
    total: survey.length,
    pass: count('PASS'),
    fail: count('FAIL'),
    noResult: count('NO RESULT'),
    skip: count('SKIP')
  }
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

function comparison(item: Item, screenshots: ReadonlyMap<string, Screenshots>) {
  if (item.outcome === 'PASS' || item.outcome === 'SKIP') return ''
  const pairs = item.nodeTypes.flatMap((type) => {
    const shots = screenshots.get(type)
    const title =
      item.nodeTypes.length > 1 ? `<b>${escapeHtml(type)}</b><br>` : ''
    return shots
      ? [
          `<div class="pair">${title}${image(shots.classic, 'Litegraph')}${image(shots.nodes2, 'Nodes 2.0')}</div>`
        ]
      : []
  })
  return pairs.length
    ? `\n<tr class="${item.blocks ? 'failing' : ''}"><td colspan="6">${pairs.join('')}</td></tr>`
    : ''
}

function resultCell(item: Item) {
  if (item.outcome === 'PASS') return '<td class="pass">PASS</td>'
  if (item.outcome === 'SKIP') return '<td class="skip">SKIP</td>'
  return `<td class="fail">${item.outcome}</td>`
}

function itemRow(item: Item, screenshots: ReadonlyMap<string, Screenshots>) {
  const users = item.cloudUsers
    ? `<br><small>${item.cloudUsers} Comfy Cloud users</small>`
    : ''
  const blocks =
    item.outcome === 'PASS' || item.outcome === 'SKIP'
      ? ''
      : item.blocks
        ? 'Yes'
        : 'No'
  return `<tr class="${item.blocks ? 'failing' : ''}"><td>${escapeHtml(item.text)}${users}</td><td>${item.priority ?? '—'}</td>${resultCell(item)}<td>${blocks}</td><td>${escapeHtml(item.detail)}</td><td>${ticketLinks(item.ticket)}</td></tr>${comparison(item, screenshots)}`
}

function categoryHtml(
  category: string,
  items: Item[],
  screenshots: ReadonlyMap<string, Screenshots>
) {
  const notPassing = items.filter(
    (item) => item.outcome !== 'PASS' && item.outcome !== 'SKIP'
  ).length
  const blocking = items.filter((item) => item.blocks).length
  const rows = items
    .map((item, index) => {
      const heading =
        index === 0 || items[index - 1].group !== item.group
          ? `<tr><th colspan="6" class="group">${escapeHtml(item.group)}</th></tr>\n`
          : ''
      return heading + itemRow(item, screenshots)
    })
    .join('\n')
  return `<h2>${escapeHtml(category)}: ${notPassing} not passing, ${blocking} blocking</h2>
<table>
<tr><th>Test</th><th>Priority</th><th>Nodes 2.0</th><th>Blocks shipping</th><th>Measured</th><th>Ticket</th></tr>
${rows}
</table>`
}

const totalsRow = (totals: TestTotals) =>
  `<tr><td>${escapeHtml(totals.category)}</td><td>${totals.total}</td><td class="pass">${totals.pass}</td><td class="fail">${totals.fail}</td><td>${totals.noResult}</td><td>${totals.skip}</td></tr>`

/** The acceptance page: PASS or FAIL, a summary of every test, then every required criterion and every test or custom node that does not pass, one row each. */
export function renderAcceptance(
  sections: Section[],
  triaged: TriagedNode[] | null,
  baseline: readonly BaselineEntry[],
  builds: string[],
  generatedAt: string
) {
  const items = acceptanceItems(sections, triaged, baseline)
  const blocking = items.filter((item) => item.blocks)
  const blockingWithoutShould = blocking.filter(
    (item) =>
      item.priority !== 'SHOULD' ||
      item.category === PACKS ||
      item.category === SURVEY
  )
  const totals = [
    sectionTotals(sections, PACKS),
    surveyTotals(items),
    sectionTotals(sections, INPUTS),
    sectionTotals(sections, PERFORMANCE)
  ]
  const screenshots = new Map<string, Screenshots>(
    (triaged ?? []).map((node) => [
      node.node.type,
      { classic: node.node.classic.image, nodes2: node.node.nodes2.image }
    ])
  )
  const categories = CATEGORY_ORDER.map((category) => ({
    category,
    entries: items.filter((item) => item.category === category)
  })).filter(({ entries }) => entries.length > 0)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Nodes 2.0 acceptance</title>
<style>
body { font-family: system-ui, sans-serif; font-size: 12pt; margin: 24px; max-width: 1300px; }
table { border-collapse: collapse; width: 100%; margin-bottom: 24px; }
th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; vertical-align: top; }
th.group { background: #eee; }
td.pass, .pass { color: #080; font-weight: bold; white-space: nowrap; }
td.fail, .fail { color: #c00; font-weight: bold; white-space: nowrap; }
td.skip { color: #777; font-weight: bold; white-space: nowrap; }
tr.failing td { background: #fdecec; }
.pair { display: inline-block; margin: 4px 16px 0 0; vertical-align: top; }
figure { display: inline-block; margin: 4px 8px 0 0; }
figure img { max-width: 320px; border: 1px solid #ccc; }
figcaption { font-size: 10pt; color: #555; }
</style>
</head>
<body>
<h1>Nodes 2.0 acceptance: ${word(blocking.length === 0)}</h1>
<p>Frontend ${escapeHtml([...new Set(builds)].join(', '))} · generated ${escapeHtml(generatedAt)}</p>
<p><b>${blocking.length === 0 ? 'Nothing blocks shipping.' : `To ship, fix the ${blocking.length} red rows.`}</b> A row blocks shipping when a required (MUST or SHOULD) criterion fails or has no result, or when a popular custom node has a confirmed bug. If the SHOULD failures in node inputs and performance are punted: ${word(blockingWithoutShould.length === 0)}.</p>
<h2>All tests</h2>
<table>
<tr><th>Category</th><th>Tests</th><th>Pass</th><th>Fail</th><th>No result</th><th>Skip</th></tr>
${totals.map(totalsRow).join('\n')}
</table>
<p>Listed below, one row each and grouped by category: every required criterion, passing or not; every other test that does not pass; and every popular custom node known to be broken on Nodes 2.0, shown as PASS once fixed, with Litegraph and Nodes 2.0 screenshots${triaged ? ` (the layout survey covered ${triaged.length} node types this run)` : ''}. Criteria the team removed, punted, or exempted under the GTM gate are not listed.</p>
${categories.map(({ category, entries }) => categoryHtml(category, entries, screenshots)).join('\n')}
</body>
</html>
`
}
