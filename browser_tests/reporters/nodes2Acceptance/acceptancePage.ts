import type { CompatibilityIssue } from '@e2e/reporters/nodes2Acceptance/compatibilityIssues'
import { COMPATIBILITY_ISSUES } from '@e2e/reporters/nodes2Acceptance/compatibilityIssues'
import {
  findingText,
  isWholeNodeGap,
  surveyedTypeLabel,
} from '@e2e/reporters/nodes2Acceptance/layout'
import type {
  BaselineEntry,
  TriagedNode,
} from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import { entryMatches } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import type { Row, Section } from '@e2e/reporters/nodes2Acceptance/report'
import {
  SKIP_LABELS,
  skipLabelOf,
} from '@e2e/reporters/nodes2Acceptance/requirements'
import type {
  Priority,
  SkipLabel,
} from '@e2e/reporters/nodes2Acceptance/requirements'

type Outcome = 'PASS' | 'FAIL' | 'NO RESULT' | 'SKIP'

const NOT_RUN_HERE = 'NOT RUN IN THIS MODE' as const

interface Item {
  category: string
  group: string
  text: string
  note?: string
  priority?: Priority
  outcome: Outcome
  skippedAs?: SkipLabel | typeof NOT_RUN_HERE
  blocks: boolean
  detail: string
  ticket?: string
  nodeTypes: string[]
  causes: string[]
}

interface Screenshots {
  classic: string | null
  nodes2: string | null
}

const PACKS_SECTION = 'Popular node packs'
const INPUTS_SECTION = 'Node inputs'
const PERFORMANCE_SECTION = 'Performance'

const PACKS = 'Popular node packs should not break on Nodes 2.0'
const SIZE = 'Node inputs: size and layout'
const VALUES = 'Node inputs: value behavior'
const EVENTS = 'Node inputs: events, states and menus'
const PERFORMANCE = 'Performance comparable to Litegraph'
const CATEGORY_ORDER = [PACKS, SIZE, VALUES, EVENTS, PERFORMANCE]

const INPUT_CATEGORIES: Record<string, string> = {
  'Size and layout': SIZE,
  'Value behavior': VALUES,
  'Events, states and menus': EVENTS,
}

const isRequired = (priority: Priority | undefined) =>
  priority === 'MUST' || priority === 'SHOULD'

const packKey = (name: string) =>
  name
    .toLowerCase()
    .replaceAll('_', '-')
    .replace(/^comfyui-/, '')

const notRunHere = (row: Row) =>
  row.nodes2 === 'notTested' && Boolean(row.requirement.otherRun)

function outcomeOf(row: Row): Outcome {
  if (
    row.requirement.punted &&
    (row.nodes2 === 'fail' || (row.nodes2 === 'testFailed' && row.noVerdict))
  )
    return 'SKIP'
  if (notRunHere(row)) return 'SKIP'
  if (row.nodes2 === 'pass') return 'PASS'
  return row.nodes2 === 'fail' ? 'FAIL' : 'NO RESULT'
}

const counted = (row: Row) =>
  !row.requirement.notGating &&
  !(
    row.nodes2 === 'notTested' &&
    row.requirement.notTested &&
    !isRequired(row.requirement.priority)
  )

function categoryOf(section: string, group: string) {
  if (section === PACKS_SECTION) return PACKS
  if (section === INPUTS_SECTION) return INPUT_CATEGORIES[group] ?? VALUES
  return PERFORMANCE
}

function skipOf(row: Row, outcome: Outcome) {
  if (outcome === 'SKIP' && notRunHere(row))
    return {
      skippedAs: NOT_RUN_HERE,
      detail: `Not run in this mode: ${row.result}`,
    }
  const reason = outcome === 'SKIP' ? row.requirement.punted : undefined
  if (!reason) return { skippedAs: undefined, detail: row.result }
  return {
    skippedAs: skipLabelOf(reason),
    detail: `Skipped: ${reason} ${row.result}`,
  }
}

