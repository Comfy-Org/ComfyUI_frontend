import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

import ts from 'typescript'

import { isMainModule } from '../isMainModule'
import { setOutput } from './actions-output'

const TEST_FUNCTION = /^(it|test|wstest|fixture)$|(Test|Fixture)$/
const CASE_MODIFIERS = new Set([
  'only',
  'skip',
  'fixme',
  'fail',
  'fails',
  'concurrent',
  'sequential',
  'each',
  'for',
  'skipIf',
  'runIf',
])
const BILLING_WEB = 'apps/billing-web/'
const PROJECT_VARIANTS: Partial<Record<string, string>> = {
  chromium: 'localhost',
  'chromium-2x': 'localhost',
  'chromium-0.5x': 'localhost',
  'mobile-chrome': 'localhost',
  cloud: 'cloud',
  'mobile-safari': 'cloud',
  desktop: 'desktop',
}

interface PlaywrightRun {
  variant: string
  projects: string[]
  targets: string[]
}

export interface ListedSpec {
  target: string
  project: string
}

interface ListedSuite {
  suites?: ListedSuite[]
  specs?: {
    file: string
    line: number
    tests: { projectName: string }[]
  }[]
}

function calleeChain(node: ts.Node): string[] {
  if (ts.isIdentifier(node)) return [node.text]
  if (ts.isPropertyAccessExpression(node))
    return [...calleeChain(node.expression), node.name.text]
  if (ts.isCallExpression(node)) return calleeChain(node.expression)
  if (ts.isTaggedTemplateExpression(node)) return calleeChain(node.tag)
  return []
}

function tokens(node: ts.Node, file: ts.SourceFile): string {
  const children = node.getChildren(file)
  if (!children.length) return node.getText(file)
  return children.map((child) => tokens(child, file)).join(' ')
}

function localNames(file: ts.SourceFile) {
  const aliases = new Set<string>()
  const suites = new Set(['suite'])
  function visit(node: ts.Node) {
    if (
      ts.isImportSpecifier(node) &&
      node.propertyName &&
      TEST_FUNCTION.test(node.propertyName.text)
    )
      aliases.add(node.name.text)
    if (ts.isImportSpecifier(node) && node.propertyName?.text === 'describe')
      suites.add(node.name.text)
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const chain = calleeChain(node.initializer)
      if (TEST_FUNCTION.test(chain[0]) && chain.at(-1) === 'extend')
        aliases.add(node.name.getText(file))
    }
    node.forEachChild(visit)
  }
  visit(file)
  return { aliases, suites }
}

function isTestCase(node: ts.CallExpression, aliases: Set<string>) {
  const [root, ...modifiers] = calleeChain(node.expression)
  return (
    (TEST_FUNCTION.test(root) || aliases.has(root)) &&
    modifiers.every((modifier) => CASE_MODIFIERS.has(modifier)) &&
    (node.arguments.slice(1).some((argument) => ts.isFunctionLike(argument)) ||
      isTitleWithNamedBody(node.arguments))
  )
}

function isTitleWithNamedBody(args: ts.NodeArray<ts.Expression>) {
  if (args.length < 2) return false
  const [title, body] = args
  return (
    (ts.isStringLiteralLike(title) || ts.isTemplateExpression(title)) &&
    ts.isIdentifier(body)
  )
}

function enclosingContext(
  node: ts.Node,
  file: ts.SourceFile,
  suites: Set<string>,
): string[] {
  if (ts.isIterationStatement(node, false))
    return node
      .getChildren(file)
      .filter((part) => part !== node.statement)
      .map((part) => tokens(part, file))
  if (!ts.isCallExpression(node)) return []
  const chain = calleeChain(node.expression)
  if (chain.includes('describe') || suites.has(chain[0]))
    return [node.expression, ...node.arguments]
      .filter((part) => !ts.isFunctionLike(part))
      .map((part) => tokens(part, file))
  const isLoop = ['forEach', 'map'].includes(chain.at(-1) ?? '')
  if (!isLoop) return []
  const bindings = node.arguments.flatMap((argument) =>
    ts.isFunctionLike(argument) ? [...argument.parameters] : [],
  )
  return [node.expression, ...bindings].map((part) => tokens(part, file))
}

function testCases(path: string, source: string) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const cases: { line: number; identity: string }[] = []
  const { aliases, suites } = localNames(file)
  function visit(node: ts.Node, context: string[]) {
    if (ts.isCallExpression(node) && isTestCase(node, aliases)) {
      cases.push({
        line: file.getLineAndCharacterOfPosition(node.expression.end).line + 1,
        identity: [...context, tokens(node, file)].join('\n'),
      })
      return
    }
    const inner = [...context, ...enclosingContext(node, file, suites)]
    node.forEachChild((child) => visit(child, inner))
  }
  visit(file, [])
  return cases
}

