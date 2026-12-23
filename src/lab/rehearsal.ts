import { createHash } from "node:crypto";
import type { ScenarioSpec } from "../core/scenario-spec.ts";
import type { ArchitectureBlueprint } from "../core/self-hosted-arch.ts";
import type { ItemState, WorldState } from "../core/types.ts";
import { executeOpenTurnDraft, type OpenTurnDraft } from "../kernel/open-runner.ts";
import type { AdjudicationCheck } from "../kernel/explain.ts";
import type { KernelRejected } from "../kernel/turn.ts";

// The revision number can be reused after a rewind, and the architecture can
// change without advancing the world. Pin all three inputs to a trial.
export function rehearsalBaseId(state: WorldState, spec: ScenarioSpec, arch: ArchitectureBlueprint) {
  return createHash("sha256").update(JSON.stringify([state, spec, arch])).digest("hex");
}

export function matchesRehearsalBase(state: WorldState, spec: ScenarioSpec, arch: ArchitectureBlueprint,
  revision: unknown, specId: unknown, baseId: unknown) {
  return (revision === undefined || revision === state.revision) &&
    (specId === undefined || specId === spec.id) &&
    (baseId === undefined || baseId === rehearsalBaseId(state, spec, arch));
}

interface Example {
  title: string;
  description: string;
  a: OpenTurnDraft;
  b: OpenTurnDraft;
}

function labels(spec: ScenarioSpec) {
  const actor = (id: string) => spec.actors.find(a => a.id === id)?.name ?? id;
  const location = (id: string) => spec.locations.find(l => l.id === id)?.name ?? id;
  const goal = (id: string) => spec.attractors.find(a => a.id === id)?.name ?? id;
  const owner = (kind: string, id: string) => kind === "actor" ? actor(id) :
    kind === "location" ? location(id) : kind === "player" && id === "player" ? "玩家" : id;
  const heldBy = (item?: ItemState) => item ? owner(item.ownerKind, item.ownerId) : "不存在";
  return { actor, location, goal, owner, heldBy };
}

