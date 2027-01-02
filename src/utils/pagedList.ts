import { computed, onScopeDispose, ref, toValue } from 'vue'
import type { MaybeRef } from 'vue'

export interface PagedList<T> {
  /** Whether the last fetch attempt failed. Reset when a later fetch succeeds or a reload begins. */
  hasError?: Readonly<MaybeRef<boolean>>
  hasMore: Readonly<MaybeRef<boolean>>
  invalidate: (items?: string[]) => Promise<void>
  /** Whether the last page has loaded. Unlike `hasMore`, stays false after a failed page. */
  isComplete?: Readonly<MaybeRef<boolean>>
  isLoading: Readonly<MaybeRef<boolean>>
  items: Readonly<MaybeRef<readonly T[]>>
  /** Returns whether pagination advanced. Page-walking callers must stop on false. */
  loadMore: () => Promise<boolean>
  loadNew: () => Promise<void>
}

export type MaybePaged<T> = readonly T[] | PagedList<T>
export function isPaged<T>(list: MaybePaged<T>): list is PagedList<T> {
  return !Array.isArray(list)
}
export function pagedItems<T>(list: MaybePaged<T>): readonly T[] {
  return isPaged(list) ? toValue(list.items) : list
}

export class WrappedList<T, U> implements PagedList<U> {
  readonly items: MaybeRef<readonly U[]>
  constructor(
    private readonly childList: PagedList<T>,
    private readonly transform: (items: readonly T[]) => readonly U[],
  ) {
    this.items = computed(() => this.transform(toValue(this.childList.items)))
  }
  get hasError() {
    return this.childList.hasError
  }
  get hasMore() {
    return this.childList.hasMore
  }
  async invalidate(stale?: string[]) {
    await this.childList.invalidate(stale)
  }
  get isComplete() {
    return this.childList.isComplete
  }
  get isLoading() {
    return this.childList.isLoading
  }
  loadMore() {
    return this.childList.loadMore()
  }
  async loadNew() {
    await this.childList.loadNew()
  }
}

interface CacheEntry<TList> {
  list: TList
  refCount: number
}
type Cache<TList> = Map<string, CacheEntry<TList>>

export interface SharedPagedListState<
  TParams,
  TItem,
  TList extends PagedList<TItem> = PagedList<TItem>,
> {
  readonly cache: Cache<TList>
  readonly factory: (params: TParams) => TList
  readonly paramKeyFn: (params: TParams) => string
  readonly itemKeyFn: (item: TItem) => unknown
}

export function getPagedList<TParams, TItem, TList extends PagedList<TItem>>(
  params: TParams,
  state: SharedPagedListState<TParams, TItem, TList>,
): PagedList<TItem> {
  const key = state.paramKeyFn(params)
  const entry = state.cache.get(key) ?? {
    list: state.factory(params),
    refCount: 0,
  }
  state.cache.set(key, entry)
  entry.refCount++

  onScopeDispose(() => --entry.refCount || state.cache.delete(key))
  return new SharedPagedList(entry.list, state.cache, state.itemKeyFn)
}

class SharedPagedList<T> implements PagedList<T> {
  constructor(
    private readonly childList: PagedList<T>,
    private readonly cache: Cache<PagedList<T>>,
    private readonly itemKeyFn: (item: T) => unknown,
  ) {}
  overlapping(): PagedList<T>[] {
    const snapshot = toValue(this.childList.items)
    if (snapshot.length === 0) return [this.childList]

    const staleKeys = new Set(snapshot.map(this.itemKeyFn))
    return [...this.cache.values()]
      .filter((e) =>
        toValue(e.list.items).some((item) =>
          staleKeys.has(this.itemKeyFn(item)),
        ),
      )
      .map((e) => e.list)
  }

  get hasError() {
    return this.childList.hasError
  }
  get hasMore() {
    return this.childList.hasMore
  }
  async invalidate(stale?: string[]) {
    const toInvalidate = stale
      ? [...this.cache.values()].map((l) => l.list)
      : this.overlapping()
    await Promise.all(toInvalidate.map((l) => l.invalidate(stale)))
  }
  get isComplete() {
    return this.childList.isComplete
  }
  get isLoading() {
    return this.childList.isLoading
  }
  get items() {
    return this.childList.items
  }
  loadMore() {
    return this.childList.loadMore()
  }
  async loadNew() {
    await Promise.all(this.overlapping().map((l) => l.loadNew()))
  }
}

type Runner = (signal: AbortSignal) => Promise<void>
const PREEMPT_KIND: unique symbol = Symbol()
type Kind = string | typeof PREEMPT_KIND
interface Task {
  kind: Kind
  promise: Promise<void>
  resolve: () => void
  start: () => void
}

export function usePreemptableQueue() {
  const queue: Task[] = []
  const running = ref(false)
  let controller = new AbortController()

  function makeTask(kind: Kind, runner: Runner): Task {
    let resolve!: () => void
    const promise = new Promise<void>((r) => (resolve = r))

    const start = () =>
      runner(controller.signal)
        .catch(() => undefined)
        .then(resolve)
    return { kind, promise, resolve, start }
  }

  function enqueue(kind: Kind, runner: Runner): Promise<void> {
    if (queue[0]?.kind === PREEMPT_KIND) return queue[0].promise

    const existing = queue.find((task) => task.kind === kind)
    if (existing) return existing.promise

    const task = makeTask(kind, runner)
    queue.push(task)
    if (queue.length === 1) void startQueue()
    return task.promise
  }

  async function preempt(runner: () => Promise<void>): Promise<void> {
    if (queue[0]?.kind === PREEMPT_KIND) return queue[0].promise

    const task = makeTask(PREEMPT_KIND, runner)
    controller.abort()
    controller = new AbortController()
    const active = queue.at(0)
    const existing = queue.splice(0, queue.length, task)
    if (active) {
      await active.promise
      queue.push(task)
      for (const task of existing) task.resolve()
    } else {
      void startQueue()
    }
    await task.promise
  }

  async function startQueue() {
    running.value = true
    while (queue.length) {
      await queue[0].start()
      queue.shift()
    }
    running.value = false
  }

  return { enqueue, preempt, running }
}
