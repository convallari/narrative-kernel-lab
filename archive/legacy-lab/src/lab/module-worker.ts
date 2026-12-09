// Copied into every run. Trusted local code runs in a disposable process, not a security sandbox.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const pending = new Map<number, { resolve: (value: string) => void; reject: (error: Error) => void }>();
let serial = 0;
process.on('message', async (message: any) => {
  if (message.type === 'model-result') {
    const item = pending.get(message.id);
    if (item) { pending.delete(message.id); message.error ? item.reject(new Error(message.error)) : item.resolve(message.value); }
    return;
  }
  if (message.type !== 'execute') return;
  try {
    const root = process.cwd();
    const core = await import(pathToFileURL(path.join(root, 'kernel/index.ts')).href);
    if (message.file === '$init' || message.file === '$replay') {
      const initial = core.createWorldState(message.input.scenario.initial);
      const output = message.file === '$init' ? initial : core.replayWorld(initial, message.input.accepted);
      process.send?.({ type: 'result', output }); return;
    }
    const module = await import(pathToFileURL(path.join(root, message.file)).href);
    if (typeof module.default !== 'function') throw new Error('模块必须 default export 一个函数');
    const model = (messages: any) => new Promise<string>((resolve, reject) => {
      const id = ++serial; pending.set(id, { resolve, reject }); process.send?.({ type: 'model', id, messages });
    });
    const output = await module.default(message.input, { core, model });
    if (output === undefined) throw new Error('模块返回了 undefined，需要 JSON 输出');
    const json = JSON.stringify(output);
    if (json.length > 4_000_000) throw new Error('模块输出超过 4 MB');
    process.send?.({ type: 'result', output: JSON.parse(json), peakRss: process.memoryUsage().rss });
  } catch (e) { process.send?.({ type: 'error', error: (e as Error).stack ?? String(e) }); }
});
