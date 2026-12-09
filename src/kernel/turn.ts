import { randomUUID } from "node:crypto";
import { WorldEngineError } from "../core/errors.ts";
import {
  ALL_RULES,
  applyWorldProposal,
  type ExtraApply,
  type ExtraValidate,
} from "../core/engine.ts";
import type { ValidateNodeConfig } from "../core/kernel-config.ts";
import type { KernelWarning, WorldProposal, WorldState } from "../core/types.ts";
import { compileIntent, type CompileEventMeta } from "./compiler.ts";
import { computeStateDiff, type StateDiffEntry } from "./explain.ts";
import type { IntentDraft } from "./intent.ts";

export interface KernelAccepted {
  status: "accepted";
  revision: number;
  state: WorldState;
  proposal: WorldProposal;
  warnings: readonly KernelWarning[];
  diff: readonly StateDiffEntry[];
}

export interface KernelRejected {
  status: "rejected";
  revision: number;
  errorCode: WorldEngineError["code"];
  message: string;
  proposal: WorldProposal;
}

export type KernelTurnResult = KernelAccepted | KernelRejected;

/**
 * 跑一个内核回合：编译意图 → 提交确定性内核。
 * 内核拒绝时返回结构化错误码，且原 WorldState 不被修改（整笔回滚）；
 * 接受时附带非致命警告与精确的提交前后状态 Diff。
 */
export function runKernelTurn(
  state: WorldState,
  draft: IntentDraft,
  ids?: { proposalId: string; eventId: string },
  rules: ValidateNodeConfig = ALL_RULES,
  extraValidate?: ExtraValidate,
  extraApply?: ExtraApply,
  eventMeta?: CompileEventMeta,
): KernelTurnResult {
  const proposal = compileIntent(
    state,
    draft,
    ids ?? {
      proposalId: `proposal.${randomUUID()}`,
      eventId: `event.${randomUUID()}`,
    },
    eventMeta,
  );
  try {
    const result = applyWorldProposal(
      state,
      proposal,
      rules,
      extraValidate,
      extraApply,
    );
    return {
      status: "accepted",
      revision: result.state.revision,
      state: result.state,
      proposal,
      warnings: result.warnings,
      diff: computeStateDiff(state, result.state),
    };
  } catch (error) {
    if (error instanceof WorldEngineError) {
      return {
        status: "rejected",
        revision: state.revision,
        errorCode: error.code,
        message: error.message,
        proposal,
      };
    }
    throw error;
  }
}
