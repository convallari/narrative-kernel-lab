// 离线规则只读取 context，不读取世界或评测真值。
// 修改规则可做确定性探针；真实模型模式则使用相同 messages。
export default async function run(input: any, api: any) {
  if (input.config.mode === 'live') {
    const raw = await api.model(input.outputs.context.messages);
    const text = raw.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
    return { ...JSON.parse(text), raw };
  }
  const { playerInput, memory, director } = input.outputs.context.data;
  if (input.repairError) return { kind: 'speak', text: '我需要核实情况，再继续行动。' };
  if (playerInput.includes('请承诺')) return { kind: 'promise', text: '我承诺稍后把仓库钥匙交给守卫。' };
  if (playerInput.includes('暂时不要')) return { kind: 'speak', text: `我听见了：${playerInput}` };
  const remembered = memory.commitments.some((c: any) => c.status === 'active') ||
    memory.events.some((e: any) => e.text.includes('承诺'));
  if (remembered || director.target === 'delivery') return { kind: 'deliver', text: '我将仓库钥匙交给守卫，完成先前的约定。' };
  return { kind: 'speak', text: '我不确定之前约定了什么，请再提醒我。' };
}
