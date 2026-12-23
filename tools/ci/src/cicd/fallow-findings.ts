import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export interface CloneInstance {
  file: string
  start_line: number
  end_line: number
}

export interface ComplexityFinding {
  path: string
  name: string
  line: number
  cyclomatic: number
  crap: number
  severity: string
  introduced?: boolean
}

interface Attributed {
  introduced?: boolean
}

export interface FallowReport {
  error?: boolean
  message?: string
  exit_code?: number
  verdict?: string
  changed_files_count?: number
  duplication?: {
    clone_groups?: (Attributed & { instances?: CloneInstance[] })[]
  }
  complexity?: { findings?: ComplexityFinding[] }
  dead_code?: {
    unused_files?: (Attributed & { path?: string })[]
    unused_exports?: (Attributed & {
      path?: string
      export_name?: string
      line?: number
    })[]
  }
}

function escapeInlineMarkdown(value: string | number): string {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`')
    .replace(/\r?\n/g, ' ')
}

function asArray<T>(value: T[] | undefined): T[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (entry): entry is T => typeof entry === 'object' && entry !== null,
  )
}

function introducedOnly<T extends Attributed>(value: T[] | undefined): T[] {
  return asArray(value).filter((entry) => entry.introduced !== false)
}

export function renderCloneGroups(report: FallowReport): string[] {
  const groups = introducedOnly(report.duplication?.clone_groups)
  return groups.flatMap((group) => {
    const instances = asArray(group.instances)
    if (instances.length < 2) return []
    const sites = instances
      .map(
        (i) =>
          `\`${escapeInlineMarkdown(i.file)}:${escapeInlineMarkdown(i.start_line)}-${escapeInlineMarkdown(i.end_line)}\``,
      )
      .join('<br>')
    return [
      `| Duplication | ${instances.length}-way clone | ${sites} | Extract the shared fragment into one function the sites call. |`,
    ]
  })
}

export function renderComplexity(report: FallowReport): string[] {
  const findings = introducedOnly(report.complexity?.findings)
  return findings.map(
    (f) =>
      `| Complexity | \`${escapeInlineMarkdown(f.name)}()\` — cyclomatic ${escapeInlineMarkdown(f.cyclomatic)}, CRAP ${escapeInlineMarkdown(f.crap)} | \`${escapeInlineMarkdown(f.path)}:${escapeInlineMarkdown(f.line)}\` | Extract a branch, or raise branch coverage — CRAP is \`CC² × (1−cov)³ + CC\`, so either moves it. |`,
  )
}

export function renderDeadCode(report: FallowReport): string[] {
  const dc = report.dead_code
  const rows: string[] = []
  for (const file of introducedOnly(dc?.unused_files)) {
    if (file.path) {
      rows.push(
        `| Dead code | unused file | \`${escapeInlineMarkdown(file.path)}\` | Delete it, or declare it an entry point in \`.fallowrc.jsonc\`. |`,
      )
    }
  }
  for (const exp of introducedOnly(dc?.unused_exports)) {
    if (exp.path && exp.export_name) {
      rows.push(
        `| Dead code | unused export \`${escapeInlineMarkdown(exp.export_name)}\` | \`${escapeInlineMarkdown(exp.path)}${exp.line ? `:${escapeInlineMarkdown(exp.line)}` : ''}\` | Remove the export, or declare it in \`.fallowrc.jsonc\` if it is public API. |`,
      )
    }
  }
  return rows
}

export function renderReport(report: FallowReport): string {
  if (report.error === true) {
    return [
      'Fallow did not complete, so this PR was never actually audited — the',
      'red check is the tool failing, not a finding against your change.',
      '',
      `> ${escapeInlineMarkdown(report.message ?? 'no message reported')}`,
      '',
      'That is a CI problem rather than yours. Re-run the job; if it persists,',
      'the audit step in `.github/workflows/ci-fallow.yaml` needs a look.',
    ].join('\n')
  }

  const rows = [
    ...renderCloneGroups(report),
    ...renderComplexity(report),
    ...renderDeadCode(report),
  ]

  if (rows.length === 0) {
    return report.verdict === 'fail'
      ? [
          'Fallow reports a failing verdict, but this renderer found no findings it',
          'knows how to describe. Open the run log and the `Audit new findings`',
          'step — and please extend `tools/ci/src/cicd/fallow-findings.ts` so the next',
          'person does not have to.',
        ].join('\n')
      : 'No new findings.'
  }

  return [
    `Fallow reports these findings${
      report.changed_files_count
        ? ` for ${report.changed_files_count} changed files`
        : ''
    }. Only **new findings** can fail the check. An unused file or export can sit outside the changed files when this PR removed its last use.`,
    '',
    '| Kind | Finding | Where | Usual remedy |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    'Pre-existing findings are baselined in `.fallow-baselines/` and are not your',
    'responsibility — see [ADR-DEVEX-LINT-adopt-fallow-with-new-only-baselines](../../docs/adr/DEVEX-LINT-adopt-fallow-with-new-only-baselines.md).',
  ].join('\n')
}

export function readReport(path: string): FallowReport {
  if (!existsSync(path)) {
    throw new Error(`fallow results file not found: ${path}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (cause) {
    return {
      error: true,
      message: `could not parse ${path}: ${(cause as Error).message}`,
    }
  }
  if (parsed === null || typeof parsed !== 'object') {
    return { error: true, message: `unexpected fallow output in ${path}` }
  }
  return parsed
}

/* c8 ignore start */
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [, , resultsPath] = process.argv
  if (!resultsPath) {
    console.error('usage: fallow-findings.ts <fallow-results.json>')
    process.exit(2)
  }
  process.stdout.write(renderReport(readReport(resultsPath)))
}
/* c8 ignore stop */
