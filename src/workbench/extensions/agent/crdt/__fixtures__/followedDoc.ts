import { mint } from '@comfyorg/comfy-multi-player'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { onTestFinished } from 'vitest'
import * as Y from 'yjs'

import { DocChangeCollector } from '@/workbench/extensions/agent/crdt/docChangeCollector'

export function followedDoc(workflow: WorkflowJSON, catalog: WidgetCatalog) {
  const host = mint(workflow, catalog)
  const doc = new Y.Doc()
  const collector = new DocChangeCollector(doc)
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(host))
  host.destroy()
  onTestFinished(() => {
    collector.destroy()
    doc.destroy()
  })
  return { doc, collector }
}