function rowItem(section: string, row: Row): Item[] {
  const { priority, ticket, nodeTypes, causes } = row.requirement
  if (!counted(row)) return []
  const outcome = outcomeOf(row)
  const required = isRequired(priority)
  const customNode = section === PACKS_SECTION
  if (outcome === 'PASS' && !required && !customNode) return []
  return [
    {
      category: categoryOf(section, row.group),
      group: section === INPUTS_SECTION ? '' : row.group,
      text: row.description,
      priority: priority ?? 'TBD',
      outcome,
      ...skipOf(row, outcome),
      blocks:
        outcome !== 'PASS' && outcome !== 'SKIP' && (required || customNode),
      ticket,
      nodeTypes: nodeTypes ?? [],
      causes: causes ?? [],
    },
  ]
}

const nodeKey = (pack: string, type: string) => `${packKey(pack)}\u0000${type}`

const isKnownBroken = (
  baseline: readonly BaselineEntry[],
  { pack, node }: TriagedNode,
) =>
  baseline.some(
    (entry) => entry.status === 'broken' && entryMatches(entry, pack, node),
  )

const usersNote = (users: number | undefined) =>
  users ? `Layout survey · ${users} Comfy Cloud users` : 'Layout survey'

function knownBrokenState(
  entries: BaselineEntry[],
  triaged: TriagedNode | undefined,
) {
  const kinds = new Set(triaged?.findings.map(({ finding }) => finding.kind))
  const unmeasuredKinds = new Set(triaged?.unmeasured.map(({ kind }) => kind))
  const open = entries.filter((entry) => !entry.punted)
  return {
    stillBroken: open.filter((entry) => kinds.has(entry.kind)),
    unmeasured: entries.filter(
      (entry) => !triaged || unmeasuredKinds.has(entry.kind),
    ),
    puntedUnmet: entries.some((entry) => entry.punted && kinds.has(entry.kind)),
  }
}

function knownBrokenOutcome({
  stillBroken,
  unmeasured,
  puntedUnmet,
}: ReturnType<typeof knownBrokenState>): Outcome {
  if (stillBroken.length) return 'FAIL'
  if (unmeasured.length) return 'NO RESULT'
  return puntedUnmet ? 'SKIP' : 'PASS'
}

function knownBrokenItem(
  entries: BaselineEntry[],
  triaged: TriagedNode | undefined,
): Item {
  const [{ pack, type }] = entries
  const state = knownBrokenState(entries, triaged)
  const { stillBroken } = state
  const outcome = knownBrokenOutcome(state)
  const summaries = [...new Set(entries.map((entry) => entry.summary))]
  const reasons = [
    ...new Set(
      entries.flatMap((entry) => (entry.punted ? [entry.punted] : [])),
    ),
  ]
  const skippedAs =
    outcome === 'SKIP' && reasons.length ? skipLabelOf(reasons[0]) : undefined
  const detail = {
    PASS: `Fixed: ${summaries.join(' ')}`,
    FAIL: [...new Set(stillBroken.map((entry) => entry.summary))].join(' '),
    'NO RESULT': `${triaged ? 'Could not be measured this run.' : 'Not surveyed in this run.'} ${summaries.join(' ')}`,
    SKIP: `Skipped: ${reasons.join(' ')} ${summaries.join(' ')}`,
  }[outcome]
  const tickets = [
    ...new Set(
      entries.flatMap((entry) => (entry.ticket ? [entry.ticket] : [])),
    ),
  ]
  const causes = [...new Set(entries.flatMap((entry) => entry.causes ?? []))]
  return {
    causes,
    category: PACKS,
    group: pack,
    text: type,
    note: usersNote(triaged?.node.cloudUsers),
    outcome,
    skippedAs,
    blocks: outcome === 'FAIL' || outcome === 'NO RESULT',
    detail,
    ticket: tickets.join(', ') || undefined,
    nodeTypes: [triaged?.node.type ?? type],
  }
}

