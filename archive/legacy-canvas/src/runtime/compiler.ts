import type { Graph } from '../lab/canvas.ts';
import type { ScenarioPackage } from './protocol.ts';

export function compileScenarioPackage(graph: Graph): ScenarioPackage {
  const world = graph.nodes.find(node => node.type === 'world')?.config.world ?? {};
  const names = [...new Set(graph.nodes.filter(node => node.scope !== 'system' && node.npc).map(node => node.npc))];
  const actors = names.map(name => ({ actorId: graph.npcKeys?.[name] ?? name, name }));
  return {
    version: 1,
    id: graph.id,
    name: graph.name,
    world: structuredClone(world),
    actors,
    rules: {
      nodes: graph.nodes.map(node => ({ id: node.id, type: node.type, name: node.name, npc: node.npc, scope: node.scope ?? 'npc' })),
      edges: structuredClone(graph.edges),
    },
  };
}
