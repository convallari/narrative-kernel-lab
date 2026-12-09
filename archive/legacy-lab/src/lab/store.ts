import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import ts from 'typescript';
import { createWorldState } from '../core/state.ts';
import { sha256 } from '../core/canonical-json.ts';
import { stages, type Draft, type LabRun } from './types.ts';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const dataRoot = path.resolve(process.env.NARRATIVE_LAB_DATA ?? path.join(projectRoot, 'private/lab'));
export const id = () => randomUUID();
export function safeId(value: string): string {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new Error('无效的记录 ID');
  return value;
}
export const runDir = (runId: string) => path.join(dataRoot, 'runs', safeId(runId));
const writes = new Map<string, Promise<void>>();
export async function atomicJson(file: string, value: unknown) {
  const content = JSON.stringify(value, null, 2);
  const previous = writes.get(file) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    await fs.writeFile(temp, content);
    for (let attempt = 0; ; attempt++) {
      try { await fs.rename(temp, file); break; }
      catch (error: any) {
        // Windows readers/virus scanners can briefly hold a replace target open.
        if (!['EPERM','EACCES','EBUSY'].includes(error.code) || attempt >= 8) throw error;
        await new Promise(resolve => setTimeout(resolve, Math.min(25 * 2 ** attempt, 400)));
      }
    }
  });
  writes.set(file,current);
  try { await current; } finally { if (writes.get(file) === current) writes.delete(file); }
}
export async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await fs.readFile(file, 'utf8')) as T;
}
export async function defaultDraft(): Promise<Draft> {
  const files: Record<string, string> = {};
  for (const stage of stages) files[`modules/${stage}.ts`] = await fs.readFile(path.join(projectRoot, `lab/modules/${stage}.ts`), 'utf8');
  for (const name of ['generator', 'repair']) files[`prompts/${name}.txt`] = await fs.readFile(path.join(projectRoot, `lab/prompts/${name}.txt`), 'utf8');
  for (const file of await fs.readdir(path.join(projectRoot, 'src/core'))) {
    if (file.endsWith('.ts')) files[`kernel/core/${file}`] = await fs.readFile(path.join(projectRoot, 'src/core', file), 'utf8');
  }
  files['kernel/index.ts'] = "export * from './core/engine.ts';\nexport * from './core/projection.ts';\nexport * from './core/state.ts';\nexport * from './core/replay.ts';\n";
  return {
    name: '钥匙交付 · 类型化记忆', scenario: await readJson(path.join(projectRoot, 'lab/scenarios/key-delivery.json')),
    config: { memory: 'typed', director: 'off', mode: 'offline', windowSize: 2, contextChars: 6000,
      provenance: true, evidence: true, repairAttempts: 1, maxCalls: 20, maxTurns: 50,
      timeoutMs: 60000, temperature: 0, maxOutputTokens: 800 }, files
  };
}
export function validateDraft(draft: Draft): void {
  if (!draft || typeof draft.name !== 'string' || !draft.name.trim()) throw new Error('方案名称不能为空');
  if (!draft.scenario || !Array.isArray(draft.scenario.turns) || draft.scenario.turns.length < 1 || draft.scenario.turns.length > 300) throw new Error('场景需要 1–300 条输入');
  if (draft.scenario.turns.some(t => typeof t !== 'string' || !t.trim() || t.length > 10000)) throw new Error('每条输入需要 1–10000 字符');
  for (const field of ['name','description','actorId','commitmentId','item','recipient','targetFact'] as const) {
    if (typeof draft.scenario[field] !== 'string' || !draft.scenario[field].trim()) throw new Error(`场景缺少 ${field}`);
  }
  const world = createWorldState(draft.scenario.initial);
  if (!world.actors.some(a => a.actorId === draft.scenario.actorId)) throw new Error('运行角色不在场景中');
  if (!world.activeScene?.allowedActions.some(a => a.actorId === draft.scenario.actorId)) throw new Error('运行角色需要允许的动作');
  const c = draft.config;
  if (!c || !['window','typed'].includes(c.memory) || !['off','graph'].includes(c.director) || !['offline','live'].includes(c.mode)) throw new Error('无效的策略组合');
  for (const [name, min, max] of [['windowSize',0,1000],['contextChars',200,100000],['repairAttempts',0,5],['maxCalls',1,1000],['maxTurns',1,300],['timeoutMs',100,180000],['maxOutputTokens',50,16000]] as const) {
    if (!Number.isInteger(c[name]) || c[name] < min || c[name] > max) throw new Error(`${name} 应在 ${min}–${max} 之间`);
  }
  if (!Number.isFinite(c.temperature) || c.temperature < 0 || c.temperature > 2) throw new Error('temperature 应在 0–2 之间');
  if (typeof c.provenance !== 'boolean' || typeof c.evidence !== 'boolean') throw new Error('消融开关必须为布尔值');
  if (!draft.files || Object.keys(draft.files).length > 100) throw new Error('无效的模块文件集合');
  for (const [file, source] of Object.entries(draft.files)) {
    if (!/^(modules\/[\w-]+\.ts|prompts\/[\w-]+\.txt|kernel\/(core\/)?[\w-]+\.ts)$/.test(file)) throw new Error(`不允许的实验文件路径：${file}`);
    if (typeof source !== 'string' || source.length > 200000) throw new Error(`文件过大：${file}`);
  }
  for (const stage of stages) if (!draft.files[`modules/${stage}.ts`]) throw new Error(`缺少模块：${stage}`);
  for (const file of ['prompts/generator.txt','prompts/repair.txt','kernel/index.ts']) if (!draft.files[file]) throw new Error(`缺少文件：${file}`);
}

