import { createWorldState } from "../core/state.ts";
import { buildWorldFromSpec } from "../core/scenario-spec.ts";
import { defaultArchitectureBlueprint } from "../core/self-hosted-arch.ts";
import { evaluateAndApplyStorylets } from "../core/storylets.ts";
import { floatingLanternSpec as spec } from "./floating-lantern-spec.ts";
import { checkMemory } from "./memory-check.ts";
import { executeOpenTurnDraft } from "./open-runner.ts";

// A controlled counterexample: same world, event and next question. Only
// the retrieval rule varies. Never read user turns, saved scripts or API keys.
export function buildHearingDemo() {
  const initial = createWorldState(buildWorldFromSpec(spec));
  const dispersed = evaluateAndApplyStorylets({ ...initial, tick: 2 }, spec.storylets ?? [], 2).state;
  const filtered = defaultArchitectureBlueprint();
  const shared = {
    ...filtered,
    memoryModules: filtered.memoryModules.map(m => m.id !== "episodic_events" ? m : {
      ...m,
      retrieveCode: `(ctx) => ctx.state.eventLog.slice(-6).map(e => ({
        revision: e.revision, actor: e.primaryActorId, kind: e.kind, public: e.public,
        summary: e.summary, ...(e.conversation ? { playerInput: e.conversation.input } : {})
      }))`,
    }),
  };
  const input = "银匣的钥匙藏在第三盏灯里。";
  const question = "你知道钥匙在哪儿吗？";
  function scenario(mode: "private" | "scene" | "alone") {
    const { turn } = executeOpenTurnDraft(mode === "alone" ? dispersed : initial, filtered, {
      primaryActor: "ming", kind: "dialogue", summary: "我记下了。", isPublic: false,
      audience: ["player"], witnesses: [], effects: [],
    }, "actor_turn", { conversation: { input, scope: mode === "private" ? "private" : "scene" } });
    if (turn.status !== "accepted") throw new Error(turn.message);
    const inspect = (config: typeof filtered) =>
      checkMemory(turn.state, spec, config, turn.proposal.event.eventId, question).rows;
    const baseline = inspect(shared);
    return inspect(filtered).map(row => {
      const other = baseline.find(r => r.id === row.id)!;
      if (other.included === null || row.included === null) throw new Error("示例无法读取亲历事件");
      return { id: row.id, name: row.name, source: row.source, allowed: row.allowed,
        shared: other.entry, filtered: row.entry, reason: row.reason };
    });
  }
  return { input, question, cases: { private: scenario("private"), scene: scenario("scene"), alone: scenario("alone") } };
}
