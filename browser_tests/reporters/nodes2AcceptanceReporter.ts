import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import layoutBaseline from '@e2e/fixtures/data/nodes2LayoutBaseline.json' with { type: 'json' }
import { renderAcceptance } from '@e2e/reporters/nodes2Acceptance/acceptancePage'
import type { LayoutData } from '@e2e/reporters/nodes2Acceptance/layout'
import {
  baselineForRun,
  readBaseline,
  triageNode,
} from '@e2e/reporters/nodes2Acceptance/layoutBaseline'
import { renderLayoutGallery } from '@e2e/reporters/nodes2Acceptance/layoutGallery'
import type {
  ProjectData,
  RecordedTest,
  Renderer,
} from '@e2e/reporters/nodes2Acceptance/report'
import {
  failedInSetup,
  isAcceptanceProject,
  orderedSections,
  renderReport,
  summarizeError,
} from '@e2e/reporters/nodes2Acceptance/report'
import {
  REPORT_DIR as OUTPUT_DIR,
  REPORT_ROOT,
} from '@e2e/reporters/nodes2Acceptance/reportDir'
import {
  withReportLock,
  writeReportFile,
} from '@e2e/reporters/nodes2Acceptance/reportFiles'
import type {
  RunEntry,
  RunPage,
} from '@e2e/reporters/nodes2Acceptance/runIndex'
import { renderRunIndex } from '@e2e/reporters/nodes2Acceptance/runIndex'
import type { Build } from '@e2e/reporters/nodes2Acceptance/runMode'
import {
  buildLabel,
  runModeFrom,
} from '@e2e/reporters/nodes2Acceptance/runMode'
import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from '@playwright/test/reporter'

function currentCommit() {
  if (process.env.NODES2_ACCEPTANCE_BUILD)
    return process.env.NODES2_ACCEPTANCE_BUILD
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 10)
  try {
    return execSync('git rev-parse --short=10 HEAD', {
      encoding: 'utf8',
    }).trim()
  } catch {
    return 'unknown'
  }
}

function rendererOf(tags: string[], describe: string): Renderer {
  if (tags.includes('@vue-nodes')) return 'nodes2'
  return /(: | on )classic\b/.test(describe) ? 'classic' : 'both'
}

function perfMeasurements(test: TestCase, result: TestResult): string[] {
  return [...test.annotations, ...result.annotations].flatMap((annotation) =>
    annotation.type === 'perf' && annotation.description
      ? [annotation.description]
      : [],
  )
}

function record(test: TestCase, result: TestResult): RecordedTest {
  const [, , file, ...rest] = test.titlePath()
  const describe = rest.slice(0, -1).join(' › ')
  return {
    file: path.basename(file),
    describe,
    title: test.title,
    renderer: rendererOf(test.tags, describe),
    status: result.status,
    error: summarizeError(result.error?.message ?? ''),
    measurements: perfMeasurements(test, result),
    failedInSetup: failedInSetup(result.steps),
  }
}

function readJsonFiles<T>(dataDir: string): T[] {
  if (!fs.existsSync(dataDir)) return []
  return fs
    .readdirSync(dataDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) =>
      JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8')),
    )
}

const readAllProjectData = () =>
  readJsonFiles<ProjectData>(path.join(OUTPUT_DIR, 'data'))

function runBaseline(layout: LayoutData[]) {
  const surveyedIn = new Map(layout.map((data) => [data.pack, data.mode]))
  return baselineForRun(
    readBaseline(layoutBaseline),
    (pack) => surveyedIn.get(pack) ?? runModeFrom(process.env),
  )
}

function writeLayoutGallery() {
  const layout = readJsonFiles<LayoutData>(
    path.join(OUTPUT_DIR, 'layout', 'data'),
  )
  if (layout.length === 0) return false
  writeReportFile(
    path.join(OUTPUT_DIR, 'layout.html'),
    renderLayoutGallery(layout, runBaseline(layout)),
  )
  return true
}

function writeAcceptancePage(generatedAt: string) {
  const projects = readAllProjectData()
  const layout = readJsonFiles<LayoutData>(
    path.join(OUTPUT_DIR, 'layout', 'data'),
  )
  const baseline = runBaseline(layout)
  const triaged = layout.length
    ? layout.flatMap((data) =>
        data.nodes.map((node) => triageNode(data.pack, node, baseline)),
      )
    : null
  writeReportFile(
    path.join(OUTPUT_DIR, 'acceptance.html'),
    renderAcceptance(
      orderedSections(projects, currentCommit()),
      triaged,
      baseline,
      [...projects, ...layout].filter((data) => data.commit).map(buildLabel),
      generatedAt,
      inlineImage,
    ),
  )
}

