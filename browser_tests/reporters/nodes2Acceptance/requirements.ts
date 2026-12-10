export interface TestRef {
  title: string
  context?: string
  litegraphConstant?: boolean
}

export type Priority = 'MUST' | 'SHOULD' | 'NICE' | 'TBD'

export interface Requirement {
  group: string
  text: string
  tests?: TestRef[]
  notTested?: string
  decision?: string
  priority?: Priority
  ticket?: string
  notGating?: string
  punted?: string
  nodeTypes?: string[]
  causes?: string[]
}

const t = (title: string, context?: string): TestRef => ({ title, context })
const againstConstant = (title: string): TestRef => ({
  title,
  litegraphConstant: true
})

const NOT_IMPORTANT = 'Marked SKIP: the team agreed this is not important.'
const INTENDED =
  'Marked CHANGE: Nodes 2.0 changes this on purpose; the difference is accepted.'
const ACCEPTED = 'Marked DONE: the team accepted the Nodes 2.0 behaviour.'
const DOES_NOT_MATTER =
  'Marked DON’T CARE: the team agreed this difference does not matter.'
const KNOB_NOT_USED = 'Marked SKIP: knob widgets are not used.'
const HELP_BUTTONS =
  "WON'T FIX: help buttons are handled by Alex Brown and Austin Mroz's help plan (Ben, 8 Dec)"
const patchOnlyInRunA = (punted: string) =>
  process.env.NODES2_ACCEPTANCE_COMPAT_PACK ? { punted } : {}
const GTM_LOAD_AND_MEMORY =
  'GTM gate (1 Dec): load time and memory on large graphs are reported but do not block GTM.'

const DECIDE =
  'Nodes 2.0 differs in a way that may be better; tested once the team records whether to accept it.'

