import { app } from '../../scripts/app.js'

app.registerExtension({
  name: 'DevTools.OverdrawLegacyWidget',
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== 'DevToolsNodeWithOverdrawLegacyWidget') return

    const onNodeCreated = nodeType.prototype.onNodeCreated
    nodeType.prototype.onNodeCreated = function (...args) {
      onNodeCreated?.apply(this, args)
      this.addCustomWidget({
        name: 'marker',
        type: 'overdraw_probe',
        value: 0,
        options: { overdraw: 8 },
        y: 0,
        computeSize: () => [200, 40],
        draw(ctx, _node, width, y) {
          ctx.fillStyle = '#ff00ff'
          ctx.fillRect(-6, y - 6, 12, 12)
          ctx.fillRect(width - 6, y - 6, 12, 12)
        },
        mouse(event) {
          if (event.type === 'pointerdown') this.value += 1
          return true
        },
      })
    }
  },
})
