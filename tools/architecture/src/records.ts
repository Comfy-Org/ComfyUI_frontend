import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { z } from 'zod'

import { listDirectory, readJson } from './outcome'
import type { Outcome } from './outcome'
import { domainRecordSchema, exceptionLedgerSchema } from './schema'
import type { ArchitectureException, DomainRecord } from './schema'

const DOMAINS_DIRECTORY = 'docs/architecture/domains'
const RECORDS_DIRECTORY = `${DOMAINS_DIRECTORY}/records`
const LEDGER_PATH = `${DOMAINS_DIRECTORY}/exceptions.json`
const SOURCE_FILE = /\.(ts|tsx|vue)$/

export interface ArchitectureWarning {
  message: string
  file: string
}

export interface ArchitectureConfiguration {
  exceptions: ArchitectureException[]
  records: DomainRecord[]
  sourceFiles: string[]
  claims: Map<string, Claim>
  unclassifiedFiles: string[]
  warnings: ArchitectureWarning[]
}

function sourceRoots(repositoryRoot: string): Outcome<string[]> {
  const workspaces = ['packages', 'tools']
    .filter((directory) => existsSync(join(repositoryRoot, directory)))
    .map((directory) => ({
      directory,
      entries: listDirectory(repositoryRoot, directory, false),
    }))
  const errors = workspaces.flatMap(({ entries }) =>
    entries.ok ? [] : entries.errors,
  )
  if (errors.length) return { ok: false, errors }
  return {
    ok: true,
    value: [
      'src',
      ...workspaces
        .flatMap(({ directory, entries }) =>
          entries.ok
            ? entries.value.map((name) => `${directory}/${name}/src`)
            : [],
        )
        .filter((root) => existsSync(join(repositoryRoot, root))),
    ],
  }
}

function listSourceFiles(repositoryRoot: string): Outcome<string[]> {
  const roots = sourceRoots(repositoryRoot)
  if (!roots.ok) return roots
  const listed = roots.value.map((root) => ({
    root,
    entries: listDirectory(repositoryRoot, root, true),
  }))
  const errors = listed.flatMap(({ entries }) =>
    entries.ok ? [] : entries.errors,
  )
  if (errors.length) return { ok: false, errors }
  return {
    ok: true,
    value: listed
      .flatMap(({ root, entries }) =>
        entries.ok
          ? entries.value.map((filename) => `${root}/${filename}`)
          : [],
      )
      .filter((filename) => SOURCE_FILE.test(filename))
      .sort(),
  }
}

function matchesModulePath(filename: string, path: string): boolean {
  return path.endsWith('/**')
    ? filename.startsWith(path.slice(0, -2))
    : filename === path
}

type Module = DomainRecord['modules'][number]

export interface Claim {
  record: DomainRecord
  module: Module
}

const PRIVATE_DIRECTORY =
  /\/(?:__)?(?:tests?|stories|mocks?|fixtures?|private|internal)(?:__)?\//
const SUPPORT_FILE = /\.(?:test|spec|stories|story|mock|fixture)\.[^.]+$/

export function publicFiles(
  record: DomainRecord,
  claims: ReadonlyMap<string, Claim>,
): string[] {
  const owned = [...claims]
    .filter(([, claim]) => claim.record === record)
    .map(([file]) => file)
  return [
    ...new Set(
      record.publicEntryPoints.flatMap((entry) =>
        entry.endsWith('/**')
          ? owned.filter(
              (file) =>
                matchesModulePath(file, entry) &&
                SOURCE_FILE.test(file) &&
                !PRIVATE_DIRECTORY.test(file) &&
                !SUPPORT_FILE.test(file),
            )
          : [entry],
      ),
    ),
  ].filter(
    (file) =>
      !record.publicExcludes.some((path) => matchesModulePath(file, path)),
  )
}

const specificity = (path: string) =>
  path.endsWith('/**') ? path.length : Number.MAX_SAFE_INTEGER

/**
 * Every module, most specific path first: a file path outranks any directory,
 * and a deeper directory outranks a shallower one. A path only comes after
 * the paths it contains.
 */
export const modulesBySpecificity = (records: DomainRecord[]): Claim[] =>
  records
    .flatMap((record) => record.modules.map((module) => ({ record, module })))
    .toSorted((a, b) => specificity(b.module.path) - specificity(a.module.path))

const TEST_FILE = /\.test\.tsx?$/

function isFileModule({ module }: Claim) {
  return !module.path.endsWith('/**') && !TEST_FILE.test(module.path)
}

function withoutExtension(path: string) {
  return path.replace(/\.[^./]+$/, '')
}

function subjectOf(
  test: string,
  fileModules: Claim[],
  sourceStems: Set<string>,
): Claim | undefined {
  const stem = test.replace(TEST_FILE, '')
  if (sourceStems.has(stem))
    return fileModules.find(
      ({ module }) => withoutExtension(module.path) === stem,
    )
  return fileModules
    .filter(({ module }) =>
      test.startsWith(`${withoutExtension(module.path)}.`),
    )
    .toSorted((a, b) => b.module.path.length - a.module.path.length)[0]
}

