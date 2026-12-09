import { defineStore } from 'pinia'

import {
  extPromptStages,
  notifyExtQueueAfterRun,
  notifyExtQueueRejected,
  tryExtImportWorkflow
} from '@/platform/extApi/registryAccess'
import type { PromptBuildHooks } from '@/utils/executionUtil'

import type {
  ImportedWorkflow,
  VersionHost,
  VersionNotices
} from './shared/versionHost'
import { useComfyApiStore } from './v4/comfyApiStore'

/** A prompt the backend accepted in one run call. */
export interface AcceptedPrompt {
  readonly promptId: string
  readonly nodeCount: number
}

/** The host's one door into the node API: each call reaches every published version, oldest first. */
export const useNodeApiHost = defineStore('nodeApiHost', () =>
  createNodeApiHost([useComfyApiStore()])
)

export function createNodeApiHost(versions: readonly VersionHost[]) {
  const toEach =
    <K extends keyof VersionNotices>(call: K) =>
    (...args: Parameters<VersionNotices[K]>) => {
      for (const version of versions)
        Reflect.apply(version[call], version, args)
    }

  const calls = {
    provideCanvas: toEach('provideCanvas'),
    publish: toEach('publish'),
    markReady: toEach('markReady'),
    providePacks: toEach('providePacks'),
    endDocument: toEach('endDocument'),
    loadEnded: toEach('loadEnded'),
    beginDocument: toEach('beginDocument'),
    startHistoryRestore: toEach('startHistoryRestore'),
    beforeHistoryRestore: toEach('beforeHistoryRestore'),
    afterHistoryRestore: toEach('afterHistoryRestore'),
    workflowLoaded: () =>
      versions.map((version) => version.workflowLoaded()).includes(true),
    deliverPreview: toEach('deliverPreview'),
    async importWorkflowFile(
      file: File
    ): Promise<ImportedWorkflow | undefined> {
      for (const version of versions) {
        const read = await version.importWorkflowFile(file)
        if (read) return read
      }
      return tryExtImportWorkflow(file)
    }
  } satisfies Omit<VersionHost, 'queue' | 'frontendExecution'>

  const frontendExecution: PromptBuildHooks = {
    adoptNodes: (nodes) => {
      for (const { frontendExecution } of versions)
        frontendExecution.adoptNodes(nodes)
    },
    omittedInputs: (node) =>
      versions.flatMap(({ frontendExecution }) =>
        frontendExecution.omittedInputs(node)
      ),
    ...extPromptStages
  }

  return {
    ...calls,
    frontendExecution,
    queue: {
      promptsAccepted(
        graphId: string,
        requestId: number,
        prompts: readonly AcceptedPrompt[]
      ) {
        for (const { queue } of versions)
          for (const { promptId, nodeCount } of prompts)
            queue.promptSubmitted(requestId, promptId, nodeCount)
        notifyExtQueueAfterRun(
          graphId,
          prompts.map(({ promptId }) => promptId)
        )
      },
      promptRejected(graphId: string) {
        for (const { queue } of versions) queue.promptRejected()
        notifyExtQueueRejected(graphId)
      },
      queueSettled: () => {
        for (const { queue } of versions) queue.queueSettled()
      }
    }
  }
}
