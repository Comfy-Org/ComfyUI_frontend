export interface CompatibilityIssue {
  code: string
  title: string
  detail: string
  ticket?: string
  punted?: string
}

/** Litegraph behaviors custom nodes depend on that Nodes 2.0 does not provide yet, each with a code the acceptance results cite. */
export const COMPATIBILITY_ISSUES: CompatibilityIssue[] = [
  {
    code: 'NC-01',
    title: 'Node draw hooks are not called',
    detail:
      'Nodes 2.0 never calls onDrawForeground or onDrawBackground, so anything a pack draws on its node is missing, and so is anything it sets up while drawing: click areas, popups, applied run output.',
    ticket: 'FRONT-4441',
    punted:
      "WON'T FIX in the app (Ben, 11 Dec); the custom nodes are fixed in their packs",
  },
  {
    code: 'NC-02',
    title: 'onMouseUp is not passed to the node',
    detail:
      'A drag on a pack control never ends, and values the pack commits on release are not saved.',
    ticket: 'FRONT-4442',
  },
  {
    code: 'NC-03',
    title: 'onKeyDown is not called on the selected node',
    detail: 'Keyboard shortcuts a pack handles on its node never start.',
    ticket: 'FRONT-4442',
  },
  {
    code: 'NC-04',
    title: 'A node’s double-click action does not happen',
    detail:
      'Double-clicking the node does not open what the pack opens on Litegraph, such as its properties panel.',
    ticket: 'FRONT-4447',
  },
  {
    code: 'NC-05',
    title: 'Widgets a pack hides still take a row and show a socket',
    detail:
      'Widgets hidden with hidden, type "converted-widget" or a [0, -4] computeSize render as input sockets, so the node grows by hundreds or thousands of pixels.',
    ticket: 'FRONT-4443',
  },
  {
    code: 'NC-06',
    title: 'Pointer events a pack forwards to the canvas do not drag the node',
    detail:
      'Elements that pass their presses to app.canvas mouse callbacks cannot be used to move the node.',
    ticket: 'FRONT-4445',
  },
  {
    code: 'NC-07',
    title: 'The resize handle covers buttons at the right of the title bar',
    detail:
      'The invisible top-right resize handle takes clicks meant for a pack’s title-bar button.',
    ticket: 'FRONT-4446',
  },
  {
    code: 'NC-08',
    title: 'widget.last_y is not the widget’s row position',
    detail:
      'Core widgets leave last_y undefined and pack canvas widgets get their own canvas top, so packs that place previews, overlays or hit tests from another widget’s row get 0 or nothing.',
    ticket: 'FRONT-4471',
    punted:
      "WON'T FIX in the app (Ben, 11 Dec); the custom nodes are fixed in their packs",
  },
  {
    code: 'NC-09',
    title: 'A widget’s inputEl is not the element on screen',
    detail:
      'Nodes 2.0 renders its own text box, so listeners a pack attaches to widget.inputEl (autocomplete, menus) never fire.',
    ticket: 'FRONT-4472',
  },
  {
    code: 'NC-10',
    title: 'node.drawNodeWidgets is never called',
    detail:
      'Packs that wrap drawNodeWidgets to mark or decorate widgets draw nothing.',
    ticket: 'FRONT-4473',
  },
  {
    code: 'NC-11',
    title:
      'HTML overlays placed from the canvas transform land in the wrong place',
    detail:
      'Elements a pack positions with the drawing context’s transform sit near the page corner and do not follow the node.',
    ticket: 'FRONT-4474',
  },
  {
    code: 'NC-12',
    title: 'A widget the pack replaces after a run stays bound to the old one',
    detail:
      'Hover and repaint act on the replaced widget, so the control looks dead.',
    ticket: 'FRONT-4475',
  },
  {
    code: 'NC-13',
    title: 'Classic node layout options are ignored',
    detail:
      'No-title nodes, transparent backgrounds and custom slot positions render as a standard card.',
    ticket: 'FRONT-4476',
  },
  {
    code: 'NC-14',
    title: 'A DOM widget taller than its row is drawn over the node',
    detail:
      'Pack panels larger than the row Nodes 2.0 gives them spill over the title bar and the widgets around them.',
    ticket: 'FRONT-4477',
  },
  {
    code: 'NC-15',
    title: 'The upload button is hidden on nodes without an image combo',
    detail:
      'Nodes 2.0 hides the upload widget expecting the image combo to carry it, so nodes with a URL or text box lose upload.',
    ticket: 'FRONT-4478',
  },
  {
    code: 'NC-16',
    title: 'Workflow image export that paints the canvas has no nodes',
    detail:
      'Exports that redraw the graph canvas miss every node, because Nodes 2.0 nodes are page elements.',
    ticket: 'FRONT-4479',
  },
  {
    code: 'NC-17',
    title: 'Canvas widgets are clipped to their row',
    detail:
      'Drawing a pack widget extends past its row, such as curve handles, is cut off.',
    ticket: 'FRONT-4480',
  },
  {
    code: 'NC-18',
    title:
      'Double-clicking an input slot also fires the node’s double-click handler',
    detail:
      'A pack’s own double-click action opens instead of the slot being renamed.',
    ticket: 'FRONT-4481',
  },
]
