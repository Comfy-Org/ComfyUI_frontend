interface StoryViewRoute {
  files: Record<string, string>
  lastModified: string
}

const routes = new Set<StoryViewRoute>()
let unpatch: (() => void) | undefined

function routeFor(
  value: string
): { fixture: string; lastModified: string } | undefined {
  try {
    const url = new URL(value, window.location.origin)
    if (!url.pathname.endsWith('/view')) return undefined
    const filename = url.searchParams.get('filename') ?? ''
    for (const { files, lastModified } of routes) {
      const fixture = files[filename]
      if (fixture) return { fixture, lastModified }
    }
    return undefined
  } catch {
    return undefined
  }
}

function patchGlobals(): () => void {
  const srcDescriptor = Object.getOwnPropertyDescriptor(
    HTMLImageElement.prototype,
    'src'
  )
  const setSrc = srcDescriptor?.set
  if (srcDescriptor && setSrc) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...srcDescriptor,
      set(this: HTMLImageElement, value: string) {
        setSrc.call(this, routeFor(value)?.fixture ?? value)
      }
    })
  }

  const fetch = window.fetch
  window.fetch = (input, init) => {
    const href =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const route = init?.method === 'HEAD' ? routeFor(href) : undefined
    if (route) {
      return Promise.resolve(
        new Response(null, {
          status: 200,
          headers: { 'Last-Modified': route.lastModified }
        })
      )
    }
    return fetch(input, init)
  }

  return () => {
    if (srcDescriptor) {
      Object.defineProperty(HTMLImageElement.prototype, 'src', srcDescriptor)
    }
    window.fetch = fetch
  }
}

/**
 * Serves fixture files on `/view` while at least one story is mounted; the
 * globals are patched once and restored after the last cleanup, in any order.
 */
export function installStoryViewRoute(
  files: Record<string, string>,
  lastModified: string
): () => void {
  const route = { files, lastModified }
  routes.add(route)
  unpatch ??= patchGlobals()

  return () => {
    routes.delete(route)
    if (routes.size) return
    unpatch?.()
    unpatch = undefined
  }
}
