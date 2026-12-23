import { createHash } from 'node:crypto'
import {
  existsSync,
  writeFileSync,
  mkdirSync,
  unlinkSync,
  rmSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'

import type { Distribution } from '../devserver/distributions'
import { formatInitialFeatureFlags } from '../featureFlags'

export type RecordingTarget = 'local' | 'cloud'

interface TemplateOptions {
  workflow?: string
  testName: string
  featureFlags?: Record<string, unknown>
  target?: RecordingTarget
  storageStateFile?: string
}

export function storageStateKey(distribution?: Distribution): string {
  if (!distribution) return 'cloud'
  if (distribution.id !== 'custom') {
    return distribution.id
  }
  if (!distribution.backendUrl) return 'custom-unparsed'
  try {
    const { protocol, hostname, port, pathname } = new URL(
      distribution.backendUrl,
    )
    if ((protocol !== 'http:' && protocol !== 'https:') || !hostname) {
      return 'custom-unparsed'
    }
    const origin = `${protocol}//${hostname}${port ? `:${port}` : ''}${pathname}`
    const digest = createHash('sha256').update(origin).digest('hex')
    return `custom-${digest.slice(0, 16)}`
  } catch {
    return 'custom-unparsed'
  }
}

export function storageStatePath(distributionId: string): string {
  return join(homedir(), '.comfy-test', `storage-state.${distributionId}.json`)
}

export function removeLegacyCustomStorageState(storageStateFile: string): void {
  const legacyStorageStateFile = join(
    dirname(storageStateFile),
    'storage-state.custom.json',
  )
  if (storageStateFile !== legacyStorageStateFile) {
    try {
      rmSync(legacyStorageStateFile, { force: true })
    } catch {}
  }
}

export function ensureStorageStateDir(storageStateFile: string): void {
  mkdirSync(dirname(storageStateFile), { recursive: true, mode: 0o700 })
}

export const RECORDING_SPEC_BASENAME = '_recording-session'
const RECORDING_SPEC_FILENAME = `${RECORDING_SPEC_BASENAME}.spec.ts`
const RECORDED_CODE_FILENAME = '_recorded-code.txt'

function recordingSpecPath(browserTestsDir: string): string {
  return join(browserTestsDir, 'tests', RECORDING_SPEC_FILENAME)
}

export function recordedCodePath(browserTestsDir: string): string {
  return join(browserTestsDir, 'tests', RECORDED_CODE_FILENAME)
}

export function recordingTarget(distribution?: {
  needsLocalBackend: boolean
}): RecordingTarget {
  return !distribution || distribution.needsLocalBackend ? 'local' : 'cloud'
}

const FILE_HEADER = `/**
 * Auto-generated recording session.
 * This file is temporary — it will be deleted after recording.
 *
 * DO NOT COMMIT THIS FILE.
 */`

function recorderBlock(pageExpr: string, safeOutputPath: string): string {
  return `  interface RecorderEnabledContext {
    _enableRecorder(params: {
      language: string
      mode: string
      pauseOnNextStatement: boolean
      outputFile: string
    }): Promise<void>
  }
  try {
    await (
      ${pageExpr}.context() as unknown as RecorderEnabledContext
    )._enableRecorder({
      language: 'playwright-test',
      mode: 'inspecting',
      pauseOnNextStatement: false,
      outputFile: ${safeOutputPath}
    })
  } catch (error) {
    console.warn('Could not start the recorder toolbar:', error)
    await ${pageExpr}.pause()
  }
  await ${pageExpr}.pause()
`
}

function localTemplate(
  options: TemplateOptions,
  safeName: string,
  safeOutputPath: string,
): string {
  const workflowNameLiteral = JSON.stringify(options.workflow)
  const workflowLine = options.workflow
    ? `  await comfyPage.workflow.loadWorkflow(${workflowNameLiteral})\n  await comfyPage.nextFrame()\n`
    : ''

  const featureFlags = options.featureFlags
    ? formatInitialFeatureFlags(options.featureFlags)
    : ''
  const featureFlagsBlock = featureFlags ? `${featureFlags}\n\n` : ''

  return `${FILE_HEADER}
import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'

${featureFlagsBlock}test(${safeName}, async ({ comfyPage }) => {
${workflowLine}
${recorderBlock('comfyPage.page', safeOutputPath)}})
`
}

function cloudTemplate(
  options: TemplateOptions,
  safeName: string,
  safeOutputPath: string,
): string {
  const stateFile = options.storageStateFile
  const safeStateFile = stateFile ? JSON.stringify(stateFile) : undefined
  const reuseLoginBlock =
    stateFile && safeStateFile && existsSync(stateFile)
      ? `test.use({ storageState: ${safeStateFile} })

`
      : ''
  const persistLoginBlock = safeStateFile
    ? `  const persistLogin = setInterval(() => {
    void page
      .context()
      .storageState({ path: ${safeStateFile} })
      .catch(() => {})
  }, 5000)
  persistLogin.unref()
`
    : ''

  return `${FILE_HEADER}
import { test } from '@playwright/test'

${reuseLoginBlock}test(${safeName}, async ({ page }) => {
  await page.goto(process.env.PLAYWRIGHT_TEST_URL ?? 'http://localhost:5173')
${persistLoginBlock}  // The cloud app may show a sign-in screen first — sign in manually, then
  // record. Nothing is captured until the Record button is clicked, so the
  // recorder opens immediately rather than gating on app boot.
${recorderBlock('page', safeOutputPath)}})
`
}

export function generateRecordingTemplate(
  options: TemplateOptions,
  browserTestsDir: string,
): string {
  const filePath = recordingSpecPath(browserTestsDir)
  const outputPath = recordedCodePath(browserTestsDir)

  const safeName = JSON.stringify(`recording: ${options.testName}`)
  const safeOutputPath = JSON.stringify(outputPath)

  const code =
    options.target === 'cloud'
      ? cloudTemplate(options, safeName, safeOutputPath)
      : localTemplate(options, safeName, safeOutputPath)

  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, code)
  return filePath
}

export function cleanupRecordingTemplate(browserTestsDir: string): void {
  const filePath = recordingSpecPath(browserTestsDir)
  try {
    unlinkSync(filePath)
  } catch {}
}

export function cleanupRecordedCode(browserTestsDir: string): void {
  const filePath = recordedCodePath(browserTestsDir)
  try {
    unlinkSync(filePath)
  } catch {}
}
