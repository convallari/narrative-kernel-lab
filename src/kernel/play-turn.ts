import type { ModelSettings } from "../lab/types.ts";
import type { WorldState } from "../core/types.ts";
import type { KernelConfig } from "../core/kernel-config.ts";
import { validateConfig } from "../core/kernel-config.ts";
import { proposeIntent } from "./intent-adapter.ts";
import { runKernelTurn, type KernelTurnResult } from "./turn.ts";
import type { ExtraApply, ExtraValidate } from "../core/engine.ts";
import type { IntentDraft } from "./intent.ts";

export type LiveKernelTurn = KernelTurnResult & { intent: IntentDraft };

/**
 * 单 AI 兼容内核回合：玩家自然语言 → 模型生成意图 → 确定性内核按配置裁决。
 */
export async function playKernelTurn(
  settings: ModelSettings,
  state: WorldState,
  playerInput: string,
  config: KernelConfig,
  signal?: AbortSignal,
  extraValidate?: ExtraValidate,
  extraApply?: ExtraApply,
): Promise<LiveKernelTurn> {
  const intent = await proposeIntent(settings, state, playerInput, config, signal);
  const result = runKernelTurn(
    state,
    intent,
    undefined,
    validateConfig(config),
    extraValidate,
    extraApply,
  );
  return { ...result, intent };
}
