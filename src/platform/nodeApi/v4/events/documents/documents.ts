import { watch } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { createUuidv4 } from '@/utils/uuid'

import { onCommits } from '@/platform/nodeApi/shared/commits'
import { createHostEvent } from '@/platform/nodeApi/shared/hostEvent'
import { documentUid } from '@/platform/nodeApi/shared/identities'
import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'
import type { Unsubscribe } from '@/platform/extApi/types'
import type { DocumentHandle } from '@/platform/nodeApi/v4/types'

type Session = NonNullable<ComfyWorkflow['changeTracker']>

export interface Documents {
  current(): DocumentHandle | undefined
  /**
   * The change tracker of the open document `document` names: `undefined` for `undefined`
   * or a closed document, and a `TypeError` naming `member` for a value that is not a document.
   */
  changeTrackerOf(member: string, document: unknown): Session | undefined
  onWorkflowLoaded(
    listener: (document: DocumentHandle | undefined) => void
  ): Unsubscribe
  onDocumentActivated(listener: (document: DocumentHandle) => void): Unsubscribe
  onDocumentClosed(listener: (document: DocumentHandle) => void): Unsubscribe
}

/** Open documents, one per editing session: a workflow from open until close. */
export function createDocuments(): Documents {
  const handles = new WeakMap<Session, DocumentHandle>()
  const sessions = new WeakMap<object, Session>()
  function handleFor(session: Session): DocumentHandle {
    let handle = handles.get(session)
    if (!handle) {
      handle = documentHandle(createUuidv4(), () => openWorkflowOf(session))
      handles.set(session, handle)
      sessions.set(handle, session)
    }
    return handle
  }

  function current(): DocumentHandle | undefined {
    const session = useWorkflowStore().activeWorkflow?.changeTracker
    return session ? handleFor(session) : undefined
  }

  function changeTrackerOf(
    member: string,
    document: unknown
  ): Session | undefined {
    if (document === undefined) return undefined
    const session =
      typeof document === 'object' && document !== null
        ? sessions.get(document)
        : undefined
    if (!session) {
      throw invalidArgument(member, 'a document handle or undefined', document)
    }
    return openWorkflowOf(session) && session
  }

  return {
    current,
    changeTrackerOf,
    onWorkflowLoaded: createHostEvent<[DocumentHandle | undefined]>(
      'onWorkflowLoaded',
      (emit) =>
        onCommits(undefined, ({ pass, source, documentUid: uid }) => {
          if (pass !== 1 || source === 'local' || source === 'remote') return
          const session = useWorkflowStore().openWorkflows.find(
            (workflow) => documentUid(workflow) === uid
          )?.changeTracker
          if (session) emit(handleFor(session))
        })
    ),
    onDocumentActivated: createHostEvent<[DocumentHandle]>(
      'onDocumentActivated',
      (emit) =>
        watch(
          () => useWorkflowStore().activeWorkflow?.changeTracker,
          (session) => {
            if (session) emit(handleFor(session))
          }
        )
    ),
    onDocumentClosed: createHostEvent<[DocumentHandle]>(
      'onDocumentClosed',
      (emit) =>
        watch(openSessions, (open, wasOpen) => {
          for (const session of wasOpen) {
            if (!open.includes(session)) emit(handleFor(session))
          }
        })
    )
  }
}

function openSessions(): Session[] {
  return useWorkflowStore().openWorkflows.flatMap(
    ({ changeTracker }) => changeTracker ?? []
  )
}

function openWorkflowOf(session: Session): ComfyWorkflow | undefined {
  return useWorkflowStore().openWorkflows.find(
    (workflow) => workflow.changeTracker === session
  )
}

function documentHandle(
  id: string,
  workflow: () => ComfyWorkflow | undefined
): DocumentHandle {
  return Object.freeze({
    id,
    get isDeleted() {
      return !workflow()
    },
    get name() {
      return workflow()?.filename
    },
    get path() {
      const open = workflow()
      return open && !open.isTemporary ? open.path : undefined
    }
  })
}
