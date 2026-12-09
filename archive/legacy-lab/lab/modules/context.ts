// 显式裁剪记忆。此处的 JSON 就是真实模型能看到的全部用户上下文。
export default function run(input: any) {
  const memory = structuredClone(input.outputs.retrieve);
  const dropped: string[] = [];
  while (JSON.stringify(memory).length > input.config.contextChars && memory.events.length) {
    dropped.push(memory.events.shift().id);
  }
  while (JSON.stringify(memory).length > input.config.contextChars && memory.commitments.length) {
    dropped.push(memory.commitments.pop().commitmentId);
  }
  const data = { playerInput: input.playerInput, memory, director: input.outputs.director };
  return {
    data, dropped,
    messages: [
      { role: 'system', content: input.prompts['prompts/generator.txt'] },
      { role: 'user', content: JSON.stringify(data) },
      ...(input.repairError ? [{ role: 'user', content: input.prompts['prompts/repair.txt'] + '\n' + input.repairError }] : [])
    ]
  };
}
