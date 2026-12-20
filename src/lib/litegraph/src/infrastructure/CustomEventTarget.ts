import type { NeverNever, PickNevers } from '@/lib/litegraph/src/types/utility'

export type EventListeners<T> = {
  readonly [K in keyof T]:
    | ((this: EventTarget, ev: CustomEvent<T[K]>) => unknown)
    | EventListenerObject
    | null
}

export interface ICustomEventTarget<
  EventMap extends Record<Keys, unknown>,
  Keys extends keyof EventMap & string = keyof EventMap & string,
> {
  addEventListener<K extends Keys>(
    type: K,
    listener: EventListeners<EventMap>[K],
    options?: boolean | AddEventListenerOptions,
  ): void

  removeEventListener<K extends Keys>(
    type: K,
    listener: EventListeners<EventMap>[K],
    options?: boolean | EventListenerOptions,
  ): void

  /** @deprecated Use {@link dispatch}. */
  dispatchEvent(event: never): boolean
}

export interface CustomEventDispatcher<
  EventMap extends Record<Keys, unknown>,
  Keys extends keyof EventMap & string = keyof EventMap & string,
> {
  dispatch<T extends keyof NeverNever<EventMap>>(
    type: T,
    detail: EventMap[T],
  ): boolean
  dispatch(type: keyof PickNevers<EventMap>): boolean
}

/**
 * A strongly-typed, custom {@link EventTarget} that can dispatch and listen for events.
 *
 * 1. Define an event map
 *    ```ts
 *    export interface CustomEventMap {
 *      "my-event": { message: string }
 *      "simple-event": never
 *    }
 *    ```
 *
 * 2. Dispatch events
 *    ```ts
 *    const events = new CustomEventTarget<CustomEventMap>()
 *    events.dispatch("my-event", { message: "Hello, world!" })
 *    events.dispatch("simple-event")
 *    ```
 */
export class CustomEventTarget<
  EventMap extends Record<Keys, unknown>,
  Keys extends keyof EventMap & string = keyof EventMap & string,
>
  extends EventTarget
  implements ICustomEventTarget<EventMap, Keys>
{
  dispatch<T extends keyof NeverNever<EventMap>>(
    type: T,
    detail: EventMap[T],
  ): boolean
  dispatch(type: keyof PickNevers<EventMap>): boolean
  dispatch<T extends keyof EventMap>(type: T, detail?: EventMap[T]) {
    const event = new CustomEvent(type as string, { detail, cancelable: true })
    return super.dispatchEvent(event)
  }

  override addEventListener<K extends Keys>(
    type: K,
    listener: EventListeners<EventMap>[K],
    options?: boolean | AddEventListenerOptions,
  ): void {
    super.addEventListener(type, listener as EventListener, options)
  }

  override removeEventListener<K extends Keys>(
    type: K,
    listener: EventListeners<EventMap>[K],
    options?: boolean | EventListenerOptions,
  ): void {
    super.removeEventListener(type, listener as EventListener, options)
  }

  /** @deprecated Use {@link dispatch}. */
  override dispatchEvent(event: never): boolean {
    return super.dispatchEvent(event)
  }
}