/** Lines of the test cases in `head` that are new or edited since `base`. */
export function changedTestLines(path: string, base: string, head: string) {
  const unmatched = new Map<string, number>()
  for (const { identity } of testCases(path, base))
    unmatched.set(identity, (unmatched.get(identity) ?? 0) + 1)
  const lines = testCases(path, head)
    .filter(({ identity }) => {
      const count = unmatched.get(identity) ?? 0
      unmatched.set(identity, count - 1)
      return count <= 0
    })
    .map(({ line }) => line)
  return [...new Set(lines)]
}

function runnerFor(path: string) {
  if (/^(browser_tests|apps\/billing-web\/e2e)\/.*\.spec\.ts$/.test(path))
    return 'playwright'
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(path) ? 'vitest' : undefined
}

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
}

function changedFiles(cwd: string, base: string, head: string) {
  const fields = git(
    cwd,
    'diff',
    '--name-status',
    '-z',
    '-M',
    '--diff-filter=AMR',
    base,
    head,
  ).split('\0')
  const files: { path: string; basePath?: string }[] = []
  for (let index = 0; fields[index];) {
    const status = fields[index++]
    const first = fields[index++]
    const path = status.startsWith('R') ? fields[index++] : first
    files.push({ path, basePath: status === 'A' ? undefined : first })
  }
  return files
}

export function findChangedTests(cwd: string, base: string, head: string) {
  const found = { vitest: [] as string[], playwright: [] as string[] }
  for (const { path, basePath } of changedFiles(cwd, base, head)) {
    const runner = runnerFor(path)
    if (!runner) continue
    const before =
      basePath && runnerFor(basePath) === runner
        ? git(cwd, 'show', `${base}:${basePath}`)
        : ''
    const after = git(cwd, 'show', `${head}:${path}`)
    found[runner].push(
      ...changedTestLines(path, before, after).map((line) => `${path}:${line}`),
    )
  }
  return found
}

export function planPlaywright(targets: string[], listed: ListedSpec[]) {
  const billing = targets.filter((target) => target.startsWith(BILLING_WEB))
  const runs: PlaywrightRun[] = billing.length
    ? [{ variant: 'billing-web', projects: ['chromium'], targets: billing }]
    : []
  const covered = new Set(billing)
  for (const { target, project } of listed) {
    const variant = PROJECT_VARIANTS[project]
    if (!variant) continue
    const run = runs.find((candidate) => candidate.variant === variant) ?? {
      variant,
      projects: [],
      targets: [],
    }
    if (!runs.includes(run)) runs.push(run)
    if (!run.projects.includes(project)) run.projects.push(project)
    if (!run.targets.includes(target)) run.targets.push(target)
    covered.add(target)
  }
  return { runs, skipped: targets.filter((target) => !covered.has(target)) }
}

/** Playwright file filters are regular expressions matched on absolute paths. */
export function playwrightFilter(cwd: string, target: string) {
  return resolve(cwd, target).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
}

function listPlaywright(cwd: string, targets: string[]): ListedSpec[] {
  const specs = targets.filter((target) => !target.startsWith(BILLING_WEB))
  if (!specs.length) return []
  const output = execFileSync(
    'pnpm',
    [
      'exec',
      'playwright',
      'test',
      '--list',
      '--reporter=json',
      '--pass-with-no-tests',
      ...specs.map((target) => playwrightFilter(cwd, target)),
    ],
    { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  )
  const report: ListedSuite & { config: { rootDir: string } } =
    JSON.parse(output)
  const flatten = (suite: ListedSuite): ListedSpec[] => [
    ...(suite.suites ?? []).flatMap(flatten),
    ...(suite.specs ?? []).flatMap(({ file, line, tests }) =>
      tests.map(({ projectName }) => ({
        target: `browser_tests/${file}:${line}`,
        project: projectName,
      })),
    ),
  ]
  return flatten(report)
}

if (isMainModule(import.meta.url)) {
  const [base = 'HEAD^1', head = 'HEAD'] = process.argv.slice(2)
  const cwd = process.cwd()
  const { vitest, playwright } = findChangedTests(cwd, base, head)
  const { runs, skipped } = planPlaywright(
    playwright,
    listPlaywright(cwd, playwright),
  )
  process.stdout.write(
    `Changed Vitest tests: ${vitest.join(' ') || 'none'}\n` +
      `Changed Playwright tests: ${playwright.join(' ') || 'none'}\n`,
  )
  for (const target of skipped)
    process.stdout.write(
      `::warning::${target} runs in no Playwright project this job can start, so it is not repeated\n`,
    )
  setOutput('vitest', JSON.stringify(vitest))
  setOutput('playwright', JSON.stringify(runs))
}