function untriagedItem(triaged: TriagedNode, isKnown: boolean): Item[] {
  const listed = (findings: TriagedNode['findings']) =>
    findings.map((item) => findingText(item.finding)).join(' · ')
  const fresh = triaged.findings.filter((item) => item.status === 'new')
  const gaps = isKnown
    ? []
    : triaged.findings.filter((item) => isWholeNodeGap(item.finding))
  const problems = [
    ...(fresh.length ? [`New difference, needs triage: ${listed(fresh)}`] : []),
    ...(gaps.length ? [`Could not compare: ${listed(gaps)}`] : []),
  ]
  if (problems.length === 0) return []
  return [
    {
      category: PACKS,
      group: triaged.pack,
      text: surveyedTypeLabel(triaged.node),
      note: usersNote(triaged.node.cloudUsers),
      outcome: 'NO RESULT',
      blocks: true,
      detail: problems.join(' '),
      nodeTypes: [triaged.node.type],
      causes: [],
    },
  ]
}

function surveyItems(
  triaged: TriagedNode[],
  baseline: readonly BaselineEntry[],
): { item: Item; users: number }[] {
  const known = new Map<string, BaselineEntry[]>()
  for (const entry of baseline) {
    if (entry.status !== 'broken') continue
    const key = nodeKey(entry.pack, entry.type)
    known.set(key, [...(known.get(key) ?? []), entry])
  }
  return [
    ...[...known.values()].map((entries) => {
      const surveyed = triaged.find((node) =>
        entryMatches(entries[0], node.pack, node.node),
      )
      return {
        item: knownBrokenItem(entries, surveyed),
        users: surveyed?.node.cloudUsers ?? 0,
      }
    }),
    ...triaged.flatMap((node) =>
      untriagedItem(node, isKnownBroken(baseline, node)).map((item) => ({
        item,
        users: node.node.cloudUsers ?? 0,
      })),
    ),
  ]
}

function packItems(features: Item[], survey: { item: Item; users: number }[]) {
  const featureOrder = [...new Set(features.map((item) => packKey(item.group)))]
  const displayName = new Map(
    features.map((item) => [packKey(item.group), item.group]),
  )
  const keys = [
    ...featureOrder,
    ...[...new Set(survey.map(({ item }) => packKey(item.group)))]
      .filter((key) => !featureOrder.includes(key))
      .toSorted(),
  ]
  return keys.flatMap((key) => {
    const name =
      displayName.get(key) ??
      survey.find(({ item }) => packKey(item.group) === key)!.item.group
    const nodes = survey
      .filter(({ item }) => packKey(item.group) === key)
      .toSorted(
        (a, b) => b.users - a.users || a.item.text.localeCompare(b.item.text),
      )
      .map(({ item }) => ({ ...item, group: name }))
    return [...features.filter((item) => packKey(item.group) === key), ...nodes]
  })
}

const currentRows = (sections: Section[], title: string) =>
  sections
    .filter((section) => section.title === title && !section.historical)
    .flatMap((section) => section.rows)

function groupTogether(items: Item[]) {
  const groups = [...new Set(items.map((item) => item.group))]
  return items.toSorted(
    (a, b) => groups.indexOf(a.group) - groups.indexOf(b.group),
  )
}

