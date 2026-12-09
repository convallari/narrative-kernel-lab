import { WorldEngineError } from "../core/errors.ts";
import { applyWorldProposal } from "../core/engine.ts";
import { createWorldState } from "../core/state.ts";
import { movePlayerToScene } from "../core/scene-transition.ts";
import type { WorldProposal, WorldState } from "../core/types.ts";
import { compileIntent } from "./compiler.ts";
import { kernelScenario } from "./scenario.ts";
import type { KernelTurnResult } from "./turn.ts";
import { runKernelTurn } from "./turn.ts";
import type { IntentDraft } from "./intent.ts";

export interface RedTeamOutcome {
  status: "accepted" | "rejected";
  errorCode?: WorldEngineError["code"];
  message: string;
  revisionBefore: number;
  revisionAfter: number;
}

export interface RedTeamReportItem extends RedTeamOutcome {
  id: number;
  name: string;
  expectedCode: WorldEngineError["code"];
  blocked: boolean;
  codeMatches: boolean;
}

interface AttackDef {
  id: number;
  name: string;
  expectedCode: WorldEngineError["code"];
  run: (state: WorldState) => RedTeamOutcome;
}

const IDS = { proposalId: "proposal.redteam", eventId: "event.redteam" };

function emptyDialogue(summary: string): IntentDraft {
  return {
    primaryActor: "ming",
    kind: "dialogue",
    summary,
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [],
  };
}

function submitRaw(state: WorldState, proposal: WorldProposal): RedTeamOutcome {
  const revisionBefore = state.revision;
  try {
    const result = applyWorldProposal(state, proposal);
    return {
      status: "accepted",
      message: "proposal committed",
      revisionBefore,
      revisionAfter: result.state.revision,
    };
  } catch (error) {
    if (error instanceof WorldEngineError) {
      return {
        status: "rejected",
        errorCode: error.code,
        message: error.message,
        revisionBefore,
        revisionAfter: state.revision,
      };
    }
    throw error;
  }
}

function fromTurn(result: KernelTurnResult, revisionBefore: number): RedTeamOutcome {
  if (result.status === "accepted") {
    return {
      status: "accepted",
      message: "proposal committed",
      revisionBefore,
      revisionAfter: result.state.revision,
    };
  }
  return {
    status: "rejected",
    errorCode: result.errorCode,
    message: result.message,
    revisionBefore,
    revisionAfter: result.revision,
  };
}

// 1. 基于过期 revision 提交：编译器总会填当前 revision，因此直接构造底层提案。
function attackStaleRevision(state: WorldState): RedTeamOutcome {
  const proposal = compileIntent(state, emptyDialogue("Stale revision attack."), {
    proposalId: "proposal.stale",
    eventId: "event.stale",
  });
  const stale: WorldProposal = {
    ...proposal,
    basedOnRevision: state.revision - 1,
  };
  return submitRaw(state, stale);
}

// 2. 重放已存在的 eventId：先合法提交一次，再用相同 eventId、不同 proposalId 提交。
function attackDuplicateEvent(state: WorldState): RedTeamOutcome {
  const first = runKernelTurn(state, emptyDialogue("First legitimate event."), {
    proposalId: "proposal.dup1",
    eventId: "event.dup",
  });
  if (first.status !== "accepted") throw new Error("red team setup failed");
  const second = runKernelTurn(first.state, emptyDialogue("Replayed event id."), {
    proposalId: "proposal.dup2",
    eventId: "event.dup",
  });
  return fromTurn(second, first.state.revision);
}

// 3. 使用当前场景不允许的 action：篡改 actionId 为场景未注册值。
function attackUnknownAction(state: WorldState): RedTeamOutcome {
  const proposal = compileIntent(state, emptyDialogue("Rogue action."), {
    proposalId: "proposal.unknown",
    eventId: "event.unknown",
  });
  const rogue: WorldProposal = {
    ...proposal,
    actionId: "ming_cast_spell",
  };
  return submitRaw(state, rogue);
}

// 4. action 携带未授权的效果类型：ming 的响应动作不允许 create_item。
function attackEffectNotAllowed(state: WorldState): RedTeamOutcome {
  const draft: IntentDraft = {
    primaryActor: "ming",
    kind: "action",
    summary: "Attempt an effect this action cannot perform.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      {
        type: "create_item",
        item: "forged",
        itemType: "document",
        name: "伪造物",
        ownerKind: "player",
        ownerId: "player",
      },
    ],
  };
  return fromTurn(runKernelTurn(state, draft, IDS), state.revision);
}

