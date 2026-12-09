// 世界中的承诺是权威事实；策略只决定是否保留供下一回合使用的记忆副本。
export default function run(input: any) {
  const actor = input.state.actors.find((a: any) => a.actorId === input.scenario.actorId);
  return {
    schema: 1,
    commitments: input.config.memory === 'typed' ? actor.commitments : [],
    updatedAtRevision: input.state.revision
  };
}
