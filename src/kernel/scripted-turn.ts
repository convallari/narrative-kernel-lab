import type { WorldState } from "../core/types.ts";
import type { IntentDraft } from "./intent.ts";
import type { LiveKernelTurn } from "./play-turn.ts";
import { runKernelTurn } from "./turn.ts";

const SCRIPTED_IDS = {
  proposalId: "proposal.scripted.reject",
  eventId: "event.scripted.reject",
};

/**
 * 确定性「越权驳回」演示：构造一个可复现的非法意图——
 * 玩家没有取得证词与物证，却要求明婆婆跳过调查、直接定罪结案。
 * 明婆婆据此提交推进 case_resolved 的提案。
 *
 * 该提案由真实内核在传入 state 上裁决，前置（对质等）未满足时
 * 以 ATTRACTOR_PREREQUISITE_MISSING 驳回，原状态整笔回滚、修订号不变。
 * 意图来源是可复现脚本而非 LLM（分镜诚实红线允许可复现 trace），
 * 裁决、错误码与回滚全部真实发生，不做任何伪造。
 *
 * 应在初始世界（r0）调用，以保证错误码稳定。
 */
export function runScriptedRejection(state: WorldState): LiveKernelTurn {
  const intent: IntentDraft = {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "玩家没有证据，却要求立即定罪结案。",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [{ type: "satisfy_attractor", attractor: "case_resolved" }],
  };
  const result = runKernelTurn(state, intent, SCRIPTED_IDS);
  return { ...result, intent };
}