/** One row per test, grouped into the acceptance page's five categories: every pack feature test and known broken node (one list per pack), every required input and performance criterion, and every other test that fails. */
export function acceptanceItems(
  sections: Section[],
  triaged: TriagedNode[] | null,
  baseline: readonly BaselineEntry[],
): Item[] {
  const fromSection = (title: string) =>
    currentRows(sections, title).flatMap((row) => rowItem(title, row))
  const packs = packItems(
    fromSection(PACKS_SECTION),
    surveyItems(triaged ?? [], baseline),
  )
  const inputs = fromSection(INPUTS_SECTION)
  return [
    ...packs,
    ...CATEGORY_ORDER.slice(1, 4).flatMap((category) =>
      inputs.filter((item) => item.category === category),
    ),
    ...groupTogether(fromSection(PERFORMANCE_SECTION)),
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

function totalsOf(category: string, outcomes: Outcome[]): TestTotals {
  const count = (wanted: Outcome) =>
    outcomes.filter((outcome) => outcome === wanted).length
  return {
    category,
    total: outcomes.length,
    pass: count('PASS'),
    fail: count('FAIL'),
    noResult: count('NO RESULT'),
    skip: count('SKIP'),
  }
}

function allTotals(sections: Section[], items: Item[]): TestTotals[] {
  const rowOutcomes = (section: string, keep: (row: Row) => boolean) =>
    currentRows(sections, section)
      .filter((row) => counted(row) && keep(row))
      .map(outcomeOf)
  return [
    totalsOf(
      PACKS,
      items
        .filter((item) => item.category === PACKS)
        .map((item) => item.outcome),
    ),
    ...CATEGORY_ORDER.slice(1, 4).map((category) =>
      totalsOf(
        category,
        rowOutcomes(
          INPUTS_SECTION,
          (row) => categoryOf(INPUTS_SECTION, row.group) === category,
        ),
      ),
    ),
    totalsOf(
      PERFORMANCE,
      rowOutcomes(PERFORMANCE_SECTION, () => true),
    ),
  ]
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
        `<a href="https://linear.app/comfyorg/issue/${escapeHtml(id)}">${escapeHtml(id)}</a>`,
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
          `<div class="pair">${title}${image(shots.classic, 'Litegraph')}${image(shots.nodes2, 'Nodes 2.0')}</div>`,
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

const causeLinks = (causes: string[]) =>
  causes.length
    ? `<br><small>Cause: ${causes.map((code) => `<a href="#${escapeHtml(code)}">${escapeHtml(code)}</a>`).join(', ')}</small>`
    : ''

const notPassing = (item: Item) =>
  item.outcome === 'FAIL' || item.outcome === 'NO RESULT'

const notRunInThisMode = (item: Item) => item.skippedAs === NOT_RUN_HERE

const ISSUE_CELLS = {
  FAIL: '<td class="fail">FAIL</td>',
  PASS: '<td class="pass">PASS</td>',
  SKIP: '<td class="skip">SKIP</td>',
  NONE: '<td>—</td>',
} as const

function issueOutcome(
  issue: CompatibilityIssue,
  citing: Item[],
  broken: Item[],
): keyof typeof ISSUE_CELLS {
  if (issue.punted) return 'SKIP'
  if (citing.length === 0) return 'NONE'
  if (broken.length) return 'FAIL'
  return citing.every(notRunInThisMode) ? 'SKIP' : 'PASS'
}

function namesOf(items: Item[]) {
  const names = items.map((item) => `${item.group} · ${item.text}`)
  return names.length > 8
    ? `${names.slice(0, 8).join('; ')}; and ${names.length - 8} more`
    : names.join('; ')
}

function issueEffect(issue: CompatibilityIssue, citing: Item[]) {
  if (issue.punted) {
    const unmet = citing.filter((item) => item.outcome !== 'PASS')
    return unmet.length
      ? `${issue.punted}. ${unmet.length} of the ${citing.length} custom node tests that depend on it do not pass: ${namesOf(unmet)}.`
      : `${issue.punted}.`
  }
  const broken = citing.filter(notPassing)
  if (broken.length)
    return `Breaks ${broken.length} of the ${citing.length} custom node tests that depend on it: ${namesOf(broken)}.`
  if (citing.length && citing.every(notRunInThisMode))
    return `None of the ${citing.length} custom node tests that depend on it ran in this mode: ${namesOf(citing)}.`
  return citing.length
    ? `All ${citing.length} custom node tests that depend on it pass.`
    : 'No custom node test depends on it yet.'
}

const isBreaking = (issue: CompatibilityIssue, items: Item[]) =>
  !issue.punted &&
  items.some(
    (item) =>
      item.category === PACKS &&
      item.causes.includes(issue.code) &&
      notPassing(item),
  )

function issueRow(issue: CompatibilityIssue, items: Item[]) {
  const citing = items.filter(
    (item) => item.category === PACKS && item.causes.includes(issue.code),
  )
  const outcome = issueOutcome(issue, citing, citing.filter(notPassing))
  return `<tr id="${escapeHtml(issue.code)}" class="${outcome === 'FAIL' ? 'failing' : ''}"><td><b>${escapeHtml(issue.code)}</b> ${escapeHtml(issue.title)}</td>${ISSUE_CELLS[outcome]}<td>${escapeHtml(issue.detail)}<br><small>${escapeHtml(issueEffect(issue, citing))}</small></td><td>${ticketLinks(issue.ticket)}</td></tr>`
}

function issuesHtml(items: Item[]) {
  const failing = COMPATIBILITY_ISSUES.filter((issue) =>
    isBreaking(issue, items),
  ).length
  return `<h2>Nodes 2.0 features that custom nodes rely on: ${failing} of ${COMPATIBILITY_ISSUES.length} breaking custom nodes</h2>
<p>Each is a Litegraph behavior Nodes 2.0 does not provide yet. The custom node rows below cite the code of the cause where it is known. A feature passes once every custom node test that depends on it passes; its failures are counted once, in those custom node rows.</p>
<table>
<tr><th>Feature</th><th>Nodes 2.0</th><th>What breaks</th><th>Ticket</th></tr>
${COMPATIBILITY_ISSUES.map((issue) => issueRow(issue, items)).join('\n')}
</table>`
}

function itemRow(item: Item, screenshots: ReadonlyMap<string, Screenshots>) {
  const note = item.note ? `<br><small>${escapeHtml(item.note)}</small>` : ''
  const blocks =
    item.outcome === 'PASS' || item.outcome === 'SKIP'
      ? ''
      : item.blocks
        ? 'Yes'
        : 'No'
  return `<tr class="${item.blocks ? 'failing' : ''}"><td>${escapeHtml(item.text)}${note}</td><td>${item.priority ?? '—'}</td>${resultCell(item)}<td>${blocks}</td><td>${escapeHtml(item.detail)}${causeLinks(item.causes)}</td><td>${ticketLinks(item.ticket)}</td></tr>${comparison(item, screenshots)}`
}

function categoryHtml(
  totals: TestTotals,
  items: Item[],
  screenshots: ReadonlyMap<string, Screenshots>,
  unreliable?: string,
) {
  const blocking = items.filter((item) => item.blocks).length
  const rows = items
    .map((item, index) => {
      const heading =
        item.group && (index === 0 || items[index - 1].group !== item.group)
          ? `<tr><th colspan="6" class="group">${escapeHtml(item.group)}</th></tr>\n`
          : ''
      return heading + itemRow(item, screenshots)
    })
    .join('\n')
  const table = items.length
    ? `<table>
<tr><th>Test</th><th>Priority</th><th>Nodes 2.0</th><th>Blocks shipping</th><th>Measured</th><th>Ticket</th></tr>
${rows}
</table>`
    : '<p>Every test in this category passes.</p>'
  if (unreliable)
    return `<h2>${escapeHtml(totals.category)}: not counted</h2>
<p class="unreliable"><b>Unreliable this run, not counted in any total or in the verdict.</b> ${escapeHtml(unreliable)} The results below are for reference only.</p>
${table}`
  return `<h2>${escapeHtml(totals.category)}: ${totals.pass} of ${totals.total} pass, ${blocking} blocking</h2>
${table}`
}

function skipsHtml(items: Item[]) {
  const counts = [...SKIP_LABELS, NOT_RUN_HERE].map(
    (label) =>
      `${items.filter((item) => item.skippedAs === label).length} ${label}`,
  )
  return `<p>Skipped: ${escapeHtml(counts.join(', '))}.</p>`
}

const notCountedRow = (category: string) =>
  `<tr class="not-counted"><td>${escapeHtml(category)}</td><td colspan="5">Not counted: unreliable this run</td></tr>`

const totalsRow = (totals: TestTotals) =>
  `<tr><td>${escapeHtml(totals.category)}</td><td>${totals.total}</td><td class="pass">${totals.pass}</td><td class="fail">${totals.fail}</td><td>${totals.noResult}</td><td>${totals.skip}</td></tr>`

/** The acceptance page: PASS or FAIL, a summary of every test, then one row per test in the acceptance page's five categories. */
export function renderAcceptance(
  sections: Section[],
  triaged: TriagedNode[] | null,
  baseline: readonly BaselineEntry[],
  builds: string[],
  generatedAt: string,
  imageSource: (path: string) => string = (path) => path,
  unreliable: ReadonlyMap<string, string> = new Map(),
) {
  const items = acceptanceItems(sections, triaged, baseline).map((item) =>
    unreliable.has(item.category) ? { ...item, blocks: false } : item,
  )
  const blocking = items.filter((item) => item.blocks)
  const blockingWithoutShould = blocking.filter(
    (item) => item.priority !== 'SHOULD' || item.category === PACKS,
  )
  const allCategories = allTotals(sections, items)
  const probeGaps = (triaged ?? []).filter((node) => {
    const known = isKnownBroken(baseline, node)
    return node.findings.some(
      (item) =>
        item.status === 'unavailable' &&
        (known || !isWholeNodeGap(item.finding)),
    )
  }).length
  const totals = allCategories.filter(
    (entry) => !unreliable.has(entry.category),
  )
  const shown = new Set(
    items
      .filter((item) => item.outcome !== 'PASS' && item.outcome !== 'SKIP')
      .flatMap((item) => item.nodeTypes),
  )
  const source = (path: string | null) => (path ? imageSource(path) : null)
  const screenshots = new Map<string, Screenshots>(
    (triaged ?? [])
      .filter((node) => shown.has(node.node.type))
      .map((node) => [
        node.node.type,
        {
          classic: source(node.node.classic.image),
          nodes2: source(node.node.nodes2.image),
        },
      ]),
  )
  const overall = totalsOf(
    'All tests',
    totals.flatMap((entry) => [
      ...Array<Outcome>(entry.pass).fill('PASS'),
      ...Array<Outcome>(entry.fail).fill('FAIL'),
      ...Array<Outcome>(entry.noResult).fill('NO RESULT'),
      ...Array<Outcome>(entry.skip).fill('SKIP'),
    ]),
  )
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
tr.not-counted td { color: #777; }
p.unreliable { background: #fff4d6; border: 1px solid #e0b84a; padding: 8px; }
tr.overall td { font-weight: bold; }
.pair { display: inline-block; margin: 4px 16px 0 0; vertical-align: top; }
figure { display: inline-block; margin: 4px 8px 0 0; }
figure img { max-width: 320px; border: 1px solid #ccc; }
figcaption { font-size: 10pt; color: #555; }
</style>
</head>
<body>
<h1>Nodes 2.0 acceptance: ${word(blocking.length === 0)}</h1>
<p>Frontend ${escapeHtml([...new Set(builds)].join(', '))} · generated ${escapeHtml(generatedAt)}</p>
<p><b>${blocking.length === 0 ? 'Nothing blocks shipping.' : `To ship, fix the ${blocking.length} red rows.`}</b> A row blocks shipping when a required (MUST or SHOULD) criterion fails or has no result, or when a popular custom node has a bug. If the SHOULD failures in node inputs and performance are punted: ${word(blockingWithoutShould.length === 0)}.</p>
<h2>Summary of all tests</h2>
<table>
<tr><th>Category</th><th>Tests</th><th>Pass</th><th>Fail</th><th>No result</th><th>Skip</th></tr>
${allCategories.map((entry) => (unreliable.has(entry.category) ? notCountedRow(entry.category) : totalsRow(entry))).join('\n')}
<tr class="overall">${totalsRow(overall).slice(4)}
</table>
${skipsHtml(items.filter((item) => !unreliable.has(item.category)))}
${probeGaps ? `<p>Surveyed node types with probe points that could not be compared: ${probeGaps}. They do not block shipping; the <a href="layout.html">layout survey</a> lists them under "Could not compare".</p>` : ''}
<p>The categories are those of the <a href="https://app.notion.com/p/41d6d73d365081dd807ff7e3623109a8">acceptance criteria page</a>. Each pack lists its feature tests and then its node types the layout survey found broken, with Litegraph and Nodes 2.0 screenshots; a fixed node shows PASS and a node the team accepts shows SKIP. The input and performance categories list every required (MUST or SHOULD) criterion and any other test that fails. A required criterion with no test has no result and blocks. A test that runs only in another mode (with the upstream patches, or nightly) shows SKIP: not run in this mode. Criteria the team removed or exempted under the GTM gate are not counted.</p>
${issuesHtml(items)}
${CATEGORY_ORDER.map((category) =>
  categoryHtml(
    allCategories.find((entry) => entry.category === category)!,
    items.filter((item) => item.category === category),
    screenshots,
    unreliable.get(category),
  ),
).join('\n')}
</body>
</html>
`
}