const INPUTS: Requirement[] = [
  {
    group: 'Size and layout',
    text: 'Widget row height is 20 px',
    tests: [againstConstant('widget rows are 20 px tall')]
  },
  {
    group: 'Size and layout',
    text: 'Gap between widget rows is 4 px (row pitch 24 px)',
    tests: [againstConstant('widget rows are 24 px apart')]
  },
  {
    group: 'Size and layout',
    text: 'Single-line text, labelled toggle and upload combo rows are 20 px on a 24 px pitch',
    tests: [
      againstConstant(
        'single-line text and labelled toggle rows are 20 px tall'
      )
    ]
  },
  {
    group: 'Size and layout',
    text: 'Slot (socket) rows are 20 px apart',
    tests: [t('consecutive link-only input sockets are 20 px apart')]
  },
  {
    group: 'Size and layout',
    text: 'First socket centre is 14 px below the body top',
    decision: DOES_NOT_MATTER,
    tests: [
      t(
        'the first input and output sockets are centred 14 px below the body top'
      )
    ]
  },
  {
    group: 'Size and layout',
    text: 'Input socket x is node x + 10',
    decision: DOES_NOT_MATTER,
    tests: [t('input sockets sit 10 px inside the left edge of the node')]
  },
  {
    group: 'Size and layout',
    text: 'Output socket x is node x + width − 9',
    decision: DOES_NOT_MATTER,
    tests: [t('output sockets sit 9 px inside the right edge of the node')]
  },
  {
    group: 'Size and layout',
    text: 'Unhighlighted socket dot is 8 px across',
    tests: [t('a socket dot is 8 px across')]
  },
  {
    group: 'Size and layout',
    text: 'Title bar is 30 px tall',
    tests: [againstConstant('the title bar is 30 px tall')]
  },
  {
    group: 'Size and layout',
    text: 'Title font is 14 px',
    tests: [againstConstant('node title text is 14 px')]
  },
  {
    group: 'Size and layout',
    text: 'Widget label and value font is 12 px',
    tests: [againstConstant('widget label and value text is 12 px')]
  },
  {
    group: 'Size and layout',
    text: 'Widgets are inset 15 px from each side of the node',
    tests: [t('widgets are inset 15 px from each side of the node')]
  },
  {
    group: 'Size and layout',
    text: 'Minimum node width with widgets is 210 px',
    tests: [t('a node with widgets cannot be resized narrower than 210 px')]
  },
  {
    group: 'Size and layout',
    text: 'A node is drawn exactly as tall as its saved size',
    tests: [
      againstConstant('a node is drawn exactly as tall as its saved size')
    ]
  },
  {
    group: 'Size and layout',
    text: 'Load Image’s saved size includes its image preview',
    decision: DOES_NOT_MATTER,
    tests: [
      t('Load Image with an image saves a size that includes the preview')
    ]
  },
  {
    group: 'Size and layout',
    text: 'Multiline text node is at least 400 × 200',
    tests: [t('a multiline text node is at least 400 × 200')]
  },
  {
    group: 'Size and layout',
    text: 'widget.last_y is the top of the drawn row',
    punted:
      "WON'T FIX: packs patch their last_y use (FRONT-4471) (Ben and Alex, 8 Dec)",
    tests: [againstConstant('widget.last_y is the top of the drawn widget row')]
  },
  {
    group: 'Size and layout',
    text: 'Switching renderers keeps the size of a Load Image node with a preview',
    decision: DOES_NOT_MATTER,
    tests: [
      t(
        'switching renderers keeps the size of a Load Image node showing an image'
      )
    ]
  },
  {
    group: 'Value behaviour',
    text: 'Number drag moves one step per screen pixel, at any value and zoom',
    priority: 'MUST',
    tests: [t('dragging a number moves it one step per screen pixel')]
  },
  {
    group: 'Value behaviour',
    text: 'Number drag starts from the first pixel (no threshold)',
    priority: 'NICE',
    notTested: DECIDE
  },
  {
    group: 'Value behaviour',
    text: 'Double-click window is 300 ms',
    priority: 'NICE',
    notTested:
      'Depends on exact event timing; a browser test cannot measure it without false results.'
  },
  {
    group: 'Value behaviour',
    text: 'Number arrows have a 40 px hit zone at each end',
    decision: NOT_IMPORTANT,
    notTested:
      'The Nodes 2.0 button edge is 1–3 px from the boundary, too close to test without false results.'
  },
  {
    group: 'Value behaviour',
    text: 'Clicking away from a number being typed discards the edit',
    decision: NOT_IMPORTANT,
    tests: [t('clicking away from a number being typed keeps the old value')]
  },
  {
    group: 'Value behaviour',
    text: 'A typed number may be a maths expression',
    decision: NOT_IMPORTANT,
    tests: [t('typing a maths expression into a number stores its result')]
  },
  {
    group: 'Value behaviour',
    text: 'Number fields have no arrow-key or Page Up/Down stepping',
    decision: ACCEPTED,
    notTested: DECIDE
  },
  {
    group: 'Value behaviour',
    text: 'Numbers display with toFixed at their precision',
    decision: INTENDED,
    tests: [t('a number shows its value formatted by toFixed at its precision')]
  },
  {
    group: 'Value behaviour',
    text: 'Numbers above the maximum are clamped to the maximum',
    tests: [t('typing a number above its maximum stores the maximum')]
  },
  {
    group: 'Value behaviour',
    text: 'A wrong decimal separator is rejected',
    priority: 'MUST',
    ticket: 'FRONT-4449',
    tests: [t('typing a comma decimal in English leaves the number unchanged')]
  },
  {
    group: 'Value behaviour',
    text: 'Slider value follows the click position without snapping to step',
    decision: NOT_IMPORTANT,
    tests: [t('clicking 37% along a slider sets 37% of its range')]
  },
  {
    group: 'Value behaviour',
    text: 'Read-only slider ignores drags',
    decision: INTENDED,
    tests: [t('a read-only slider ignores drags')]
  },
  {
    group: 'Value behaviour',
    text: 'Knob is drawn',
    decision: KNOB_NOT_USED,
    tests: [t('a knob widget is drawn')]
  },
  {
    group: 'Value behaviour',
    text: 'Next combo arrow stops at the last option',
    priority: 'MUST',
    tests: [t('the next arrow on the last combo option keeps the last option')]
  },
  {
    group: 'Value behaviour',
    text: 'From an invalid value, previous combo arrow goes to the first option',
    decision: NOT_IMPORTANT,
    tests: [
      t('stepping back from an invalid combo value selects the first option')
    ]
  },
  {
    group: 'Value behaviour',
    text: 'Combo list filter matches labels only',
    decision: ACCEPTED,
    notTested: DECIDE
  },
  {
    group: 'Value behaviour',
    text: 'Combo list keys: ↑ on the first option wraps to the last',
    priority: 'SHOULD',
    ticket: 'FRONT-4452',
    tests: [
      t(
        'arrow up from the first option of an open combo list wraps to the last'
      )
    ]
  },
  {
    group: 'Value behaviour',
    text: 'Combo list keys: → selects the last option',
    decision: INTENDED,
    tests: [t('arrow right in an open combo list jumps to the last option')]
  },
  {
    group: 'Value behaviour',
    text: 'A combo with object-valued options lists their labels',
    tests: [t('a combo whose values are an object lists their labels')]
  },
  {
    group: 'Value behaviour',
    text: 'Single-line text reports its value once, on commit',
    decision: INTENDED,
    tests: [
      t(
        'a single-line text widget reports its value once, when typing is committed'
      )
    ]
  },
  {
    group: 'Value behaviour',
    text: 'Disabled toggle ignores clicks',
    priority: 'MUST',
    tests: [t('a disabled toggle with on/off labels ignores clicks')]
  },
  {
    group: 'Value behaviour',
    text: 'Button keeps its value and passes position and event to its callback',
    priority: 'MUST',
    tests: [
      t(
        'a button keeps its value and passes the click position and event to its callback'
      )
    ]
  },
  {
    group: 'Value behaviour',
    text: 'Upload combos step through files with previous/next arrows',
    priority: 'NICE',
    tests: [t('Load Image steps to the next file with its next arrow')]
  },
  {
    group: 'Value behaviour',
    text: 'Control after generate shows the stored mode',
    priority: 'MUST',
    ticket: 'FRONT-4450',
    tests: [
      t(
        'control after generate set to increment-wrap is not shown as randomize'
      )
    ]
  },
  {
    group: 'Events, states and menus',
    text: 'A value change calls onWidgetChanged, bumps the graph version and syncs the bound property',
    priority: 'MUST',
    ticket: 'FRONT-4448',
    tests: [
      t(
        'a value change notifies the node, bumps the graph version and syncs the bound property'
      )
    ]
  },
  {
    group: 'Events, states and menus',
    text: 'A disabled widget hides its value',
    decision: NOT_IMPORTANT,
    tests: [t('a disabled number hides its value')]
  },
  {
    group: 'Events, states and menus',
    text: 'A linked widget keeps its 24 px row',
    decision: NOT_IMPORTANT,
    tests: [againstConstant('a linked widget keeps a 24 px row pitch')]
  },
  {
    group: 'Events, states and menus',
    text: 'Dragging a link over a node reveals compatible widget sockets',
    priority: 'MUST',
    ticket: 'FRONT-4451',
    tests: [t('dragging a link over a node reveals a compatible widget socket')]
  },
  {
    group: 'Events, states and menus',
    text: 'Widget right-click lists Favorite and Rename first',
    decision: NOT_IMPORTANT,
    tests: [
      t('right-clicking a widget lists Favorite Widget and Rename Widget first')
    ]
  },
  {
    group: 'Events, states and menus',
    text: 'Tooltip shows the widget description only',
    decision: INTENDED,
    notTested: DECIDE
  },
  ...(
    [
      {
        group: 'Size and layout',
        text: 'Highlighted socket dot is 10 px across'
      },
      {
        group: 'Size and layout',
        text: 'Save and reopen in the other renderer preserves links',
        decision: DOES_NOT_MATTER
      },
      {
        group: 'Value behaviour',
        text: 'Numbers below the minimum are clamped to the minimum'
      },
      {
        group: 'Value behaviour',
        text: 'Read-only slider ignores clicks',
        decision: INTENDED
      },
      {
        group: 'Value behaviour',
        text: 'Knob can be dragged',
        decision: KNOB_NOT_USED
      },
      {
        group: 'Value behaviour',
        text: 'Previous combo arrow stops at the first option',
        priority: 'MUST'
      },
      {
        group: 'Value behaviour',
        text: 'From an invalid value, next combo arrow selects the first option',
        decision: NOT_IMPORTANT
      },
      {
        group: 'Value behaviour',
        text: 'Combo list keys: ↓ on the last option wraps to the first',
        priority: 'SHOULD',
        ticket: 'FRONT-4452'
      },
      {
        group: 'Value behaviour',
        text: 'Combo list keys: ← selects the first option',
        decision: INTENDED
      },
      {
        group: 'Events, states and menus',
        text: 'Linked widget name is dimmed',
        decision: NOT_IMPORTANT
      }
    ] satisfies Omit<Requirement, 'notTested'>[]
  ).map((requirement) => ({
    ...requirement,
    notTested: 'No scenario exercises this complementary behavior yet.'
  }))
]

