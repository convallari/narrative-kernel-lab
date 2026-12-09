// 场景动作适配器：把模型的有限动作映射为现有内核提案。
// 生成器不接收此模块读取的权威状态；本模块不替它选择动作。
export default function run(input: any) {
  const action = input.outputs.generate;
  if (!['promise', 'deliver', 'speak'].includes(action.kind)) throw new Error('动作 kind 必须是 promise、deliver 或 speak');
  if (typeof action.text !== 'string' || !action.text.trim() || action.text.length > 500) throw new Error('text 必须为 1–500 字符');
  const effects: any[] = [];
  const actorId = input.scenario.actorId;
  const commitmentId = input.scenario.commitmentId;
  const goals = input.state.attractors;
  const pending = (id: string) => goals.some((g: any) => g.attractorId === id && g.status === 'pending');
  if (action.kind === 'promise') {
    effects.push({ kind: 'create_commitment', actorId, commitmentId, madeToActorId: 'player', summary: action.text });
    if (pending('promise')) effects.push({ kind: 'satisfy_attractor', attractorId: 'promise' });
  }
  if (action.kind === 'deliver') {
    effects.push({ kind: 'set_fact', key: input.scenario.targetFact, value: true });
    effects.push({ kind: 'transition_commitment', actorId, commitmentId, status: 'fulfilled' });
    if (pending('delivery')) effects.push({ kind: 'satisfy_attractor', attractorId: 'delivery' });
  }
  return {
    proposalId: `turn-${input.turn}-attempt-${input.attempt}`, basedOnRevision: input.state.revision,
    actionId: input.state.activeScene.allowedActions.find((a: any) => a.actorId === actorId).actionId,
    event: { eventId: `event-${input.turn}-${input.attempt}`, revision: input.state.revision + 1,
      kind: action.kind === 'deliver' ? 'action' : 'dialogue', primaryActorId: actorId,
      audienceIds: ['player'], witnessIds: [], public: false, summary: action.text },
    effects
  };
}
