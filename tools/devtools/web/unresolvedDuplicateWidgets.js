import { app } from '../../scripts/app.js'

const NODE_TYPE = 'DevToolsNodeWithUnresolvedDuplicateWidgets'

app.registerExtension({
  name: 'DevTools.UnresolvedDuplicateWidgets',
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== NODE_TYPE) return

    const onNodeCreated = nodeType.prototype.onNodeCreated
    nodeType.prototype.onNodeCreated = function (...args) {
      onNodeCreated?.apply(this, args)
      this.serialize_widgets = true
      this.addWidget('string', 'alpha', 'first default', () => {})
      this.addWidget('string', 'beta', 'second default', () => {})
      this.addWidget('string', 'gamma', 'third default', () => {})
    }
  },
})