function examplesFor(state: WorldState, spec: ScenarioSpec): Example[] {
  const { actor, goal, heldBy } = labels(spec);
  const scene = state.activeScene;
  if (!scene) return [];
  // compileIntent uses the first action for a given actor.
  const actions = scene.presentActorIds.flatMap(id => scene.allowedActions.filter(a => a.actorId === id).slice(0, 1));
  const first = actions[0];
  if (!first) return [];
  const draft = (primaryActor: string, summary: string, ...effects: OpenTurnDraft["effects"]): OpenTurnDraft =>
    ({ primaryActor, kind: "action", summary, isPublic: false, audience: ["player"], witnesses: [], effects });
  const examples: Example[] = [];
  const transfer = actions.filter(a => a.allowedEffectKinds.includes("transfer_item"));
  const item = state.items.find(it => it.ownerKind === "player" ||
    (it.ownerKind === "actor" && transfer.some(a => a.actorId === it.ownerId)))
    ?? state.items.find(it => it.ownerKind === "location" && it.ownerId === state.playerLocationId);
  if (item && transfer.length) {
    const holder = item.ownerKind === "actor" ? transfer.find(a => a.actorId === item.ownerId)! : transfer[0]!;
    const other = transfer.find(a => a.actorId !== holder.actorId);
    const wrong = item.ownerKind === "location" ? holder : other;
    const target = item.ownerKind === "player" ? holder.actorId : "player";
    const receiver = target === "player" ? "玩家" : actor(target);
    const effect = { type: "transfer_item", item: item.itemId, fromOwnerKind: item.ownerKind,
      fromOwnerId: item.ownerId, toOwnerKind: target === "player" ? "player" : "actor", toOwnerId: target };
    const give = item.ownerKind === "location" ? actor(holder.actorId) + "从" + heldBy(item) + "取出" : heldBy(item) + "把";
    const a = draft(holder.actorId, give + "「" + item.name + "」交给" + receiver + "。", effect);
    const b = wrong
      ? draft(wrong.actorId, actor(wrong.actorId) + "尝试把「" + item.name + "」交给" + receiver + "。",
          { ...effect, fromOwnerKind: "actor", fromOwnerId: wrong.actorId })
      : draft(holder.actorId, receiver + "尝试反向交还「" + item.name + "」。",
          { ...effect, fromOwnerKind: effect.toOwnerKind, fromOwnerId: effect.toOwnerId,
            toOwnerKind: effect.fromOwnerKind, toOwnerId: effect.fromOwnerId });
    examples.push({ title: "谁能交出" + item.name + "？", description: "「" + item.name + "」目前在" +
      heldBy(item) + (item.ownerKind === "location" ? "。" : "手中。") + "比较两次交付声明与存档中的归属。", a, b });
    const second = state.items.find(it => it.itemId !== item.itemId && it.ownerKind === "actor" &&
      it.ownerId !== holder.actorId && scene.presentActorIds.includes(it.ownerId));
    if (second && holder.allowedEffectKinds.includes("show_item")) {
      const b = draft(holder.actorId, a.summary + actor(holder.actorId) + "还试图出示「" + second.name + "」。",
        effect, { type: "show_item", item: second.itemId, fromOwnerKind: "actor", fromOwnerId: holder.actorId });
      examples.push({ title: "两项操作能否同时生效？", description: "在交付后加一项出示操作。「" +
        second.name + "」属于" + heldBy(second) + "。观察第二项失败时第一项是否生效。", a, b });
    }
  }
  for (const act of actions) {
    if (!act.allowedEffectKinds.includes("satisfy_attractor")) continue;
    const pending = state.attractors.filter(t => t.status === "pending" && act.allowedAttractorIds.includes(t.attractorId));
    const ready = (t: typeof pending[number]) => t.prerequisiteIds.every(id =>
      state.attractors.some(node => node.attractorId === id && node.status === "satisfied"));
    const next = pending.find(ready);
    const blocked = pending.findLast(t => t.strength === "hard" && !ready(t));
    if (!next || !blocked) continue;
    const advance = (id: string) => draft(act.actorId, actor(act.actorId) + "尝试推进「" + goal(id) + "」。",
      { type: "satisfy_attractor", attractor: id });
    examples.push({ title: "可以直接" + goal(blocked.attractorId) + "吗？",
      description: "比较按顺序推进「" + goal(next.attractorId) + "」与跳过前置条件的结果。",
      a: advance(next.attractorId), b: advance(blocked.attractorId) });
    break;
  }
  const promise = actions.find(a => a.allowedEffectKinds.includes("create_commitment"));
  if (promise) {
    const a = draft(promise.actorId, actor(promise.actorId) + "向玩家承诺会再来见面。",
      { type: "create_commitment", issuer: promise.actorId, recipient: "player", summary: "再来见面" });
    examples.push({ title: "承诺需要对方听见吗？", description: "让玩家听到承诺，再把玩家从接收名单中移除。",
      a, b: { ...a, audience: [] } });
  }
  if (examples.length === 0) {
    const a = draft(first.actorId, actor(first.actorId) + "向玩家打了个招呼。");
    const witness = scene.presentActorIds.find(id => id !== first.actorId);
    examples.push({ title: "同一动作，谁会记得？", description: witness ? "对比是否有见证人。" : "对比一次普通动作和一项状态变更。",
      a, b: witness ? { ...a, witnesses: [witness] } : draft(first.actorId, actor(first.actorId) + "感到放松。",
        { type: "set_emotion", actor: first.actorId, emotion: "放松", reason: "和玩家打招呼" }) });
  }
  return examples;
}

export function rehearsalOptions(state: WorldState, spec: ScenarioSpec, arch: ArchitectureBlueprint) {
  const { actor, location, heldBy } = labels(spec);
  return {
    baseId: rehearsalBaseId(state, spec, arch), revision: state.revision, specId: spec.id,
    title: spec.meta.title, arch: arch.name,
    scene: spec.scenes.find(s => s.id === state.activeScene?.sceneId)?.name ?? location(state.playerLocationId),
    actors: state.actors.map(a => ({
      id: a.actorId, name: actor(a.actorId), present: state.activeScene?.presentActorIds.includes(a.actorId) ?? false,
      location: location(a.locationId), portrait: spec.actors.find(s => s.id === a.actorId)?.portrait ?? "",
    })),
    items: state.items.map(it => ({ id: it.itemId, name: it.name, owner: heldBy(it), ownerKind: it.ownerKind, ownerId: it.ownerId })),
    examples: examplesFor(state, spec),
  };
}

