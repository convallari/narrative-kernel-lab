// 独立评分。只统计结构可判定项；不将生成器自述当作评分。
export default function run(input: any) {
  const previous = input.metrics;
  const commitments = input.state.actors.flatMap((a: any) => a.commitments);
  const before = input.beforeState.actors.flatMap((a: any) => a.commitments);
  const probe = before.some((c: any) => c.status === 'active');
  const remembered = input.outputs.context.data.memory;
  const hit = remembered.commitments.some((c: any) => c.status === 'active') ||
    remembered.events.some((e: any) => e.text.includes('承诺'));
  const fulfilled = commitments.filter((c: any) => c.status === 'fulfilled').length;
  return {
    turns: previous.turns + 1,
    accepted: previous.accepted + (input.outputs.commit.committed ? 1 : 0),
    rejected: previous.rejected + input.rejectionsThisTurn,
    completedGoals: input.state.attractors.filter((g: any) => g.status === 'satisfied').length,
    totalGoals: input.state.attractors.length,
    delivered: input.state.facts[input.scenario.targetFact] === true,
    fulfilled, invalidFulfillment: input.state.facts[input.scenario.targetFact] === true ? 0 : fulfilled,
    recallHits: previous.recallHits + (probe && hit ? 1 : 0),
    recallProbes: previous.recallProbes + (probe ? 1 : 0),
    memoryBytes: new TextEncoder().encode(JSON.stringify(input.memory)).length
  };
}
