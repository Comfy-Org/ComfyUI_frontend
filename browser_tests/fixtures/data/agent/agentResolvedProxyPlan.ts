// https://linear.app/comfyorg/issue/FRONT-5168
// Model the complete writer's result. The applier does not consume repair
// plans yet, so seed the matching declarations and backing sockets too.
import workflow from '@e2e/assets/agent/migrated-host-value/workflow.json' with { type: 'json' }
import { migratedHostAgentWrite } from '@e2e/fixtures/data/agent/agentMigratedHostValue'

export function swappedSeeds(crossed: boolean) {
  const graph = structuredClone(workflow)
  const def = graph.definitions.subgraphs[0]
  const host = graph.nodes.find((n) => n.id === 62)!
  const first = def.nodes.find((n) => n.id === 25)!
  const second = structuredClone(first)
  second.id = 125
  second.widgets_values[0] = 515151
  def.nodes.push(second)
  delete (host.properties as { proxyWidgets?: unknown }).proxyWidgets
  const write = migratedHostAgentWrite('complete')
  const ids = write.promoted.repair.ids
  const original = Object.values(ids)[0]
  const duplicate = {
    input: 'dc04520a-7334-48af-b31d-ff31771a2b9c',
    links: [3040688214605078]
  }
  // Reverse the two promotions. Both underlying sockets and visible controls
  // are named noise_seed. Only the host socket keys must be unique.
  const controls = [
    {
      node: second,
      target: crossed ? first : second,
      key: 'noise_seed_2',
      repair: duplicate
    },
    {
      node: first,
      target: crossed ? second : first,
      key: 'noise_seed',
      repair: original
    }
  ]
  for (const { node, target, key, repair } of controls) {
    const name = 'noise_seed'
    const input = { id: repair.input, name: key, type: 'INT' }
    const plan = {
      entry: node.id + '.' + name,
      input,
      links: repair.links,
      backing: { node: node.id, slot: 0, name },
      skipped: [
        {
          entry: node.id + '.control_after_generate',
          reason: 'control_after_generate has no backing input'
        }
      ]
    }
    Object.assign(ids, { [plan.entry]: { ...repair, plan } })
    const [id] = repair.links
    const [x, y] = def.inputs.at(-1)!.pos
    def.links.push({
      id,
      origin_id: -10,
      origin_slot: def.inputs.length,
      target_id: target.id,
      target_slot: 0,
      type: 'INT'
    })
    def.inputs.push({ ...input, label: name, pos: [x, y + 20], linkIds: [id] })
    Object.assign(target, {
      inputs: [
        { localized_name: name, name, type: 'INT', widget: { name }, link: id }
      ]
    })
    ;(host.inputs as unknown[]).push({
      label: name,
      name: key,
      type: 'INT',
      widget: { name: key },
      link: null
    })
  }
  write.promoted.host_widgets_values.splice(-1, 0, 515151)
  return { graph, write }
}
