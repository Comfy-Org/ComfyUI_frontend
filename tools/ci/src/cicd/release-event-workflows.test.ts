import { existsSync, readdirSync, readFileSync } from 'node:fs'

import { uniqBy } from 'es-toolkit'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'

const WORKFLOWS_DIR = '.github/workflows'
const SCRIPT_PATH = /(?:tools\/ci\/src|scripts)\/[\w./-]+\.(?:ts|sh|py)/g

const workflowSchema = z.object({
  on: z.record(z.string(), z.unknown()),
  jobs: z.record(
    z.string(),
    z.object({
      steps: z
        .array(
          z.object({
            uses: z.string().optional(),
            run: z.string().optional(),
            with: z.record(z.string(), z.unknown()).optional()
          })
        )
        .default([])
    })
  )
})

const releaseWorkflows = readdirSync(WORKFLOWS_DIR)
  .filter((file) => /\.ya?ml$/.test(file))
  .map((file) => ({
    file,
    workflow: workflowSchema.parse(
      parse(readFileSync(`${WORKFLOWS_DIR}/${file}`, 'utf8'))
    )
  }))
  .filter(({ workflow }) => 'release' in workflow.on)

const steps = releaseWorkflows.flatMap(({ file, workflow }) =>
  Object.values(workflow.jobs).flatMap((job) =>
    job.steps.map((step) => ({ file, step }))
  )
)

describe('release-triggered workflows', () => {
  it('covers the latest, stranded-commit and changelog workflows', () => {
    expect(releaseWorkflows.map(({ file }) => file)).toEqual(
      expect.arrayContaining([
        'release-enforce-latest.yaml',
        'release-slack-changelog.yaml',
        'release-stranded-check.yaml'
      ])
    )
  })

  it.for(
    steps.filter(({ step }) => step.uses?.startsWith('actions/checkout@'))
  )('$file checks out main, not the release tag', ({ step }) => {
    expect(step.with?.ref).toBe('main')
  })

  it.for(
    uniqBy(
      steps.flatMap(({ file, step }) =>
        [step.run ?? '', JSON.stringify(step.with ?? {})]
          .flatMap((text) => text.match(SCRIPT_PATH) ?? [])
          .map((script) => ({ file, script }))
      ),
      ({ file, script }) => `${file}:${script}`
    )
  )('$file invokes $script, which exists on main', ({ script }) => {
    expect(existsSync(script)).toBe(true)
  })
})
