import type {
  ClipboardItems,
  ISerialisedNode,
} from '@comfyorg/graph-model/serialisation'

function templateNode(
  node: Pick<ISerialisedNode, 'id' | 'type' | 'title' | 'pos'> &
    Partial<ISerialisedNode>,
): ISerialisedNode {
  return {
    size: [300, 200],
    flags: {},
    order: 0,
    mode: 0,
    properties: {},
    ...node,
  }
}

function link(
  id: number,
  origin: number,
  target: number,
  targetSlot: number,
  type: string,
) {
  return {
    id,
    origin_id: origin,
    origin_slot: 0,
    target_id: target,
    target_slot: targetSlot,
    type,
  }
}

/** BatchImagesNode saved before autogrow groups had their own input slot. */
export const autogrowBeforeGroupSlot: ClipboardItems = {
  nodes: [
    templateNode({
      id: 1,
      type: 'LoadImage',
      title: 'First image',
      pos: [0, 0],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
      widgets_values: ['example.png', 'image'],
    }),
    templateNode({
      id: 2,
      type: 'LoadImage',
      title: 'Second image',
      pos: [0, 400],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
      widgets_values: ['example.png', 'image'],
    }),
    templateNode({
      id: 3,
      type: 'BatchImagesNode',
      title: 'Template batch',
      pos: [400, 0],
      inputs: [
        { name: 'images.image0', type: 'IMAGE', link: null },
        { name: 'images.image1', type: 'IMAGE', link: null },
      ],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
    }),
  ],
  groups: [],
  reroutes: [],
  links: [link(1, 1, 3, 0, 'IMAGE'), link(2, 2, 3, 1, 'IMAGE')],
  subgraphs: [],
}

/** KSampler saved when nodes listed only their link inputs, not widget inputs. */
export const linkInputsOnly: ClipboardItems = {
  nodes: [
    templateNode({
      id: 1,
      type: 'CheckpointLoaderSimple',
      title: 'Template checkpoint',
      pos: [0, 0],
      outputs: [
        { name: 'MODEL', type: 'MODEL', links: [] },
        { name: 'CLIP', type: 'CLIP', links: [] },
        { name: 'VAE', type: 'VAE', links: [] },
      ],
    }),
    templateNode({
      id: 2,
      type: 'CLIPTextEncode',
      title: 'Template prompt',
      pos: [0, 300],
      inputs: [{ name: 'clip', type: 'CLIP', link: null }],
      outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [] }],
      widgets_values: [''],
    }),
    templateNode({
      id: 3,
      type: 'EmptyLatentImage',
      title: 'Template latent',
      pos: [0, 600],
      outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }],
      widgets_values: [512, 512, 1],
    }),
    templateNode({
      id: 4,
      type: 'KSampler',
      title: 'Template sampler',
      pos: [400, 0],
      inputs: [
        { name: 'model', type: 'MODEL', link: null },
        { name: 'positive', type: 'CONDITIONING', link: null },
        { name: 'negative', type: 'CONDITIONING', link: null },
        { name: 'latent_image', type: 'LATENT', link: null },
      ],
      outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }],
      widgets_values: [0, 'fixed', 20, 8, 'euler', 'normal', 1],
    }),
  ],
  groups: [],
  reroutes: [],
  links: [
    link(1, 1, 4, 0, 'MODEL'),
    link(2, 2, 4, 1, 'CONDITIONING'),
    link(3, 3, 4, 3, 'LATENT'),
  ],
  subgraphs: [],
}

/**
 * The same items in the format saved before reroutes existed, whose links
 * address nodes by their index in `nodes`.
 */
export function toLegacyFormat({ nodes = [], links = [] }: ClipboardItems) {
  const indexOf = (id: ISerialisedNode['id']) =>
    nodes.findIndex((node) => node.id === id)
  return {
    nodes,
    links: links.map((link) => [
      indexOf(link.origin_id),
      link.origin_slot,
      indexOf(link.target_id),
      link.target_slot,
      link.type,
    ]),
  }
}
