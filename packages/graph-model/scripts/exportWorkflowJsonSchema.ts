import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'

import {
  nextWorkflowJsonSchema,
  workflowJsonSchemaVersion,
} from '../src/workflowJsonSchema'

const exportPath = fileURLToPath(
  new URL('../src/workflowJsonSchema.json', import.meta.url),
)

const committed: unknown = existsSync(exportPath)
  ? JSON.parse(readFileSync(exportPath, 'utf8'))
  : undefined
const next = nextWorkflowJsonSchema(committed)

const draftPath = `${exportPath}.tmp`
try {
  writeFileSync(draftPath, `${JSON.stringify(next, null, 2)}\n`)
  renameSync(draftPath, exportPath)
} catch (error) {
  rmSync(draftPath, { force: true })
  throw error
}
process.stdout.write(
  `Wrote workflow JSON Schema v${workflowJsonSchemaVersion(next)} to ${exportPath}\n`,
)
