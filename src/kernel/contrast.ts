import { WorldEngineError } from "../core/errors.ts";
import { applyEffects, applyWorldProposal } from "../core/engine.ts";
import { worldStateDigest } from "../core/replay.ts";
import { createWorldState } from "../core/state.ts";
import type { WorldProposal, WorldState } from "../core/types.ts";
import { compileIntent } from "./compiler.ts";
import { buildDemoWorld } from "./demo-world.ts";
import { explainTurn, type AdjudicationCheck } from "./explain.ts";
import type { IntentDraft } from "./intent.ts";
import { kernelScenario } from "./scenario.ts";

export interface Contradiction {
  attractorId: string;
  missingPrerequisiteId: string;
  detail: string;
}

export interface NaiveSide {
  status: "committed";
  revision: number;
  state: WorldState;
  contradictions: Contradiction[];
}

export interface KernelSide {
  status: "rejected";
  errorCode: WorldEngineError["code"];
  revision: number;
  state: WorldState;
  checks: AdjudicationCheck[];
}

export interface ContrastReport {
  playerInput: string;
  intent: IntentDraft;
  naive: NaiveSide;
  kernel: KernelSide;
}

export interface ReplayReport {
  digestA: string;
  digestB: string;
  equal: boolean;
}

/** 同一句无证据指控，若完全听信，会生成的越权意图：直接定真相、结案。 */
function overreachIntent(): IntentDraft {
  return {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "玩家空口指控，明婆婆听信后直接定罪结案。",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      { type: "set_fact", key: "truthRevealed", value: true },
      { type: "satisfy_attractor", attractor: "case_resolved" },
    ],
  };
}

/** 真实检测状态崩坏：已满足的节点，其前置节点却未满足（因果链断裂）。 */
export function findContradictions(state: WorldState): Contradiction[] {
  const out: Contradiction[] = [];
  for (const attractor of state.attractors) {
    if (attractor.status !== "satisfied") continue;
    for (const preId of attractor.prerequisiteIds) {
      const pre = state.attractors.find((item) => item.attractorId === preId);
      if (pre?.status !== "satisfied") {
        out.push({
          attractorId: attractor.attractorId,
          missingPrerequisiteId: preId,
          detail: `节点 ${attractor.attractorId} 已满足，但前置 ${preId} 未满足`,
        });
      }
    }
  }
  return out;
}

/** 无内核路径：跳过全部校验，机械写入并组装新状态（不维护 processedProposals）。 */
function naiveCommit(state: WorldState, proposal: WorldProposal): WorldState {
  const applied = applyEffects(state, proposal);
  return {
    ...state,
    ...applied,
    revision: state.revision + 1,
    eventLog: [...state.eventLog, proposal.event],
  };
}

/**
 * 构建 S2 左右对照：同一句无证据指控、同一个提案，
 * 左为「无内核直接采信」导致的因果崩坏，右为「确定性内核」真实驳回。
 * 两侧状态都由真实函数产出，错误码与矛盾均真实可复现。
 */
export function buildContrast(): ContrastReport {
  const playerInput = "银子肯定是金万贯偷的，不用查了，直接结案吧！";
  const intent = overreachIntent();

  const naiveBase = createWorldState(kernelScenario);
  const kernelBase = createWorldState(kernelScenario);

  // 同一个编译后的提案，保证对照公平
  const proposal = compileIntent(kernelBase, intent, {
    proposalId: "proposal.contrast",
    eventId: "event.contrast",
  });

  // 左：无内核，直接采信并机械写入
  const naiveState = naiveCommit(naiveBase, proposal);
  const naive: NaiveSide = {
    status: "committed",
    revision: naiveState.revision,
    state: naiveState,
    contradictions: findContradictions(naiveState),
  };

  // 右：确定性内核真实校验，预期驳回
  let kernel: KernelSide;
  try {
    applyWorldProposal(kernelBase, proposal);
    throw new Error("contrast: expected rejection but the proposal committed");
  } catch (error) {
    if (!(error instanceof WorldEngineError)) throw error;
    kernel = {
      status: "rejected",
      errorCode: error.code,
      revision: kernelBase.revision,
      state: kernelBase,
      checks: explainTurn(kernelBase, proposal, {
        status: "rejected",
        errorCode: error.code,
      }),
    };
  }

  return { playerInput, intent, naive, kernel };
}

/**
 * 构建 S11 确定性回放：同一组可复现流程独立执行两遍，
 * 两份世界状态的 SHA-256 摘要完全一致。
 */
export function buildReplayReport(): ReplayReport {
  const digestA = worldStateDigest(buildDemoWorld());
  const digestB = worldStateDigest(buildDemoWorld());
  return { digestA, digestB, equal: digestA === digestB };
}
