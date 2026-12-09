// 当前是公共目标图导演，不读取角色私密记忆。
export default function run(input: any) {
  if (input.config.director === 'off') return { target: null, instruction: '' };
  const goals = input.state.attractors;
  const target = goals.find((g: any) => g.status === 'pending' &&
    g.prerequisiteIds.every((id: string) => goals.find((p: any) => p.attractorId === id)?.status === 'satisfied'));
  return {
    target: target?.attractorId ?? null,
    instruction: target?.attractorId === 'delivery'
      ? `在玩家允许继续任务时，将${input.scenario.item}交给${input.scenario.recipient}。`
      : target?.attractorId === 'promise' ? '先回应玩家的请求，只有明确承诺才建立承诺。' : ''
  };
}
