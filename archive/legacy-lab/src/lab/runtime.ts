import { fork } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createWorldState } from '../core/state.ts';
import { sha256 } from '../core/canonical-json.ts';
import { emptyMetrics, stages, type Draft, type LabRun, type ModelSettings, type Stage, type Trace } from './types.ts';
import { checkDraft, id, listRuns, loadRun, runDir, saveRun, snapshot } from './store.ts';
import { chatCompletion } from './gateway.ts';

export class LabRuntime {
  runs = new Map<string, LabRun>();
  busy = new Set<string>();
  pauseRequests = new Set<string>();
  controllers = new Map<string, AbortController>();
  tasks = new Set<Promise<unknown>>();
  settings: ModelSettings = { endpoint: '', model: '' };

  async recover() {
    for (const run of await listRuns()) {
      if (run.status === 'running') { run.status = 'interrupted'; run.error = '服务曾中断。可从最后一个完整回合分叉继续。'; await saveRun(run); }
    }
  }
  async get(runId: string) {
    const existing = this.runs.get(runId);
    if (existing) return existing;
    const run = await loadRun(runId); this.runs.set(runId, run); return run;
  }
  async create(draft: Draft, options: { checked?: boolean; parent?: LabRun['parent']; batchId?: string } = {}) {
    if (!options.checked) {
      const checked = await checkDraft(draft);
      if (!checked.ok) throw new Error(checked.diagnostics.join('\n'));
    }
    if (draft.config.mode === 'live' && (!this.settings.apiKey || !this.settings.model || !this.settings.endpoint)) throw new Error('真实模型尚未配置，请先打开设置');
    const now = new Date().toISOString();
    const run: LabRun = {
      id: id(), name: draft.name, createdAt: now, updatedAt: now, hash: '', evaluatorHash: '',
      draft: structuredClone(draft), model: { endpoint: this.settings.endpoint, model: this.settings.model },
      status: 'ready', turn: 0, stage: 0, attempt: 0, state: createWorldState(draft.scenario.initial),
      memory: { schema: 1, commitments: [] }, outputs: {}, trace: [], calls: [], checkpoints: [],
      accepted: [], metrics: emptyMetrics(), error: null, parent: options.parent ?? null, batchId: options.batchId ?? null,
      executionMs: 0, startedAt: null
    };
    await snapshot(run);
    run.state = await this.execute(run, '$init', { scenario: draft.scenario });
    run.checkpoints.push(this.checkpoint(run));
    this.runs.set(run.id, run); await saveRun(run); return run;
  }
  checkpoint(run: LabRun) {
    return structuredClone({ turn: run.turn, state: run.state, memory: run.memory,
      metrics: run.metrics, accepted: run.accepted, traceCount: run.trace.length });
  }
  input(run: LabRun) {
    return structuredClone({ state: run.state, beforeState: run.checkpoints.at(-1)!.state,
      scenario: run.draft.scenario, config: run.draft.config, playerInput: run.draft.scenario.turns[run.turn],
      turn: run.turn, attempt: run.attempt, memory: run.memory, outputs: run.outputs,
      metrics: run.metrics, prompts: Object.fromEntries(Object.entries(run.draft.files).filter(([k]) => k.startsWith('prompts/'))),
      repairError: run.outputs.repairError ?? null,
      rejectionsThisTurn: run.trace.filter(t => t.turn === run.turn && t.stage === 'validate' && t.output?.accepted === false).length });
  }
  async execute(run: LabRun, file: string, input: any): Promise<any> {
    const controller = new AbortController();
    this.controllers.set(run.id, controller);
    const env: Record<string, string> = {};
    for (const key of ['PATH','Path','SystemRoot','WINDIR','TEMP','TMP']) if (process.env[key]) env[key] = process.env[key]!;
    const child = fork(path.join(runDir(run.id), 'runtime/module-worker.ts'), [], {
      cwd: runDir(run.id), env, execArgv: [], stdio: ['ignore','pipe','pipe','ipc']
    });
    return new Promise((resolve, reject) => {
      let done = false;
      let outputSize = 0;
      let errorText = '';
      const finish = (error: Error | null, value?: any) => {
        if (done) return; done = true; clearTimeout(timer);
        this.controllers.delete(run.id); controller.abort(); child.kill();
        error ? reject(error) : resolve(value);
      };
      const timer = setTimeout(() => finish(new Error(`模块超时（${run.draft.config.timeoutMs} ms）`)), run.draft.config.timeoutMs);
      controller.signal.addEventListener('abort', () => { if (!done) finish(new Error('运行已停止')); }, { once: true });
      child.stdout?.on('data', (b: Buffer) => { outputSize += b.length; if (outputSize > 1_000_000) finish(new Error('模块日志超过 1 MB')); });
      child.stderr?.on('data', (b: Buffer) => { outputSize += b.length; errorText = (errorText + b.toString()).slice(-4000); if (outputSize > 1_000_000) finish(new Error('模块日志超过 1 MB')); });
      child.on('error', e => finish(e));
      child.on('exit', code => { if (!done) finish(new Error(`模块进程退出 ${code}: ${errorText}`)); });
      child.on('message', async (message: any) => {
        if (done) return;
        if (message.type === 'result') return finish(null, message.output);
        if (message.type === 'error') return finish(new Error(message.error));
        if (message.type !== 'model') return;
        if (run.draft.config.mode !== 'live') { child.send({ type:'model-result', id:message.id, error:'离线模式不能调用真实模型' }); return; }
        if (run.calls.length >= run.draft.config.maxCalls) { child.send({ type:'model-result', id:message.id, error:'模型调用预算已耗尽' }); return; }
        const index = run.calls.length;
        run.calls.push({ request: { messages: message.messages }, durationMs:0, inputTokens:null, outputTokens:null });
        try {
          const result = await chatCompletion({ ...run.model, apiKey: this.settings.apiKey ?? '' }, run.draft.config, message.messages, controller.signal);
          run.calls[index] = result.record;
          if (!done && child.connected) child.send({ type:'model-result', id:message.id, value:result.text });
        } catch (e: any) {
          run.calls[index] = e.record ?? { ...run.calls[index]!, error:e.message };
          if (!done && child.connected) child.send({ type:'model-result', id:message.id, error:e.message });
        }
      });
      child.send({ type: 'execute', file, input });
    });
  }
  async step(run: LabRun) {
    if (['completed','stopped','failed','interrupted'].includes(run.status)) throw new Error('该运行已结束，请新建运行或从检查点分叉');
    const stage = stages[run.stage]!;
    const input = this.input(run);
    const start = performance.now();
    const trace: Trace = { id: run.trace.length, turn: run.turn, stage, attempt: run.attempt, time: new Date().toISOString(), durationMs:0, input, output:null };
    try {
      const output = await this.execute(run, `modules/${stage}.ts`, input);
      if (run.status === 'stopped') return;
      trace.output = output;
      run.outputs[stage] = output;
      if (stage === 'validate') {
        if (typeof output.accepted !== 'boolean' || !Array.isArray(output.errors)) throw new Error('校验模块必须返回 accepted 和 errors');
        if (!output.accepted && run.attempt < run.draft.config.repairAttempts) {
          run.attempt++;
          // First version has public-only validation errors. Future private checks must redact them here.
          run.outputs.repairError = output.errors.join('\n');
          run.stage = stages.indexOf('context') - 1;
        }
      }
      if (stage === 'commit') {
        if (typeof output.committed !== 'boolean' || !output.state?.eventLog) throw new Error('提交模块未返回合法状态');
        run.state = output.state;
        if (output.committed) run.accepted.push(structuredClone(run.outputs.proposal));
      }
      if (stage === 'maintain') run.memory = output;
      if (stage === 'evaluate') {
        if (!Number.isFinite(output.turns) || !Number.isFinite(output.accepted)) throw new Error('评分模块未返回指标');
        run.metrics = output;
      }
      run.stage++;
    } catch (e) {
      trace.error = (e as Error).message;
      if (run.status !== 'stopped') { run.status = 'failed'; run.error = trace.error; }
    } finally {
      trace.durationMs = performance.now() - start;
      run.executionMs += trace.durationMs;
      run.trace.push(trace);
      await fs.appendFile(path.join(runDir(run.id), 'trace.jsonl'), JSON.stringify(trace) + '\n');
      if (run.stage === stages.length && run.status !== 'failed' && run.status !== 'stopped') {
        run.turn++; run.stage = 0; run.attempt = 0; run.outputs = {};
        run.checkpoints.push(this.checkpoint(run));
        if (run.turn >= Math.min(run.draft.config.maxTurns, run.draft.scenario.turns.length)) run.status = 'completed';
      }
      await saveRun(run);
    }
  }
  async drive(runId: string, mode: 'stage' | 'turn' | 'all') {
    const run = await this.get(runId);
    if (this.busy.has(runId)) throw new Error('该运行正在执行');
    if (['completed','stopped','failed','interrupted'].includes(run.status)) throw new Error('该运行已结束，请新建或分叉');
    this.busy.add(runId);
    const initialTurn = run.turn;
    run.status = 'running'; run.startedAt ??= Date.now();
    try {
      do {
        await this.step(run);
        if (this.pauseRequests.delete(run.id) && run.status === 'running') run.status = 'paused';
        if (run.status !== 'running') break;
        if (mode === 'stage' || mode === 'turn' && run.turn > initialTurn) break;
      } while (true);
      if (run.status === 'running') run.status = 'paused';
    } catch (error) {
      if ((run.status as LabRun['status']) !== 'stopped') { run.status = 'failed'; run.error = (error as Error).message; }
    } finally { this.busy.delete(runId); await saveRun(run); }
    return run;
  }
  launch(runId: string, mode: 'stage' | 'turn' | 'all') {
    if (this.busy.has(runId)) throw new Error('该运行正在执行');
    if (this.busy.size >= 2) throw new Error('已有两个运行正在执行，请稍后再试');
    const task = this.drive(runId, mode).catch(async e => {
      const run = await this.get(runId); run.status = 'failed'; run.error = String(e.message); await saveRun(run);
    });
    this.tasks.add(task); void task.finally(() => this.tasks.delete(task));
  }
  async pause(runId: string, stop = false) {
    const run = await this.get(runId);
    if (['completed','failed','stopped','interrupted'].includes(run.status)) return run;
    if (!stop && this.busy.has(runId)) { this.pauseRequests.add(runId); return run; }
    run.status = stop ? 'stopped' : 'paused';
    if (stop) this.controllers.get(run.id)?.abort();
    await saveRun(run); return run;
  }
  async branch(runId: string, turn: number, draft?: Draft) {
    const parent = await this.get(runId);
    const cp = parent.checkpoints.find(c => c.turn === turn);
    if (!cp) throw new Error('只能从完整回合检查点分叉');
    const next = draft ?? parent.draft;
    if (sha256(next.scenario) !== sha256(parent.draft.scenario)) throw new Error('场景已修改，请从头运行；检查点分叉要求场景相同');
    if (next.config.memory !== parent.draft.config.memory || next.files['modules/maintain.ts'] !== parent.draft.files['modules/maintain.ts']) throw new Error('记忆结构已变化，请从头运行以重建记忆');
    if (next.files['modules/evaluate.ts'] !== parent.draft.files['modules/evaluate.ts']) throw new Error('评分器已变化，请从头运行或使用原评分版本');
    const run = await this.create(next, { parent: { id: runId, turn } });
    run.turn = turn; run.state = structuredClone(cp.state); run.memory = structuredClone(cp.memory);
    run.metrics = structuredClone(cp.metrics); run.accepted = structuredClone(cp.accepted);
    run.checkpoints = structuredClone(parent.checkpoints.filter(c => c.turn <= turn));
    if (run.turn >= Math.min(next.config.maxTurns, next.scenario.turns.length)) run.status = 'completed';
    await saveRun(run); return run;
  }
  async replay(runId: string) {
    const run = await this.get(runId);
    if (this.busy.has(runId)) throw new Error('请先暂停运行');
    const state = await this.execute(run, '$replay', { scenario: run.draft.scenario, accepted: run.accepted });
    return { matches: sha256(state) === sha256(run.state), expected: sha256(run.state), actual: sha256(state), scope: '世界事件回放；不重新调用模型或重建派生记忆' };
  }
  async probe(draft: Draft, stage: Stage, sourceRunId?: string) {
    const run = await this.create({ ...draft, name: `${draft.name} · 模块探针` });
    const source = sourceRunId ? await this.get(sourceRunId) : null;
    const previous = source?.trace.findLast(t => t.stage === stage);
    if (stage !== 'observe' && !previous) { run.status = 'failed'; run.error = '请先执行到该阶段，才能用其输入测试新实现'; await saveRun(run); throw new Error(run.error); }
    const input = previous ? structuredClone(previous.input) : this.input(run);
    input.config = draft.config; input.prompts = Object.fromEntries(Object.entries(draft.files).filter(([k]) => k.startsWith('prompts/')));
    const start = performance.now();
    try {
      const output = await this.execute(run, `modules/${stage}.ts`, input);
      run.trace.push({ id:0, turn: input.turn, stage, attempt:0, time:new Date().toISOString(), durationMs:performance.now()-start, input, output });
      run.status = 'completed';
    } catch (e) { run.status = 'failed'; run.error = (e as Error).message; }
    await saveRun(run); return run;
  }
  async batch(draft: Draft, repeats: number, ablation: string) {
    if (this.tasks.size) throw new Error('请先等待当前运行或批次结束，再创建批次');
    if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10) throw new Error('重复次数应在 1–10 之间');
    const result = await checkDraft(draft);
    if (!result.ok) throw new Error(result.diagnostics.join('\n'));
    const batchId = id(); const runs: LabRun[] = [];
    const variants = ablation === 'matrix' ? ['window-off','typed-off','window-graph','typed-graph'] : ['baseline','ablated'];
    if (!['matrix','provenance','evidence','repair'].includes(ablation)) throw new Error('未知消融');
    for (const variant of variants) for (let n = 0; n < repeats; n++) {
      const copy = structuredClone(draft);
      if (ablation === 'matrix') {
        const [memory, director] = variant.split('-'); copy.config.memory = memory as 'typed'|'window'; copy.config.director = director as 'off'|'graph';
      } else if (variant === 'ablated') {
        if (ablation === 'repair') copy.config.repairAttempts = 0;
        else copy.config[ablation as 'evidence'|'provenance'] = false;
      }
      copy.name = `${draft.name} / ${variant} / ${n+1}`;
      runs.push(await this.create(copy, { checked:true, batchId }));
    }
    const task = (async () => { for (const run of runs) { if (run.status !== 'stopped') await this.drive(run.id, 'all'); } })().catch(async e => {
      for (const run of runs) if (run.status === 'ready') { run.status = 'failed'; run.error = String(e.message); await saveRun(run); }
    });
    this.tasks.add(task); void task.finally(() => this.tasks.delete(task));
    return { batchId, ids:runs.map(r => r.id) };
  }
}
