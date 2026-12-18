import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'

import { isEqual, once } from 'es-toolkit'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'
import { savableValue } from '@/platform/nodeApi/shared/savableValue'
import { PACK_PROPERTIES } from '@/platform/nodeApi/v4/packs'
import { asking } from '@/platform/nodeApi/v4/edit/questionHooks'
import type { PropertyChangeEvent } from '@/platform/nodeApi/v4/types'
import type { DispatchContext, MethodInstaller } from './dispatchContext'

/** Asks the pack hooks whether a property change may be stored, then tells them what was stored; a load's restored value is not asked about. */
export function propertyInstallers({
  deliver,
  copyOfSaved
}: Pick<DispatchContext, 'deliver' | 'copyOfSaved'>): Record<
  string,
  MethodInstaller
> {
  const configuring = new WeakMap<LGraphNode, ISerialisedNode>()
  const isRestored = (node: LGraphNode, name: string, value: unknown) => {
    const restoring = configuring.get(node)?.properties
    return (
      !!restoring && Object.hasOwn(restoring, name) && restoring[name] === value
    )
  }
  const eventOf = (name: string, value: unknown) => {
    const copy = once(() => copyOfSaved('onPropertyChanged', value))
    return once((): PropertyChangeEvent =>
      Object.freeze({
        name,
        get value() {
          return copy()
        }
      })
    )
  }

  function validated(
    node: LGraphNode,
    type: string,
    name: string,
    value: unknown
  ): Verdict {
    let stored = value
    let event = eventOf(name, stored)
    let refusal: Refusal | undefined
    deliver(type, 'validateProperty', node, (callback, handle) => {
      if (refusal) return
      refusal = { message: undefined }
      const answer: unknown = asking('validateProperty', () =>
        callback(handle, event())
      )
      const verdict = checkedAnswer(answer)
      if (!verdict.valid) {
        refusal = { message: verdict.message }
        return
      }
      if (verdict.normalised && !isEqual(verdict.value, stored)) {
        stored = savableValue('validateProperty', verdict.value)
        event = eventOf(name, stored)
      }
      refusal = undefined
    })
    return refusal ? { valid: false, ...refusal } : { valid: true, stored }
  }

  return {
    configure(target) {
      const previous = target.configure
      target.configure = function (info) {
        const outer = configuring.get(this)
        configuring.set(this, info)
        try {
          return previous.call(this, info)
        } finally {
          if (outer) configuring.set(this, outer)
          else configuring.delete(this)
        }
      }
    },
    onPropertyChanged(target, type) {
      const previous = target.onPropertyChanged
      target.onPropertyChanged = function (name, value, before) {
        const answer = previous?.call(this, name, value, before)
        if (answer === false) return false
        const verdict =
          isRestored(this, name, value) || PACK_PROPERTIES.has(name)
            ? { valid: true as const, stored: value }
            : validated(this, type, name, value)
        if (!verdict.valid) {
          if (verdict.message) showRefusal(verdict.message)
          return false
        }
        const { stored } = verdict
        if (stored !== value) {
          if (isEqual(stored, before)) return false
          this.properties[name] = stored as NodeProperty
        }
        const event = eventOf(name, stored)
        deliver(type, 'onPropertyChanged', this, (callback, handle) =>
          callback(handle, event())
        )
        return true
      }
    }
  }
}

interface Refusal {
  readonly message: string | undefined
}

type Verdict =
  | { readonly valid: true; readonly stored: unknown }
  | ({ readonly valid: false } & Refusal)

type Answer =
  | {
      readonly valid: true
      readonly normalised: boolean
      readonly value?: unknown
    }
  | ({ readonly valid: false } & Refusal)

const ANSWER_SHAPE =
  'true, { valid: true, value } or { valid: false, message? } from validateProperty'

function checkedAnswer(answer: unknown): Answer {
  if (answer === true) return { valid: true, normalised: false }
  if (typeof answer === 'object' && answer !== null && 'valid' in answer) {
    if (answer.valid === true && 'value' in answer) {
      return { valid: true, normalised: true, value: answer.value }
    }
    if (answer.valid === false) {
      const message = 'message' in answer ? answer.message : undefined
      if (message === undefined || typeof message === 'string') {
        return { valid: false, message }
      }
    }
  }
  throw invalidArgument('validateProperty', ANSWER_SHAPE, answer)
}

function showRefusal(message: string): void {
  useToast().warning(t('g.warning'), { description: message })
}
