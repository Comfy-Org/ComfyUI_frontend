export function returnToHost(href: string): void {
  window.close()
  if (!window.closed) window.location.assign(href)
}