function sourceStemsOf(sourceFiles: string[]) {
  return new Set(
    sourceFiles
      .filter((file) => !TEST_FILE.test(file))
      .map((file) => withoutExtension(file)),
  )
}

function withSubjectTests(
  records: DomainRecord[],
  sourceFiles: string[],
  sourceStems: Set<string>,
): DomainRecord[] {
  const named = new Set(
    records.flatMap(({ modules }) => modules.map(({ path }) => path)),
  )
  const fileModules = modulesBySpecificity(records).filter(isFileModule)
  const implied = new Map<Module, Module[]>()
  for (const test of sourceFiles) {
    if (!TEST_FILE.test(test) || named.has(test)) continue
    const subject = subjectOf(test, fileModules, sourceStems)
    if (!subject) continue
    implied.set(subject.module, [
      ...(implied.get(subject.module) ?? []),
      { path: test },
    ])
  }
  return records.map((record) => ({
    ...record,
    modules: record.modules.flatMap((module) => [
      module,
      ...(implied.get(module) ?? []),
    ]),
  }))
}

export const contains = (outer: string, inner: string) =>
  outer !== inner &&
  outer.endsWith('/**') &&
  inner.startsWith(outer.slice(0, -2))

/**
 * Maps each file to the most specific module path that matches it, so a
 * directory can claim everything below it while nested paths override parts
 * of it.
 */
function claimFiles(
  records: DomainRecord[],
  files: string[],
): Map<string, Claim> {
  const modules = modulesBySpecificity(records)
  const claims = new Map<string, Claim>()
  for (const file of files) {
    const claim = modules.find(({ module }) =>
      matchesModulePath(file, module.path),
    )
    if (claim) claims.set(file, claim)
  }
  return claims
}

function parseFile<T>(
  repositoryRoot: string,
  filename: string,
  schema: z.ZodType<T>,
): Outcome<T> {
  const json = readJson(repositoryRoot, filename)
  if (!json.ok) return json
  const result = schema.safeParse(json.value)
  if (result.success) return { ok: true, value: result.data }
  const issues = result.error.issues.map(
    ({ path, message }) => `  ${path.join('.') || '(root)'}: ${message}`,
  )
  return {
    ok: false,
    errors: [`${filename} is invalid:\n${issues.join('\n')}`],
  }
}

function loadRecordFiles(
  repositoryRoot: string,
): Outcome<{ filename: string; record: DomainRecord }[]> {
  const entries = listDirectory(repositoryRoot, RECORDS_DIRECTORY, false)
  if (!entries.ok) return entries
  const parsed = entries.value
    .filter((filename) => filename.endsWith('.domain.json'))
    .sort()
    .map((name) => `${RECORDS_DIRECTORY}/${name}`)
    .map((filename) => ({
      filename,
      record: parseFile(repositoryRoot, filename, domainRecordSchema),
    }))
  const errors = parsed.flatMap(({ record }) =>
    record.ok ? [] : record.errors,
  )
  if (errors.length) return { ok: false, errors }
  return {
    ok: true,
    value: parsed.flatMap(({ filename, record }) =>
      record.ok ? [{ filename, record: record.value }] : [],
    ),
  }
}

function duplicates(values: string[]): string[] {
  return [...new Set(values.filter((value, i) => values.indexOf(value) !== i))]
}

function referenceErrors(records: DomainRecord[]): string[] {
  return duplicates(records.map(({ id }) => id)).map(
    (id) => `Domain id ${id} is declared more than once`,
  )
}

function stalePathWarnings(
  records: { filename: string; record: DomainRecord }[],
  sourceFiles: string[],
  claims: Map<string, Claim>,
): ArchitectureWarning[] {
  const claimed = new Set([...claims.values()].map(({ module }) => module))
  return records.flatMap(({ filename, record }) =>
    record.modules
      .filter((module) => !claimed.has(module))
      .map(({ path }) => ({
        message: sourceFiles.some((f) => matchesModulePath(f, path))
          ? `${record.id} path claims no source files because more specific paths claim all of them: ${path}. Remove it from ${filename}.`
          : `${record.id} path matches no source files: ${path}. Remove or update it in ${filename}.`,
        file: filename,
      })),
  )
}

