export function installNodeCreatedObserver() {
  const titles: string[] = []
  window.app!.registerExtension({
    name: 'DevTools.NodeCreatedObserver',
    nodeCreated(node) {
      titles.push(node.title)
    },
  })
  return titles
}