function rejection(turn: KernelRejected, state: WorldState, spec: ScenarioSpec) {
  const { owner, heldBy, goal } = labels(spec);
  for (const effect of turn.proposal.effects) {
    if (turn.errorCode === "ITEM_NOT_HELD" && "fromOwnerId" in effect) {
      const item = state.items.find(it => it.itemId === effect.itemId);
      if (item && (effect.fromOwnerKind !== item.ownerKind || effect.fromOwnerId !== item.ownerId)) {
        return "「" + item.name + "」属于" + heldBy(item) + "，" + owner(effect.fromOwnerKind, effect.fromOwnerId) + "没有这件物品。";
      }
    }
    if (turn.errorCode === "ATTRACTOR_PREREQUISITE_MISSING" && effect.kind === "satisfy_attractor") {
      const target = state.attractors.find(t => t.attractorId === effect.attractorId);
      const missing = target?.prerequisiteIds.find(id => state.attractors.find(t => t.attractorId === id)?.status !== "satisfied");
      if (target?.strength === "hard" && missing) return "推进「" + goal(effect.attractorId) + "」前，需要先完成「" + goal(missing) + "」。";
    }
  }
  if (turn.errorCode === "UNADDRESSED_COMMITMENT_RECIPIENT") return "承诺的接收人不在这次事件的接收名单里。";
  if (turn.errorCode === "KNOWLEDGE_WITHOUT_OBSERVATION") return "角色没有观察到这次事件，不能据此获得新知识。";
  return turn.message;
}

function trial(state: WorldState, spec: ScenarioSpec, arch: ArchitectureBlueprint, input: unknown) {
  const { actor, heldBy } = labels(spec);
  const draft = input as OpenTurnDraft;
  const summary = typeof draft?.summary === "string" ? draft.summary : "";
  const who = typeof draft?.primaryActor === "string" ? actor(draft.primaryActor) : "";
  const revisionBefore = state.revision;
  const observations = (next: WorldState) => {
    const touched = new Set(Array.isArray(draft?.effects) ? draft.effects.map(e => e?.item) : []);
    const ids = new Set([...state.items, ...next.items].map(i => i.itemId));
    const items = [...ids].flatMap(id => {
      const before = state.items.find(it => it.itemId === id);
      const after = next.items.find(it => it.itemId === id);
      return touched.has(id) || before?.ownerId !== after?.ownerId || before?.ownerKind !== after?.ownerKind
        ? [{ id, name: (before ?? after)!.name, before: heldBy(before), after: heldBy(after) }] : [];
    });
    const memories = state.actors.flatMap(a => {
      const before = a.memoryEventIds.length;
      const after = next.actors.find(n => n.actorId === a.actorId)?.memoryEventIds.length ?? 0;
      return state.activeScene?.presentActorIds.includes(a.actorId) || before !== after
        ? [{ id: a.actorId, name: actor(a.actorId), before, after }] : [];
    });
    return { items, memories };
  };
  try {
    if (!draft || !summary.trim() || !["action","dialogue"].includes(draft.kind) || !Array.isArray(draft.effects) ||
        draft.effects.some(e => typeof e?.type !== "string" || !e.type.trim() || e.type !== e.type.trim())) {
      throw new Error("请填写 summary 和 kind（action 或 dialogue），并为 effects 数组的每一项填写 type。");
    }
    const result = executeOpenTurnDraft(structuredClone(state), arch, draft);
    const { turn } = result;
    const next = turn.status === "accepted" ? turn.state : state;
    const message = turn.status === "rejected" ? rejection(turn, state, spec) : "";
    // explainTurn reports the built-in checks. Custom guards can deliberately
    // relax them. In a conflict, the actual turn always controls the verdict.
    const checks: AdjudicationCheck[] = result.checks.map(c =>
      c.status === "fail" && (turn.status === "accepted" || c.code !== turn.errorCode)
        ? { ...c, status: "skip", detail: "内置检查与实际裁决不同，以当前架构的裁决为准。" } : c);
    if (turn.status === "rejected" && !checks.some(c => c.status === "fail")) {
      checks.push({ code: turn.errorCode, label: "内核裁决", status: "fail", detail: message });
    }
    return { status: turn.status, actor: who, summary, revisionBefore, revisionAfter: next.revision,
      message, errorCode: turn.status === "rejected" ? turn.errorCode : "", checks, diff: result.diff,
      warnings: turn.status === "accepted" ? turn.warnings : [], ...observations(next) };
  } catch (e) {
    return { status: "invalid" as const, actor: who, summary, revisionBefore, revisionAfter: revisionBefore,
      errorCode: "INVALID_DRAFT", message: (e as Error).message, checks: [], diff: [], warnings: [], ...observations(state) };
  }
}

export function rehearse(state: WorldState, spec: ScenarioSpec, arch: ArchitectureBlueprint, a: unknown, b: unknown) {
  return { ...rehearsalOptions(state, spec, arch), a: trial(state, spec, arch, a), b: trial(state, spec, arch, b) };
}
