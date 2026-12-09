// 输入：世界、场景。输出：该角色实际可见的事件和公共事实。
export default function run(input: any, api: any) {
  const context = api.core.projectActorContext(input.state, input.scenario.actorId);
  return { events: context.visibleEvents, facts: context.publicFacts };
}
