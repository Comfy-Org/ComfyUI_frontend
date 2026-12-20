import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { groupBy, partition } from 'es-toolkit'
import { z } from 'zod'

import {
  MACHINE_INSTRUCTIONS,
  laterLines,
} from '../tools/oxlint-plugins/noComments'

const repoRoot = path.resolve(import.meta.dirname, '..')
const oxlintEntry = path.join(repoRoot, 'node_modules/oxlint/bin/oxlint')

const reportSchema = z.object({
  diagnostics: z.array(
    z.object({
      message: z.string(),
      code: z.string().optional(),
      filename: z.string(),
      labels: z.array(
        z.object({
          span: z.object({
            offset: z.number(),
            length: z.number(),
            line: z.number(),
          }),
        }),
      ),
    }),
  ),
})

const oxlintConfigSchema = z.object({
  ignorePatterns: z.array(z.string()),
  overrides: z.array(
    z.object({
      files: z.array(z.string()),
      rules: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
})

interface ReportedComment {
  file: string
  line: number
  start: number
  end: number
  text: string
  withProse: boolean
}

function excludedPatterns(): string[] {
  const config = oxlintConfigSchema.parse(
    JSON.parse(readFileSync(path.join(repoRoot, '.oxlintrc.json'), 'utf8')),
  )
  const off = config.overrides.flatMap((override) =>
    override.rules?.['comfy/no-comments'] === 'off' ? override.files : [],
  )
  return [...config.ignorePatterns, ...off]
}

type Diagnostic = z.infer<typeof reportSchema>['diagnostics'][number]

function reportedComment({
  filename,
  message,
  labels,
}: Diagnostic): ReportedComment[] {
  const span = labels.at(0)?.span
  if (!span) return []
  const bytes = readFileSync(path.join(repoRoot, filename))
  const start = bytes.subarray(0, span.offset).toString().length
  const text = bytes.subarray(span.offset, span.offset + span.length).toString()
  return [
    {
      file: filename,
      line: span.line,
      start,
      end: start + text.length,
      text,
      withProse: message.startsWith('Keep the machine instruction'),
    },
  ]
}

interface Census {
  comments: ReportedComment[]
  unparsed: string[]
}

function listComments(paths: string[]): Census {
  const workDir = mkdtempSync(path.join(tmpdir(), 'comment-purge-'))
  try {
    writeFileSync(
      path.join(workDir, 'census.ts'),
      `import { noComments } from ${JSON.stringify(path.join(repoRoot, 'tools/oxlint-plugins/noComments.ts'))}\nexport default { meta: { name: 'comment-census' }, rules: { all: noComments } }\n`,
    )
    writeFileSync(
      path.join(workDir, 'config.json'),
      JSON.stringify({
        plugins: [],
        categories: { correctness: 'off' },
        jsPlugins: ['./census.ts'],
        rules: { 'comment-census/all': 'error' },
      }),
    )
    const result = spawnSync(
      process.execPath,
      [
        oxlintEntry,
        '-c',
        path.join(workDir, 'config.json'),
        '-f',
        'json',
        ...paths,
      ],
      { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 },
    )
    const report = reportSchema.parse(JSON.parse(result.stdout))
    const excluded = excludedPatterns()
    const [census, failures] = partition(
      report.diagnostics.filter(
        ({ filename }) =>
          filename !== '' &&
          !excluded.some((pattern) => path.matchesGlob(filename, pattern)),
      ),
      ({ code }) => code?.includes('comment-census') ?? false,
    )
    return {
      comments: census.flatMap(reportedComment),
      unparsed: failures.map(
        ({ filename, message }) => `${filename}: ${message}`,
      ),
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

function innerText(comment: string): string {
  if (comment.startsWith('//')) return comment.slice(2).trim()
  return comment
    .slice(2, -2)
    .replace(/^\*/, '')
    .split('\n')
    .map((line) => line.replace(/^\s*\*?\s?/, ''))
    .join('\n')
    .trim()
}

function directivesIn(pattern: RegExp, text: string): string[] {
  if (text === '') return []
  const match = pattern.exec(text)
  const lineEnd = text.indexOf('\n', match?.[0].length ?? 0)
  const rest = lineEnd === -1 ? '' : text.slice(lineEnd + 1).trimStart()
  const directive = match?.[0].replace(/\s*-+$/, '').trim()
  return [...(directive ? [directive] : []), ...directivesIn(pattern, rest)]
}

const LINE_TERMINATOR = /[\n\r\u2028\u2029]/

function withoutProse(comment: string, indent: string): string {
  const text = innerText(comment)
  const instruction =
    MACHINE_INSTRUCTIONS.find(({ pattern }) => pattern.test(text)) ??
    MACHINE_INSTRUCTIONS.find(({ pattern }) =>
      laterLines(text).some((line) => pattern.test(line)),
    )
  if (!instruction) return comment
  const lines = directivesIn(instruction.pattern, text).flatMap((found) =>
    found.split(/\s*\n\s*/),
  )
  if (comment.startsWith('///')) return `//${lines[0]}`
  if (comment.startsWith('//')) return `// ${lines[0]}`
  const open = comment.startsWith('/**') ? '/**' : '/*'
  if (lines.length === 1 && !LINE_TERMINATOR.test(comment))
    return `${open} ${lines[0]} */`
  if (open === '/*') return `/* ${lines.join(`\n${indent}`)}\n${indent}*/`
  return [
    open,
    ...lines.map((line) => `${indent} * ${line}`),
    `${indent} */`,
  ].join('\n')
}

function commentLine(source: string, comment: ReportedComment) {
  const lineStart = source.lastIndexOf('\n', comment.start - 1) + 1
  const newline = source.indexOf('\n', comment.end)
  const lineEnd = newline === -1 ? source.length : newline
  return {
    lineStart,
    lineEnd,
    before: source.slice(lineStart, comment.start),
    after: source.slice(comment.end, lineEnd),
  }
}

function separator(before: string): string {
  return before.trim() !== '' && !/\s$/.test(before) ? ' ' : ''
}

function removeInlineComment(source: string, comment: ReportedComment): string {
  const { lineStart, lineEnd, before, after } = commentLine(source, comment)
  if (before.trim() === '' && after.trim() === '') {
    return source.slice(0, lineStart) + source.slice(lineEnd + 1)
  }
  if (after.trim() === '') {
    return (
      source.slice(0, lineStart) + before.trimEnd() + source.slice(comment.end)
    )
  }
  const gap =
    LINE_TERMINATOR.test(comment.text) && before.trim() !== ''
      ? '\n'
      : separator(before)
  return (
    source.slice(0, comment.start) +
    gap +
    source.slice(comment.end).replace(/^[ \t]+/, '')
  )
}

function removeComment(source: string, comment: ReportedComment): string {
  if (!comment.withProse) return removeInlineComment(source, comment)
  const { before } = commentLine(source, comment)
  return (
    source.slice(0, comment.start) +
    withoutProse(comment.text, /^[ \t]*/.exec(before)?.[0] ?? '') +
    source.slice(comment.end)
  )
}

function deleteComments(comments: ReportedComment[]): number {
  const byFile = Object.entries(groupBy(comments, (comment) => comment.file))
  for (const [file, fileComments] of byFile) {
    const fullPath = path.join(repoRoot, file)
    const updated = fileComments
      .toSorted((a, b) => b.start - a.start)
      .reduce(removeComment, readFileSync(fullPath, 'utf8'))
    writeFileSync(fullPath, updated)
  }
  return byFile.length
}

const [command, ...paths] = process.argv.slice(2)
if ((command !== 'list' && command !== 'delete') || paths.length === 0) {
  console.error('Usage: comment-purge (list | delete) <path>...')
  process.exit(2)
}
const { comments, unparsed } = listComments(paths)
if (unparsed.length > 0) {
  console.error(`Could not parse:\n${unparsed.join('\n')}`)
  process.exit(1)
}
if (command === 'list') {
  process.stdout.write(
    comments
      .map(({ file, line, text }) =>
        [file, line, JSON.stringify(text)].join('\t'),
      )
      .join('\n') + '\n',
  )
} else {
  const files = deleteComments(comments)
  console.warn(`Deleted ${comments.length} comments in ${files} files`)
}
