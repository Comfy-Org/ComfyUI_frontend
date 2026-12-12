import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, onTestFinished } from 'vitest'
import { parse } from 'yaml'
import { z } from 'zod'

const step = z.object({
  id: z.string().optional(),
  run: z.string().optional(),
  with: z.record(z.string(), z.unknown()).optional()
})
const workflow = z
  .object({
    jobs: z.record(z.string(), z.object({ steps: z.array(step) }))
  })
  .parse(
    parse(readFileSync('.github/workflows/cloud-dispatch-cleanup.yaml', 'utf8'))
  )

const dispatchJobs = Object.entries(workflow.jobs).map(([name, job]) => {
  const payload = job.steps.find((s) => s.id === 'payload')?.run
  const dispatch = job.steps.find((s) => s.with?.['event-type'])
  if (!payload || !dispatch) throw new Error(`Malformed job ${name}`)
  return { name, payload, eventType: dispatch.with?.['event-type'] }
})

function runPayload(script: string, prNumber: string) {
  const directory = mkdtempSync(join(tmpdir(), 'cloud-cleanup-'))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  const output = join(directory, 'output')
  writeFileSync(output, '')
  const result = spawnSync('bash', ['--noprofile', '--norc', '-c', script], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      PR_NUMBER: prNumber,
      GITHUB_OUTPUT: output
    }
  })
  return { status: result.status, output: readFileSync(output, 'utf8') }
}

describe('cloud cleanup dispatch', () => {
  it('sends the environment and the static preview teardown events', () => {
    const eventTypes = dispatchJobs.map((job) => job.eventType)
    expect(eventTypes).toEqual(
      expect.arrayContaining([
        'frontend-preview-cleanup',
        'frontend-static-preview-cleanup'
      ])
    )
    expect(eventTypes).toHaveLength(2)
  })

  describe.for(dispatchJobs)('$name payload', ({ payload }) => {
    it('carries only the PR number as JSON', () => {
      const result = runPayload(payload, '42')
      expect(result.status).toBe(0)
      expect(result.output).toBe('json={"pr_number":"42"}\n')
    })

    it.for(['', '0', '042', '42 --dry-run', '42"}', '1234567890'])(
      'refuses %j without writing a payload',
      (prNumber) => {
        const result = runPayload(payload, prNumber)
        expect(result.status).toBe(1)
        expect(result.output).toBe('')
      }
    )
  })
})