function inlineImage(relativePath: string) {
  const file = path.join(OUTPUT_DIR, relativePath)
  if (!fs.existsSync(file)) return relativePath
  return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`
}

const subfolders = (folder: string) =>
  fs.existsSync(folder)
    ? fs
        .readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : []

function buildsIn(folder: string) {
  const builds = [
    ...readJsonFiles<Build>(path.join(folder, 'data')),
    ...readJsonFiles<Build>(path.join(folder, 'layout', 'data')),
  ]
    .filter((data) => data.commit)
    .map(buildLabel)
  return [...new Set(builds)]
}

function runPage(root: string, folder: string): RunPage {
  const absolute = path.join(root, folder)
  return {
    folder,
    report: fs.existsSync(path.join(absolute, 'report.html')),
    gallery: fs.existsSync(path.join(absolute, 'layout.html')),
    acceptance: fs.existsSync(path.join(absolute, 'acceptance.html')),
    builds: buildsIn(absolute),
  }
}

function runEntry(run: string): RunEntry {
  const folder = path.join(REPORT_ROOT, run)
  const aboutFile = path.join(folder, 'about.txt')
  return {
    run,
    about: fs.existsSync(aboutFile)
      ? fs.readFileSync(aboutFile, 'utf8').trim()
      : '',
    pages: [
      runPage(REPORT_ROOT, run),
      ...subfolders(folder).map((variant) =>
        runPage(REPORT_ROOT, path.join(run, variant)),
      ),
    ],
  }
}

function writeRunIndex() {
  const relative = path.relative(REPORT_ROOT, OUTPUT_DIR)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    writeReportFile(
      path.join(OUTPUT_DIR, 'index.html'),
      renderRunIndex([
        { run: '.', about: '', pages: [runPage(OUTPUT_DIR, '.')] },
      ]),
    )
    return
  }
  writeReportFile(
    path.join(REPORT_ROOT, 'index.html'),
    renderRunIndex(subfolders(REPORT_ROOT).map(runEntry)),
  )
}

function writeProjectData(
  byProject: Map<string, RecordedTest[]>,
  commit: string,
  finishedAt: string,
) {
  fs.mkdirSync(path.join(OUTPUT_DIR, 'data'), { recursive: true })
  for (const [project, tests] of byProject) {
    const data: ProjectData = {
      project,
      commit,
      mode: runModeFrom(process.env),
      finishedAt,
      tests,
    }
    writeReportFile(
      path.join(OUTPUT_DIR, 'data', `${project}.json`),
      JSON.stringify(data, null, 2),
    )
  }
}

function writeReport(finishedAt: string) {
  const all = readAllProjectData()
  writeReportFile(
    path.join(OUTPUT_DIR, 'report.html'),
    renderReport(
      orderedSections(all, currentCommit()),
      all.filter((data) => data.commit).map(buildLabel),
      `${finishedAt.slice(0, 16).replace('T', ' ')} UTC`,
    ),
  )
}

export default class Nodes2AcceptanceReporter implements Reporter {
  private readonly byProject = new Map<string, RecordedTest[]>()

  onTestEnd(test: TestCase, result: TestResult) {
    const project = test.parent.project()?.name ?? ''
    if (!isAcceptanceProject(project)) return
    this.byProject.set(project, [
      ...(this.byProject.get(project) ?? []),
      record(test, result),
    ])
  }

  async onEnd(result: FullResult) {
    if (
      result.status === 'interrupted' ||
      (this.byProject.size === 0 &&
        !fs.existsSync(path.join(OUTPUT_DIR, 'layout', 'data')))
    )
      return
    await withReportLock(() => {
      const wroteGallery = writeLayoutGallery()
      if (this.byProject.size > 0) {
        const finishedAt = new Date().toISOString()
        writeProjectData(this.byProject, currentCommit(), finishedAt)
        writeReport(finishedAt)
      }
      if (wroteGallery || this.byProject.size > 0) {
        writeAcceptancePage(
          `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
        )
        writeRunIndex()
      }
    })
  }
}
