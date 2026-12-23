import fs from 'node:fs'
import path from 'node:path'

import type { WorkflowJSON04 } from '@comfyorg/graph-model/workflowSchema'
import { describe, expect, it } from 'vitest'

import { migrateLegacyRerouteNodes } from '@/utils/migration/migrateReroute'

describe('migrateReroute', () => {
  describe('migrateReroute snapshots', () => {
    const loadWorkflow = (filePath: string): WorkflowJSON04 => {
      const fullPath = path.resolve(__dirname, filePath)
      const fileContent = fs.readFileSync(fullPath, 'utf-8')
      return JSON.parse(fileContent) as WorkflowJSON04
    }

    it.for([
      'branching.json',
      'single_connected.json',
      'floating.json',
      'floating_branch.json',
    ])('should correctly migrate %s', async (fileName) => {
      const legacyWorkflow = loadWorkflow(
        `__fixtures__/reroute/legacy/${fileName}`,
      )

      const migratedWorkflow = migrateLegacyRerouteNodes(legacyWorkflow)

      await expect(
        JSON.stringify(migratedWorkflow, null, 2),
      ).toMatchFileSnapshot(`__fixtures__/reroute/native/${fileName}`)
    })
  })
})
