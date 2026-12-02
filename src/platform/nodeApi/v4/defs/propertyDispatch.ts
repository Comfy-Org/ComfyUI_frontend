import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'

import { isEqual, once } from 'es-toolkit'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { savableValue } from '@/platform/nodeApi/shared/savableValue'
import { refusePackProperty } from '@/platform/nodeApi/v4/packs'
import type { PropertyChangeEvent } from '@/platform/nodeApi/v4/types'
import type { DispatchContext, MethodInstaller } from './dispatchContext'

/** Asks the pack hooks what to store for a property change, then tells them what was stored; a load's restored value is never replaced. */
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

  function valueToStore(
    node: LGraphNode,
    type: string,
    name: string,
    value: unknown
  ): unknown {
    let stored = value
    let event = eventOf(name, stored)
    deliver(type, 'onBeforePropertyChange', node, (callback, handle) => {
      const answer = callback(handle, event())
      if (answer === undefined || answer === stored) return
      refusePackProperty('onBeforePropertyChange', name)
      stored = savableValue('onBeforePropertyChange', answer)
      event = eventOf(name, stored)
    })
    return stored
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
        const stored = isRestored(this, name, value)
          ? value
          : valueToStore(this, type, name, value)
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
