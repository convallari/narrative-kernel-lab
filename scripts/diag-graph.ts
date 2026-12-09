// 诊断：真实模型跑 graph turn，打印每个节点的原始返回与解析错误，定位"始终无法产出合法意图"
import path from 'node:path';
import { chatCompletion } from '../src/lab/gateway.ts';
import {
  aiNodeConfig, defaultKernelConfig, requireKernelNode,
} from '../src/core/kernel-config.ts';
import { runGraphTurn } from '../src/kernel/graph-runner.ts';
import { createWorldState } from '../src/core/state.ts';
import { buildWorldFromSpec } from '../src/core/scenario-spec.ts';
import { floatingLanternSpec } from '../src/kernel/floating-lantern-spec.ts';
import { normalizeModelOutput } from '../src/kernel/intent-parse.ts';
import { parseIntentDraft } from '../src/kernel/intent-adapter.ts';
import { dataRoot, readJson } from '../src/lab/store.ts';

const settings = await readJson<{ endpoint: string; model: string }>(
  path.join(dataRoot, 'settings.json'),
);
let apiKey = process.env.NARRATIVE_MODEL_KEY ?? '';
if (!apiKey) {
  const source = await readJson<{ path: string }>(
    path.join(dataRoot, 'provider-source.json'),
  );
  const provider = await readJson<{ baseUrl: string; model: string; apiKey: string }>(
    source.path,
  );
  apiKey = provider.apiKey.trim();
}
const fullSettings = { ...settings, apiKey };
console.log('endpoint=', settings.endpoint, 'model=', settings.model, 'keyLen=', apiKey.length);

const config = defaultKernelConfig();
const state = createWorldState(buildWorldFromSpec(floatingLanternSpec));
const parseCfg = requireKernelNode(config, 'parse').config;
const present = state.activeScene?.presentActorIds ?? [];

const loggedChat = async (nodeId: string, cfg2: typeof config, messages: Array<{ role: string; content: string }>, signal: AbortSignal) => {
  const cfg = aiNodeConfig(cfg2, nodeId);
  const res = await chatCompletion(
    fullSettings,
    { temperature: cfg.temperature, maxOutputTokens: cfg.maxOutputTokens, thinking: cfg.thinking },
    messages,
    signal,
    cfg.jsonOnly,
  );
  console.log(`\n===== CHAT ${nodeId} (jsonOnly=${cfg.jsonOnly}) =====`);
  console.log('RAW:', JSON.stringify(res.text).slice(0, 1800));
  if (nodeId === 'n.ai') {
    try {
      const parsed = normalizeModelOutput(res.text, parseCfg);
      const draft = parseIntentDraft(JSON.stringify(parsed), present);
      console.log('PARSE_OK primary=', draft.primaryActor, 'effects=', draft.effects.length);
    } catch (pe) {
      console.log('PARSE_ERROR:', (pe as Error).message);
    }
  }
  return res;
};

try {
  const result = await runGraphTurn(
    fullSettings, state, '我走到水码头，向附近的人打听心灯银匣的下落',
    config, AbortSignal.timeout(120000), loggedChat,
  );
  console.log('\nGRAPH_OK status=', result.turn.status, 'revision=', result.turn.revision);
} catch (e) {
  console.log('\nGRAPH_ERROR:', (e as Error).message);
}
