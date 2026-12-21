export function installNodeClassWidget({
  classes,
  outputsHiddenOn,
  testId,
}: {
  classes: string[]
  outputsHiddenOn: string
  testId: string
}) {
  window.app!.registerExtension({
    name: 'DevTools.NodeClassWidget',
    nodeCreated(node) {
      if (!node.comfyClass || !classes.includes(node.comfyClass)) return
      if (node.comfyClass === outputsHiddenOn) node.hideOutputImages = true
      const element = document.createElement('div')
      element.dataset.testid = testId
      element.textContent = node.comfyClass
      node.addDOMWidget('nodeClass', 'nodeClass', element)
    },
  })
}
