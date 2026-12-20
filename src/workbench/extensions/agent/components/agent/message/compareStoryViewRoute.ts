interface StoryViewRoute {
  files: Record<string, string>
  lastModified: string
}

const routes = new Set<StoryViewRoute>()
let unpatch: (() => void) | undefined

function parseViewFilename(value: string): string | undefined {
  try {
    const url = new URL(value, window.location.origin)
    if (url.pathname.endsWith('/view')) {
      return url.searchParams.get('filename') ?? ''
    }
  } catch {
    return undefined
  }
}

function routeFor(
  value: string,
): { fixture: string; lastModified: string } | undefined {
  const filename = parseViewFilename(value)
  if (filename === undefined) return
  for (const { files, lastModified } of routes) {
    const fixture = files[filename]
    if (fixture) return { fixture, lastModified }
  }
}

function patchGlobals(): () => void {
  const srcDescriptor = Object.getOwnPropertyDescriptor(
    HTMLImageElement.prototype,
    'src',
  )
  const setSrc = srcDescriptor?.set
  if (srcDescriptor && setSrc) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...srcDescriptor,
      set(this: HTMLImageElement, value: string) {
        setSrc.call(this, routeFor(value)?.fixture ?? value)
      },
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
    const route = routeFor(href)
    if (route) {
      return fetch(route.fixture, init).then((response) => {
        const headers = new Headers(response.headers)
        headers.set('Last-Modified', route.lastModified)
        return new Response(response.body, { status: response.status, headers })
      })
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
  lastModified: string,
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