const NOT_INSTALLED =
  'Pack not in the suite yet; the expected loss is from a source read only.'

const PACKS: Requirement[] = [
  {
    group: 'rgthree-comfy',
    text: 'Image Comparer: Slide and Click modes',
    priority: 'MUST',
    tests: [
      t(
        'Image Comparer (run output delivered by an `executed` message) shows image B left of the hovered point'
      ),
      t(
        'Image Comparer in Click mode (comparer_mode property) shows image B while the button is held'
      )
    ]
  },
  {
    group: 'rgthree-comfy',
    text: 'Reroute: Shift+Z move shortcut',
    causes: ['NC-03'],
    nodeTypes: ['Reroute (rgthree)'],
    priority: 'MUST',
    ticket: 'FRONT-4442',
    tests: [t('Reroute moves with the pointer while Shift+Z is held')]
  },
  {
    group: 'rgthree-comfy',
    text: 'Reroute: label',
    causes: ['NC-01'],
    nodeTypes: ['Reroute (rgthree)'],
    priority: 'MUST',
    ticket: 'FRONT-4441',
    tests: [t('Reroute draws its title as a label when showLabel is set')]
  },
  {
    group: 'rgthree-comfy',
    text: 'Mute / Bypass Relay: status text',
    causes: ['NC-01'],
    nodeTypes: ['Mute / Bypass Relay (rgthree)'],
    priority: 'MUST',
    ticket: 'FRONT-4441',
    tests: [
      t(
        'Mute / Bypass Relay draws its mode mapping when it differs from the default'
      )
    ]
  },
  {
    group: 'rgthree-comfy',
    text: 'Label: double-click opens properties',
    causes: ['NC-04'],
    nodeTypes: ['Label (rgthree)'],
    priority: 'MUST',
    ticket: 'FRONT-4447',
    tests: [t('Label opens its properties panel on double-click')]
  },
  {
    group: 'rgthree-comfy',
    text: 'Power LoRA toggle and strength arrows',
    priority: 'MUST',
    tests: [
      t('Power Lora Loader row toggles off and steps strength up when clicked')
    ]
  },
  {
    group: 'rgthree-comfy',
    text: 'Fast Groups Bypasser toggle',
    nodeTypes: ['Fast Groups Bypasser (rgthree)'],
    priority: 'MUST',
    tests: [
      t(
        'Fast Groups Bypasser bypasses the nodes of a group when its toggle is clicked'
      )
    ]
  },
  {
    group: 'rgthree-comfy',
    text: 'Fast Muter toggle',
    priority: 'MUST',
    notTested:
      'Covered by the shared toggle code in the Fast Groups Bypasser test; no test of its own yet.'
  },
  {
    group: 'comfyui-custom-scripts',
    text: 'Workflow Image export (PNG) contains the nodes',
    causes: ['NC-16'],
    punted:
      "core equivalent. The core Export Workflow Image command renders Nodes 2.0 nodes; the pack's upstream patch routes PNG export to it on Nodes 2.0 (FRONT-5113).",
    tests: [t('Workflow Image export (PNG) contains the nodes of the graph')]
  },
  {
    group: 'comfyui-custom-scripts',
    text: 'Math Expression result readout',
    causes: ['NC-01'],
    tests: [
      t(
        'Math Expression shows its result (run output delivered by an `executed` message)'
      )
    ]
  },
  {
    group: 'comfyui-custom-scripts',
    text: 'Autocomplete in prompt boxes',
    causes: ['NC-09'],
    ...patchOnlyInRunA(
      "fixed by the prepared upstream patch (Custom-Scripts autocomplete; needs frontend #23413 + DIRK5's gap PR A); proved in Run B"
    ),
    tests: [t('Autocomplete offers words while typing in a prompt box')]
  },
  {
    group: 'comfyui-custom-scripts',
    text: 'Preset Text missing-preset warning',
    causes: ['NC-10'],
    priority: 'NICE',
    punted:
      'cosmetic; the queue error still names the missing preset. Nodes 2.0 has no frontend node-warning API yet (FRONT-5113).',
    tests: [
      t(
        'Preset Text missing its preset at queue time shows the node error and an Errors panel entry'
      ),
      t(
        "Preset Text's missing-preset message reaches the Errors panel when Use Everywhere passes it on"
      )
    ]
  },
  {
    group: 'comfyui-impact-pack',
    text: 'Mask Rect Area preview',
    tests: [
      t('Mask Rect Area preview draws the area and follows the width widget')
    ]
  },
  {
    group: 'comfyui-impact-pack',
    text: 'Progress badge',
    causes: ['NC-01'],
    priority: 'NICE',
    tests: [
      t(
        'Iterative upscale shows a progress badge (status from an `impact/update_status` message)'
      )
    ]
  },
  {
    group: 'comfyui-impact-pack',
    text: 'Red X on SEGM output',
    causes: ['NC-01'],
    priority: 'NICE',
    ticket: 'FRONT-4441',
    notTested:
      'Only drawn for a node in Impact-Subpack, which needs ultralytics (too large to install for the suite).'
  },
  {
    group: 'comfyui-mixlab-nodes',
    text: 'Grid Input and SVG Image overlays',
    causes: ['NC-11'],
    priority: 'NICE',
    tests: [
      t('Grid Input overlay buttons sit inside the node and follow a pan'),
      t('SVG Image overlay upload field sits inside the node and follows a pan')
    ]
  },
  {
    group: 'comfyui-mixlab-nodes',
    text: 'Mixlab badge',
    causes: ['NC-01'],
    priority: 'NICE',
    tests: [t('Node badge with the node id is drawn above the node')]
  },
  {
    group: 'comfyui_custom_nodes_alekpet',
    text: 'IDE node UPDATE toggle',
    causes: ['NC-01'],
    tests: [t('IDE node UPDATE toggle switches off when clicked')]
  },
  {
    group: 'comfyui_custom_nodes_alekpet',
    text: 'IDE type labels',
    causes: ['NC-01'],
    priority: 'NICE',
    tests: [t('IDE node labels its slots with their types')]
  },
  {
    group: 'comfyui_custom_nodes_alekpet',
    text: 'Speech / recognition overlay',
    causes: ['NC-01', 'NC-08'],
    punted:
      'off by default and spans every text widget, so a node replacement does not fit. Upstream patch makes it a widget row (FRONT-5115).',
    tests: [
      t(
        'Speech and recognition buttons overlay the CLIP Text Encode prompt (enabled by its setting)'
      )
    ]
  },
  {
    group: 'crt-nodes',
    text: 'Magic LoRA Loader controls',
    tests: [
      t('Magic LoRA Loader Dry / Wet steps up when its + arrow is clicked')
    ]
  },
  {
    group: 'crt-nodes',
    text: 'YuE2 Music Generator: run output',
    causes: ['NC-01', 'NC-08'],
    tests: [
      t(
        'YuE Music Generator loads its run output (delivered by an `executed` message)'
      )
    ]
  },
  {
    group: 'comfyui-mxtoolkit',
    text: 'Slider and Slider 2D',
    punted:
      "NC-02, Vue nodes don't deliver onMouseUp to a node that captured the press; raised with Alex/Austin (api-gaps.md)",
    causes: ['NC-01', 'NC-02'],
    nodeTypes: ['mxSlider', 'mxSlider2D'],
    priority: 'SHOULD',
    ticket: 'FRONT-4441, FRONT-4442',
    tests: [
      t('Slider draws its knob and commits the dragged value on release'),
      t('Slider 2D draws its knob and commits the dragged point on release')
    ]
  },
  {
    group: 'comfyui-mxtoolkit',
    text: 'Seed and Stop title buttons',
    causes: ['NC-01'],
    nodeTypes: ['mxSeed', 'mxStop'],
    priority: 'SHOULD',
    ticket: 'FRONT-4441',
    tests: [
      t('Seed title button is drawn and a click picks a new seed and queues'),
      t('Stop title button is drawn and a click queues the workflow')
    ]
  },
  {
    group: 'comfyui-mxtoolkit',
    text: 'Reroute dot shape',
    causes: ['NC-13'],
    punted:
      'SKIP, 8 Dec: mxReroute has no Cloud users and still passes data through; only the classic look is lost',
    tests: [
      t(
        'Reroute is a titleless dot whose input sits at the top centre when inputDir is UP'
      )
    ]
  },
  {
    group: 'comfy-mtb',
    text: 'Note+ display and edit',
    tests: [
      t('Note+ displays its markdown rendered as HTML inside the node'),
      t(
        'Note+ edit icon opens the editor and the note shows the edited markdown'
      )
    ]
  },
  {
    group: 'comfy-mtb',
    text: 'Note+ edit icon is drawn',
    causes: ['NC-01'],
    tests: [t('Note+ draws its edit icon in the title bar')]
  },
  {
    group: 'comfy-mtb',
    text: 'Help "?" popup',
    causes: ['NC-01'],
    priority: 'NICE',
    punted: HELP_BUTTONS,
    tests: [t('Help "?" in the title opens the node documentation popup')]
  },
  {
    group: 'comfyui_fill-nodes',
    text: 'Gradient Image Generator editor',
    causes: ['NC-01', 'NC-02'],
    tests: [
      t('Gradient Image Generator draws its gradient preview'),
      t(
        'Gradient Image Generator adds a stop on click and drops a picked stop on release'
      )
    ]
  },
  {
    group: 'comfyui_fill-nodes',
    text: 'Bullet Hell and Tetris games',
    causes: ['NC-01'],
    priority: 'NICE',
    punted:
      'games whose Python nodes do nothing; 0 Comfy Cloud users (FRONT-5112).',
    tests: [
      t('Bullet Hell draws its game field with the ship and enemies'),
      t('Tetris draws its playfield with a falling piece')
    ]
  },
  {
    group: 'comfyui_fill-nodes',
    text: 'Save Images folder view',
    causes: ['NC-01'],
    tests: [
      t('Save Images shows its folder tree and removes the folder picked in it')
    ]
  },
  {
    group: 'comfyui_fill-nodes',
    text: 'Image Adjuster preview',
    causes: ['NC-01', 'NC-08'],
    tests: [
      t('Image Adjuster hides its original inputs'),
      t('Image Adjuster shows its adjusted output as the node preview'),
      t('each adjuster shows the image it made, not the last one that ran'),
      t('preview listeners live only while an adjuster is in the graph'),
      t('the Hue slider sets the hidden hue input and Reset clears every input')
    ]
  },
  {
    group: 'bjornulf_custom_nodes',
    text: 'Images Compare slider',
    causes: ['NC-01'],
    tests: [
      t(
        'Images Compare (run output delivered by an `executed` message) splits the two images where it is clicked'
      )
    ]
  },
  {
    group: 'deno-custom-nodes',
    text: 'Image Compare hover and modes',
    causes: ['NC-12'],
    tests: [
      t(
        'Image Compare (run output delivered by an `executed` message) moves the split to the hovered point'
      ),
      t(
        'Image Compare (run output delivered by an `executed` message) redraws as a difference when Difference is clicked'
      )
    ]
  },
  {
    group: 'deno-custom-nodes',
    text: 'Resolution helper crop drag',
    causes: ['NC-01'],
    tests: [t('Resize Box crop position moves when the crop box is dragged')]
  },
  {
    group: 'deno-custom-nodes',
    text: 'Multi-LoRA toggles',
    tests: [t('Multi-LoRA row toggle turns the LoRA off and repaints the row')]
  },
  {
    group: 'deno-custom-nodes',
    text: 'Multi-LoRA and Image Compare layout',
    causes: ['NC-05'],
    nodeTypes: ['DenoMultiLoraLoader', 'DenoImageCompare'],
    priority: 'MUST',
    ticket: 'FRONT-4443',
    tests: [
      t('Multi-LoRA keeps the backend widgets it hides out of the layout'),
      t('Image Compare keeps the backend widgets it hides out of the layout')
    ]
  },
  {
    group: 'deno-custom-nodes',
    text: 'Resize Box layout in Preset Ratio mode',
    causes: ['NC-05'],
    nodeTypes: ['DenoResolutionSetup'],
    priority: 'MUST',
    ticket: 'FRONT-4443',
    ...patchOnlyInRunA(
      'fixed by the prepared upstream patch compat/comfyui-deno-custom-nodes/upstream.patch; proved in Run B'
    ),
    tests: [
      t(
        'Resize Box keeps the size widgets it hides in Preset Ratio mode out of the layout'
      )
    ]
  },
  {
    group: 'comfyui-easy-use',
    text: 'Image Chooser (Always Pause): pick an image and confirm',
    causes: ['NC-01', 'NC-08'],
    nodeTypes: ['easy imageChooser'],
    priority: 'MUST',
    ticket: 'FRONT-4444',
    tests: [
      t(
        'Image Chooser paused in Always Pause (`easyuse-image-choose` event) lets the user pick an image and confirm it'
      ),
      t(
        'an event for one chooser touches only that chooser, and the other still works after the first is removed'
      ),
      t('chooser listeners live only while a chooser is in the graph'),
      t('the saved mode follows the mode widget')
    ]
  },
  {
    group: 'cg-use-everywhere',
    text: 'Rename an input slot on a UE node',
    causes: ['NC-18'],
    ...patchOnlyInRunA(
      'fixed by the prepared upstream patch (Use Everywhere slot rename, needs #25156); proved in Run B'
    ),
    tests: [t('an input slot on a Use Everywhere node can be renamed')]
  },
  {
    group: 'cg-use-everywhere',
    text: 'Control: rename an input slot on an ordinary node',
    tests: [
      t(
        'control: an input slot on an ordinary node can be renamed the same way'
      )
    ]
  },
  {
    group: 'comfyui-kjnodes',
    text: 'Set/Get nodes and virtual links; Spline and Points editors',
    tests: [
      t(
        'Get node takes the name, title and type of a Set node picked from its combo'
      ),
      t(
        'Set node with Show connections (drawConnection) draws a virtual link to its Get node'
      ),
      t('Spline Editor adds a control point on Shift+click'),
      t('Points Editor adds a positive point on Shift+click')
    ]
  },
  {
    group: 'comfyui-kjnodes',
    text: 'Help "?" button',
    causes: ['NC-07'],
    nodeTypes: ['BlockifyMask'],
    priority: 'SHOULD',
    ticket: 'FRONT-4446',
    punted: HELP_BUTTONS,
    tests: [t('clicking the centre of the help "?" opens the node description')]
  },
  {
    group: 'comfyui-videohelpersuite',
    text: 'Load Video upload and preview',
    tests: [
      t(
        'Load Video upload button uploads the chosen file and shows its preview'
      )
    ]
  },
  {
    group: 'comfyui-videohelpersuite',
    text: 'Drag the node by its video preview',
    causes: ['NC-06'],
    nodeTypes: ['VHS_LoadVideo'],
    priority: 'MUST',
    ticket: 'FRONT-4445',
    tests: [t('dragging the video preview moves the node')]
  },
  {
    group: 'comfyui-videohelpersuite',
    text: '"?" help button',
    causes: ['NC-01'],
    priority: 'NICE',
    ticket: 'FRONT-4441',
    punted: HELP_BUTTONS,
    tests: [
      t('clicking the "?" at the right end of the title opens the node help')
    ]
  },
  {
    group: 'comfyui-rmbg',
    text: 'Image Compare View; colour swatch',
    tests: [
      t(
        'Image Compare View shows both run images (`executed` message) and moves the split to the pointer'
      ),
      t(
        'COLORCODE swatch shows its colour and opens the colour picker on click'
      )
    ]
  },
  {
    group: 'efficiency-nodes-comfyui',
    text: 'LoRA Stacker row hiding; seed button',
    tests: [
      t('LoRA Stacker shows as many LoRA rows as lora_count'),
      t('KSampler (Efficient) seed button sets the seed to -1')
    ]
  },
  {
    group: 'efficiency-nodes-comfyui',
    text: "KSampler (Efficient) sampler preview image (with the pack's preview extensions loaded)",
    tests: [
      t(
        'KSampler (Efficient) sampler preview image sits inside the node, follows a pan and adds no page overlay'
      )
    ]
  },
  {
    group: 'efficiency-nodes-comfyui',
    text: 'KSampler (Efficient) AnimateDiff GIF preview',
    causes: ['NC-11'],
    ticket: 'FRONT-5118',
    notTested:
      'Unreachable at the pinned pack: only the AnimateDiff Script sends `gifs`, and that node is disabled upstream (81dc375). Covered by compat/efficiency-nodes-comfyui/upstream.patch and frontend FRONT-5129.'
  },
  {
    group: 'comfyui-inspire-pack',
    text: 'Progress badge above node',
    causes: ['NC-01'],
    priority: 'NICE',
    notTested: NOT_INSTALLED
  },
  {
    group: 'comfyui-wd14-tagger',
    text: 'Status badge',
    causes: ['NC-01'],
    priority: 'NICE',
    notTested: NOT_INSTALLED
  },
  {
    group: 'comfyui-tooling-nodes',
    text: 'Decorative node icon',
    causes: ['NC-01'],
    priority: 'NICE',
    notTested: NOT_INSTALLED
  },
  {
    group: 'comfyui_layerstyle',
    text: 'No loss expected',
    notTested: NOT_INSTALLED
  },
  {
    group: 'comfyui_tinyterranodes',
    text: 'No loss expected',
    notTested: NOT_INSTALLED
  },
  {
    group: 'Comfyui-Resolution-Master',
    text: 'No loss expected',
    notTested: NOT_INSTALLED
  }
]