function redundantPathWarnings(
  records: { filename: string; record: DomainRecord }[],
  sourceFiles: string[],
  sourceStems: Set<string>,
): ArchitectureWarning[] {
  const modules = modulesBySpecificity(records.map(({ record }) => record))
  const fileModules = modules.filter(isFileModule)
  const named = new Set(modules.map(({ module }) => module.path))
  const prefixSubjects = new Set(
    sourceFiles
      .filter(
        (test) =>
          TEST_FILE.test(test) &&
          !named.has(test) &&
          !sourceStems.has(test.replace(TEST_FILE, '')),
      )
      .map((test) => subjectOf(test, fileModules, sourceStems)?.module),
  )
  return records.flatMap(({ filename, record }) =>
    record.modules.flatMap((module) => {
      const outer = modules.find((enclosing) =>
        contains(enclosing.module.path, module.path),
      )
      const subject =
        TEST_FILE.test(module.path) &&
        subjectOf(module.path, fileModules, sourceStems)
      return outer &&
        !subject &&
        !prefixSubjects.has(module) &&
        outer.record === record
        ? [
            {
              message: `${record.id} path repeats the domain of the enclosing ${outer.module.path}: ${module.path}. Remove it from ${filename}.`,
              file: filename,
            },
          ]
        : []
    }),
  )
}

function redundantTestWarnings(
  records: { filename: string; record: DomainRecord }[],
  sourceStems: Set<string>,
): ArchitectureWarning[] {
  const fileModules = modulesBySpecificity(
    records.map(({ record }) => record),
  ).filter(isFileModule)
  return records.flatMap(({ filename, record }) =>
    record.modules
      .filter(({ path }) => TEST_FILE.test(path))
      .flatMap((module) => {
        const subject = subjectOf(module.path, fileModules, sourceStems)
        return subject?.record === record
          ? [
              {
                message: `${record.id} path repeats the domain of its subject ${subject.module.path}: ${module.path}. Remove it from ${filename}.`,
                file: filename,
              },
            ]
          : []
      }),
  )
}

function overlapErrors(records: DomainRecord[]): string[] {
  const claimants = new Map<string, string[]>()
  for (const record of records) {
    for (const { path } of record.modules) {
      claimants.set(path, [...(claimants.get(path) ?? []), record.id])
    }
  }
  return [...claimants]
    .filter(([, domains]) => domains.length > 1)
    .map(
      ([path, domains]) =>
        `${path} is claimed by more than one module: ${domains.join(', ')}`,
    )
}

function referencedFileErrors(
  repositoryRoot: string,
  records: DomainRecord[],
  claims: Map<string, Claim>,
): string[] {
  return records.flatMap((record) => {
    const missing = [
      ...record.publicEntryPoints,
      ...record.publicExcludes,
      ...record.characterizationScenarios.flatMap(({ checks }) => checks),
      ...record.adrs,
    ].filter(
      (filename) =>
        !existsSync(join(repositoryRoot, filename.replace(/\/\*\*$/, ''))),
    )
    return [
      ...missing.map(
        (filename) => `${record.id} references missing file ${filename}`,
      ),
      ...record.publicEntryPoints
        .filter(
          (entry) =>
            !missing.includes(entry) &&
            ![...claims].some(
              ([file, claim]) =>
                claim.record === record && matchesModulePath(file, entry),
            ),
        )
        .map(
          (entry) =>
            `${record.id} public entry point is outside its modules: ${entry}`,
        ),
    ]
  })
}

export function loadArchitectureConfiguration(
  repositoryRoot: string,
): Outcome<ArchitectureConfiguration> {
  const recordFiles = loadRecordFiles(repositoryRoot)
  const ledger = parseFile(repositoryRoot, LEDGER_PATH, exceptionLedgerSchema)
  const sourceFiles = listSourceFiles(repositoryRoot)
  if (!recordFiles.ok || !ledger.ok || !sourceFiles.ok)
    return {
      ok: false,
      errors: [recordFiles, ledger, sourceFiles].flatMap((outcome) =>
        outcome.ok ? [] : outcome.errors,
      ),
    }
  const namedRecords = recordFiles.value.map(({ record }) => record)
  const sourceStems = sourceStemsOf(sourceFiles.value)
  const records = withSubjectTests(namedRecords, sourceFiles.value, sourceStems)
  const { exceptions } = ledger.value
  const claims = claimFiles(records, sourceFiles.value)
  const errors = [
    ...referenceErrors(namedRecords),
    ...overlapErrors(namedRecords),
    ...referencedFileErrors(
      repositoryRoot,
      records,
      claimFiles(
        records,
        records.flatMap((record) => record.publicEntryPoints),
      ),
    ),
    ...duplicates(exceptions.map(({ id }) => id)).map(
      (id) => `Exception id ${id} is declared more than once`,
    ),
  ]
  if (errors.length) return { ok: false, errors }
  return {
    ok: true,
    value: {
      exceptions,
      records,
      sourceFiles: sourceFiles.value,
      claims,
      unclassifiedFiles: sourceFiles.value.filter((file) => !claims.has(file)),
      warnings: [
        ...stalePathWarnings(recordFiles.value, sourceFiles.value, claims),
        ...redundantPathWarnings(
          recordFiles.value,
          sourceFiles.value,
          sourceStems,
        ),
        ...redundantTestWarnings(recordFiles.value, sourceStems),
      ],
    },
  }
}