export async function checkDraft(draft: Draft): Promise<{ ok: boolean; diagnostics: string[] }> {
  try { validateDraft(draft); } catch (e) { return { ok: false, diagnostics: [String((e as Error).message)] }; }
  const directory = path.join(dataRoot, 'checks', id());
  await writeFiles(directory, draft.files);
  const files = Object.keys(draft.files).filter(f => f.endsWith('.ts')).map(f => path.join(directory, f));
  const program = ts.createProgram(files, { noEmit: true, allowImportingTsExtensions: true,
    module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2024, strict: false, skipLibCheck: true, types: ['node'],
    typeRoots: [path.join(projectRoot, 'node_modules/@types')] });
  const diagnostics = ts.getPreEmitDiagnostics(program).map(d => {
    const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null;
    return `${d.file ? path.relative(directory, d.file.fileName) : '配置'}${pos ? `:${pos.line + 1}:${pos.character + 1}` : ''} ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`;
  });
  // This directory is a newly created UUID child of the fixed checks directory.
  if (path.dirname(directory) !== path.join(dataRoot, 'checks')) throw new Error('检查目录越界');
  await fs.rm(directory, { recursive: true, force: true });
  return { ok: diagnostics.length === 0, diagnostics };
}
async function writeFiles(directory: string, files: Record<string, string>) {
  for (const [name, source] of Object.entries(files)) {
    const target = path.join(directory, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, source);
  }
  await fs.writeFile(path.join(directory, 'package.json'), '{"type":"module"}');
}
export async function snapshot(run: LabRun) {
  const directory = runDir(run.id);
  await writeFiles(directory, run.draft.files);
  await fs.mkdir(path.join(directory, 'runtime'), { recursive: true });
  const runtime: Record<string, string> = {};
  for (const file of ['module-worker.ts','runtime.ts','types.ts','gateway.ts','store.ts']) {
    runtime[file] = await fs.readFile(path.join(projectRoot, 'src/lab', file), 'utf8');
    await fs.writeFile(path.join(directory, 'runtime', file), runtime[file]!);
  }
  run.hash = sha256({ draft: run.draft, runtime, node: process.version, model: run.model });
  run.evaluatorHash = sha256(run.draft.files['modules/evaluate.ts']);
  await atomicJson(path.join(directory, 'manifest.json'), { id: run.id, createdAt: run.createdAt,
    hash: run.hash, evaluatorHash: run.evaluatorHash, draft: run.draft, model: run.model,
    node: process.version, typescript: ts.version, parent: run.parent, batchId: run.batchId });
}
export async function saveRun(run: LabRun) {
  run.updatedAt = new Date().toISOString();
  await atomicJson(path.join(runDir(run.id), 'run.json'), run);
}
export async function loadRun(runId: string) { return readJson<LabRun>(path.join(runDir(runId), 'run.json')); }
export async function listRuns() {
  const root = path.join(dataRoot, 'runs');
  const dirs = await fs.readdir(root).catch(() => [] as string[]);
  const runs: LabRun[] = [];
  for (const dir of dirs) { try { runs.push(await loadRun(dir)); } catch { /* Incomplete directories are not indexed. */ } }
  return runs.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}