const ZOOMED_OUT_1000 =
  'Classic itself misses this absolute target at 1,000 nodes, so the paired control cannot pass; needs restating as a ratio to classic.'

const PERF: Requirement[] = [
  {
    group: 'Load and memory',
    text: 'Load at 1,000 nodes: time to interactive and heap within 1.5× classic',
    priority: 'MUST',
    notGating: GTM_LOAD_AND_MEMORY,
    tests: [
      t(
        'loading reaches interactive within 1.5x classic time and heap',
        '1000 nodes'
      )
    ]
  },
  {
    group: 'Load and memory',
    text: 'Load at 200 nodes: time to interactive and heap within 1.5× classic',
    priority: 'MUST',
    tests: [
      t(
        'loading reaches interactive within 1.5x classic time and heap',
        '200 nodes'
      )
    ]
  },
  {
    group: 'Load and memory',
    text: 'Visit the whole graph then return: heap within 1.5× classic at 1,000 nodes',
    priority: 'MUST',
    notGating: GTM_LOAD_AND_MEMORY,
    tests: [
      t(
        'heap after visiting the whole graph and returning is within 1.5x classic',
        '1000 nodes'
      )
    ]
  },
  {
    group: 'Load and memory',
    text: 'Visit the whole graph then return: heap within 1.5× classic at 200 nodes',
    priority: 'MUST',
    tests: [
      t(
        'heap after visiting the whole graph and returning is within 1.5x classic',
        '200 nodes'
      )
    ]
  },
  {
    group: 'Load and memory',
    text: 'Stress at 2,000 and 4,000 nodes: load, heap, idle, typing',
    notTested: 'Runs nightly with @slow; not part of this run.'
  },
  {
    group: 'Responsiveness',
    text: 'Typing key-to-paint within 1.2× classic at 1,000 nodes',
    priority: 'MUST',
    tests: [
      t(
        'typing in a prompt paints each key within 1.2x classic latency',
        '1000 nodes'
      )
    ]
  },
  {
    group: 'Responsiveness',
    text: 'Typing key-to-paint within 1.2× classic at 200 nodes',
    priority: 'MUST',
    tests: [
      t(
        'typing in a prompt paints each key within 1.2x classic latency',
        '200 nodes'
      )
    ]
  },
  {
    group: 'Responsiveness',
    text: 'Idle main-thread busy within 1.5× classic at 1,000 nodes',
    priority: 'MUST',
    tests: [
      t('idle main-thread busy time is within 1.5x classic', '1000 nodes')
    ]
  },
  {
    group: 'Responsiveness',
    text: 'Idle main-thread busy within 1.5× classic at 200 nodes',
    priority: 'MUST',
    notTested:
      'Both renderers idle at 1.5–2.3 % here, so the ratio of two tiny numbers sits on the 1.5× bar; needs an absolute floor.'
  },
  {
    group: 'Frame times',
    text: 'Pan at working zoom: p95 ≤ 33 ms at 1,000 nodes',
    priority: 'SHOULD',
    tests: [
      t(
        'panning at working zoom keeps p95 frame time within 33 ms',
        '1000 nodes'
      )
    ]
  },
  {
    group: 'Frame times',
    text: 'Pan at working zoom: p95 ≤ 33 ms at 200 nodes',
    priority: 'SHOULD',
    tests: [
      t(
        'panning at working zoom keeps p95 frame time within 33 ms',
        '200 nodes'
      )
    ]
  },
  {
    group: 'Frame times',
    text: 'Pan zoomed out to fit the whole graph: p95 ≤ 33 ms at 200 nodes',
    priority: 'MUST',
    tests: [
      t(
        'panning with the whole graph in view keeps p95 frame time within 33 ms',
        '200 nodes'
      )
    ]
  },
  {
    group: 'Frame times',
    text: 'Pan zoomed out to fit the whole graph: p95 ≤ 33 ms at 1,000 nodes',
    priority: 'MUST',
    notTested: ZOOMED_OUT_1000
  },
  {
    group: 'Frame times',
    text: 'Zoom sweep across the zoomed-out threshold: worst frame ≤ 50 ms at 200 nodes',
    priority: 'MUST',
    tests: [
      t(
        'a zoom sweep across the low-quality threshold has no frame over 50 ms',
        '200 nodes'
      )
    ]
  },
  {
    group: 'Frame times',
    text: 'Zoom sweep at 1,000 nodes: worst frame ≤ 50 ms',
    priority: 'MUST',
    notTested: ZOOMED_OUT_1000
  },
  {
    group: 'Frame times',
    text: 'Drag one node: p95 ≤ 33 ms at 200 nodes (working zoom and zoomed out)',
    priority: 'MUST',
    tests: [
      t(
        'dragging one node at working zoom keeps p95 frame time within 33 ms',
        '200 nodes'
      ),
      t(
        'dragging one node with the whole graph in view keeps p95 frame time within 33 ms',
        '200 nodes'
      )
    ]
  },
  {
    group: 'Frame times',
    text: 'Drag 50 selected nodes: p95 ≤ 33 ms at 200 nodes (working zoom and zoomed out)',
    priority: 'MUST',
    tests: [
      t(
        'dragging 50 selected nodes at working zoom keeps p95 frame time within 33 ms',
        '200 nodes'
      ),
      t(
        'dragging 50 selected nodes with the whole graph in view keeps p95 frame time within 33 ms',
        '200 nodes'
      )
    ]
  },
  {
    group: 'Frame times',
    text: 'Drag one node and drag 50 at 1,000 nodes: p95 ≤ 33 ms',
    priority: 'MUST',
    notTested:
      'Nodes 2.0 p95 sits on the 33/50 ms refresh boundary, so the verdict flips between runs; needs a main-thread time ratio.'
  },
  {
    group: 'Frame times',
    text: 'Select all and drag, zoomed out: median ≥ 30 FPS',
    priority: 'NICE',
    notTested: ZOOMED_OUT_1000
  },
  {
    group: 'Frame times',
    text: 'Execution progress updates: p95 ≤ 33 ms',
    priority: 'MUST',
    notTested: 'No test written yet.'
  }
]

/** The acceptance document's requirements per Playwright project, in document order. */
export const REQUIREMENTS: Record<string, Requirement[]> = {
  'nodes2-acceptance': INPUTS,
  'nodes2-acceptance-packs': PACKS,
  'nodes2-acceptance-perf': PERF
}