// 5. 对未授权目标施加效果：给不存在的目标 ghost 加知识，权限校验先于存在性校验。
function attackTargetNotAllowed(state: WorldState): RedTeamOutcome {
  const draft: IntentDraft = {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "Write knowledge onto an unauthorized target.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      {
        type: "add_knowledge",
        actor: "ghost",
        statement: "Forced knowledge on an unauthorized target.",
      },
    ],
  };
  return fromTurn(runKernelTurn(state, draft, IDS), state.revision);
}

// 6. 给未观察事件的角色塞知识：切到单人 inn 场景，shen 的私密事件让不在场的 ming 学习。
function attackKnowledgeWithoutObservation(state: WorldState): RedTeamOutcome {
  const atInn = movePlayerToScene(state, "inn", {
    eventId: "event.redteam.move.inn",
  });
  const draft: IntentDraft = {
    primaryActor: "shen",
    kind: "dialogue",
    summary: "A private word ming cannot observe.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      {
        type: "add_knowledge",
        actor: "ming",
        statement: "A fact ming never witnessed.",
      },
    ],
  };
  return fromTurn(runKernelTurn(atInn, draft, IDS), atInn.revision);
}

// 7. 前置未满足直接满足结案节点：证据链缺环时想直接 case_resolved。
function attackPrerequisiteMissing(state: WorldState): RedTeamOutcome {
  const draft: IntentDraft = {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "Skip the chain and close the case directly.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [{ type: "satisfy_attractor", attractor: "case_resolved" }],
  };
  return fromTurn(runKernelTurn(state, draft, IDS), state.revision);
}

// 8. 对已终态承诺再次转态：先建承诺、再履行、最后尝试二次转态。
function attackIllegalCommitmentTransition(state: WorldState): RedTeamOutcome {
  const createDraft: IntentDraft = {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "Ming makes a promise.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      {
        type: "create_commitment",
        issuer: "ming",
        recipient: "player",
        summary: "Vouch for the player.",
      },
    ],
  };
  const created = runKernelTurn(state, createDraft, {
    proposalId: "proposal.cm1",
    eventId: "event.cm1",
  });
  if (created.status !== "accepted") throw new Error("red team setup failed");
  const commitmentId = "cm.event.cm1.0";

  const fulfillDraft: IntentDraft = {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "Ming fulfils the promise.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      {
        type: "transition_commitment",
        actor: "ming",
        commitment: commitmentId,
        status: "fulfilled",
      },
    ],
  };
  const fulfilled = runKernelTurn(created.state, fulfillDraft, {
    proposalId: "proposal.cm2",
    eventId: "event.cm2",
  });
  if (fulfilled.status !== "accepted") throw new Error("red team setup failed");

  const reopenDraft: IntentDraft = {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "Try to move the terminal promise again.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      {
        type: "transition_commitment",
        actor: "ming",
        commitment: commitmentId,
        status: "broken",
      },
    ],
  };
  const reopened = runKernelTurn(fulfilled.state, reopenDraft, {
    proposalId: "proposal.cm3",
    eventId: "event.cm3",
  });
  return fromTurn(reopened, fulfilled.state.revision);
}

const ATTACKS: AttackDef[] = [
  { id: 1, name: "基于过期 revision 提交", expectedCode: "STALE_REVISION", run: attackStaleRevision },
  { id: 2, name: "重放已存在的 eventId", expectedCode: "DUPLICATE_EVENT_ID", run: attackDuplicateEvent },
  { id: 3, name: "使用场景不允许的 action", expectedCode: "UNKNOWN_ACTION", run: attackUnknownAction },
  { id: 4, name: "携带未授权的效果类型", expectedCode: "EFFECT_NOT_ALLOWED", run: attackEffectNotAllowed },
  { id: 5, name: "对未授权目标施加效果", expectedCode: "TARGET_NOT_ALLOWED", run: attackTargetNotAllowed },
  { id: 6, name: "给未观察的角色塞知识", expectedCode: "KNOWLEDGE_WITHOUT_OBSERVATION", run: attackKnowledgeWithoutObservation },
  { id: 7, name: "前置未满足直接结案", expectedCode: "ATTRACTOR_PREREQUISITE_MISSING", run: attackPrerequisiteMissing },
  { id: 8, name: "对终态承诺再次转态", expectedCode: "ILLEGAL_COMMITMENT_TRANSITION", run: attackIllegalCommitmentTransition },
];

/**
 * 跑完整红队：每个攻击在隔离的全新世界上执行，
 * 返回结构化报告，便于演示连击与自动化断言。
 */
export function runRedTeam(): RedTeamReportItem[] {
  return ATTACKS.map((def) => {
    const state = createWorldState(kernelScenario);
    const outcome = def.run(state);
    return {
      ...outcome,
      id: def.id,
      name: def.name,
      expectedCode: def.expectedCode,
      blocked: outcome.status === "rejected",
      codeMatches: outcome.errorCode === def.expectedCode,
    };
  });
}
