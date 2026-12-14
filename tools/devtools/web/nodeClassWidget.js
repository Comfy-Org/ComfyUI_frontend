import { app } from '../../scripts/app.js'

const stored = localStorage.getItem('Comfy.DevTools.NodeClassWidget')

if (stored) {
  const { classes, outputsHiddenOn, testId } = JSON.parse(stored)

  app.registerExtension({
    name: 'DevTools.NodeClassWidget',
    nodeCreated(node) {
      if (!classes.includes(node.comfyClass)) return
      if (node.comfyClass === outputsHiddenOn) node.hideOutputImages = true
      const element = document.createElement('div')
      element.dataset.testid = testId
      element.textContent = node.comfyClass
      node.addDOMWidget('nodeClass', 'nodeClass', element)
    }
  })
}
