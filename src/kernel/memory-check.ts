import { actorCanObserve } from "../core/projection.ts";
import { buildWorldFromSpec, type ScenarioSpec } from "../core/scenario-spec.ts";
import type { ArchitectureBlueprint } from "../core/self-hosted-arch.ts";
import { createWorldState } from "../core/state.ts";
import type { NarrativeEvent, WorldState } from "../core/types.ts";
import { floatingLanternSpec } from "./floating-lantern-spec.ts";
import { dryRunArchitecturePreview } from "./open-runner.ts";
import { runKernelTurn } from "./turn.ts";

export const checkSamples = {
  private: "只告诉玩家",
  witness: "小萤也听见",
  public: "当众说出",
  later: "六轮之后",
};

export function sampleWorld(mode: string) {
  if (!Object.hasOwn(checkSamples, mode)) throw new Error("未知示例");
  const turn = runKernelTurn(createWorldState(buildWorldFromSpec(floatingLanternSpec)), {
    primaryActor: "alu",
    kind: "dialogue",
    summary: "昨夜三更，我看见有人在桥下调换了银匣。",
    isPublic: mode === "public",
    audience: ["player"],
    witnesses: mode === "witness" || mode === "later" ? ["ying"] : [],
    effects: [],
  }, { eventId: "event.check", proposalId: "proposal.check" });
  if (turn.status !== "accepted") throw new Error(turn.message);
  let state = turn.state;
  if (mode === "later") {
    const lines = ["天快亮了。", "河上的雾散了。", "渡船靠岸了。", "灯铺已经开门。", "客栈有了空房。", "桥边聚了很多人。"];
    for (const [i, summary] of lines.entries()) {
      const next = runKernelTurn(state, {
        primaryActor: "ying", kind: "dialogue", summary, isPublic: true,
        audience: ["player"], witnesses: [], effects: [],
      }, { eventId: `event.later.${i}`, proposalId: `proposal.later.${i}` });
      if (next.status !== "accepted") throw new Error(next.message);
      state = next.state;
    }
  }
  return state;
}

// Inspect the assembled field, independently of what the retrieval code claims it included.
export function checkMemory(
  state: WorldState, spec: ScenarioSpec, arch: ArchitectureBlueprint,
  eventId: string | null, playerInput: string, trace = false,
) {
  // A public story update or an NPC's silent reflection may follow the actual reply.
  const event = eventId ? state.eventLog.find(e => e.eventId === eventId)
    : state.eventLog.findLast(e => e.conversation) ?? state.eventLog.at(-1);
  if (eventId && !event) throw new Error("该事件已不在当前进度中，请重新选择。");
  const rows = event ? prepareInspection(state, spec, arch, playerInput,trace)(event) : [];
  return {
    title: spec.meta.title, revision: state.revision, arch: arch.name, playerInput,
    event, rows, sceneName: spec.scenes.find(s => s.id === event?.locationId)?.name,
    events: state.eventLog.map(({ eventId, revision, summary, conversation }) =>
      ({ eventId, revision, summary: conversation?.input ? "你说 · " + conversation.input : summary })),
  };
}

// Assemble the next input once per actor, regardless of the length of the session.
function prepareInspection(state: WorldState, spec: ScenarioSpec, arch: ArchitectureBlueprint, playerInput: string,trace = false) {
  const actorNames = Object.fromEntries(spec.actors.map(a => [a.id, a.name]));
  const readers = spec.actors.map(actor => {
    const id = actor.id;
    const recordedIds = new Set(state.actors.find(a => a.actorId === id)?.memoryEventIds);
    const preview = dryRunArchitecturePreview(state, arch, { actorId: id, playerInput, actorNames });
    const mod = preview.modules.find(m => m.moduleId === "episodic_events");
    const audits = new Map(mod?.auditItems.map(item => [item.id, item]));
    const memory = preview.assembledWorld.memory as Record<string, unknown> | undefined;
    const entries = memory?.episodic_events;
    const issue = preview.contextError || mod?.error ||
      (!mod ? "未找到亲历事件模块" : !mod.enabled ? "亲历事件模块已停用"
        : !mod.connected ? "亲历事件模块未接入" : !Array.isArray(entries) ||
          entries.some(e => !e || typeof e.revision !== "number" || typeof e.summary !== "string")
          ? "自定义输出格式，需手动检查" : null);
    const byRevision = Map.groupBy(Array.isArray(entries) ? entries : [], item => item?.revision);
    return (event: NarrativeEvent) => {
      const recorded = recordedIds.has(event.eventId);
      const c = event.conversation;
      // Expectations come from the scene at the time of speech, never the resulting memory writes.
      const allowed = c ? c.presentActorIds.includes(id) && (c.scope === "scene" || id === event.primaryActorId)
        : actorCanObserve(event, id) || recorded;
      const source = c && !c.presentActorIds.includes(id) ? "当时不在场"
        : c && id === event.primaryActorId ? "与你对话" : c ? allowed ? "同场听见" : "在场未听见"
        : id === event.primaryActorId ? "发起人" : event.public ? "公开事件"
        : event.audienceIds.includes(id) ? "接收者" : event.witnessIds.includes(id) ? "见证人"
        : recorded ? "已有记忆" : "未获知";
      const bucket = byRevision.get(event.revision) ?? [];
      const match = bucket.find(e => e.summary === event.summary || (c?.input && e.playerInput === c.input));
      const uncertain = issue || (!match && bucket.length ? "记录已改写，请手动核对" : null);
      return {
        id, name: actor.name, source, allowed, recorded,
        ...(trace && !issue && Array.isArray(entries) ? { entries, audit: mod?.auditItems } : {}),
        entryCount: !issue && Array.isArray(entries) ? entries.length : null,
        included: uncertain ? null : Boolean(match),
        reason: uncertain || audits.get(event.eventId)?.reason || "该模块未提供这条事件的筛选记录",
        entry: match || null,
      };
    };
  });
  return (event: NarrativeEvent) => readers.map(read => read(event));
}

export function scanDialogue(state: WorldState, spec: ScenarioSpec, arch: ArchitectureBlueprint, query: string) {
  const inspect = prepareInspection(state, spec, arch, query);
  const checks = state.eventLog.flatMap(event => {
    if (!event.conversation) return [];
    const rows = inspect(event);
    const leaks = rows.filter(r => !r.allowed && r.included).map(r => r.name);
    const missed = rows.filter(r => r.allowed && r.included === false).map(r => r.name);
    const unknown = rows.filter(r => r.included === null).map(r => r.name);
    const writes = rows.filter(r => !r.allowed && r.recorded).map(r => r.name);
    return [{ id: event.eventId, revision: event.revision, input: event.conversation.input,
      scope: event.conversation.scope, leaks, writes, unknown, missed,
      expected: rows.filter(r => r.allowed).map(r => r.name),
      included: rows.filter(r => r.included).map(r => r.name) }];
  });
  return { revision: state.revision, query, arch: arch.name, checks };
}
