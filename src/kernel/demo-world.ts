import { createWorldState } from "../core/state.ts";
import { movePlayerToScene } from "../core/scene-transition.ts";
import type { WorldState } from "../core/types.ts";
import { runKernelTurn } from "./turn.ts";
import { kernelScenario } from "./scenario.ts";
import type { IntentDraft } from "./intent.ts";

/**
 * 确定性演示世界：《浮灯驿 · 心灯契》。
 * 用真实内核逐回合提交预设的合法意图，玩家在场景间移动（确定性、不经过 LLM），
 * 覆盖立心灯契、灯银封入与失踪、私下走访、物证出示、点灯核对、对质与结案。
 * 所有节点都通过内核校验真实提交（可复现 trace），意图来源是剧本而非 LLM。
 */
export function buildDemoWorld(): WorldState {
  let state = createWorldState(kernelScenario);

  let turnNo = 0;
  const step = (draft: IntentDraft): void => {
    turnNo += 1;
    const result = runKernelTurn(state, draft, {
      proposalId: `proposal.demo.${turnNo}`,
      eventId: `event.demo.${turnNo}`,
    });
    if (result.status !== "accepted") {
      throw new Error(
        `demo turn ${turnNo} failed: ${result.errorCode}`,
      );
    }
    state = result.state;
  };

  const move = (sceneId: string): void => {
    state = movePlayerToScene(state, sceneId);
  };

  const privateTurn = (
    primaryActor: string,
    summary: string,
    effects: IntentDraft["effects"],
  ): IntentDraft => ({
    primaryActor,
    kind: "dialogue",
    summary,
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects,
  });

  // —— 阶段 0：灯台立心灯契（council 全员在场）——
  // 1. 明婆婆立案，承诺公证。
  step(privateTurn("ming", "明婆婆立案，承诺为灯银托管公证。", [
    { type: "satisfy_attractor", attractor: "case_opened" },
    {
      type: "create_commitment",
      issuer: "ming",
      recipient: "player",
      summary: "公证灯银托管，只对事实作证。",
    },
  ]));

  // 2. 金万贯立出资承诺，把真银与假银封入灯台。
  step(privateTurn("jin", "金万贯立出资契，银两当众封入银匣。", [
    {
      type: "create_commitment",
      issuer: "jin",
      recipient: "player",
      summary: "出资修桥，银两封入银匣。",
    },
    {
      type: "transfer_item",
      item: "real_silver",
      fromOwnerKind: "actor",
      fromOwnerId: "jin",
      toOwnerKind: "location",
      toOwnerId: "lantern_altar",
    },
    {
      type: "transfer_item",
      item: "plated_silver",
      fromOwnerKind: "actor",
      fromOwnerId: "jin",
      toOwnerKind: "location",
      toOwnerId: "lantern_altar",
    },
  ]));

  // 3. 沈砚立保管承诺。
  step(privateTurn("shen", "沈砚立保管契，承诺动工前分毫不动。", [
    {
      type: "create_commitment",
      issuer: "shen",
      recipient: "player",
      summary: "妥善保管灯银，动工前分毫不动。",
    },
  ]));

  // —— 阶段 1：案发。沈砚发现假银，把银两转移保管，银匣空、封条仍在。——
  step(privateTurn("shen", "动工前夜银匣空了，封条却完好。", [
    {
      type: "transfer_item",
      item: "real_silver",
      fromOwnerKind: "location",
      fromOwnerId: "lantern_altar",
      toOwnerKind: "actor",
      toOwnerId: "shen",
    },
    {
      type: "transfer_item",
      item: "plated_silver",
      fromOwnerKind: "location",
      fromOwnerId: "lantern_altar",
      toOwnerKind: "actor",
      toOwnerId: "shen",
    },
    { type: "set_fact", key: "chestEmpty", value: true },
    { type: "satisfy_attractor", attractor: "chest_inspected" },
  ]));

  // —— 阶段 2：私下走访（视角隔离，每处仅一名角色）——
  // 5. 客栈：沈砚解释，出示钥匙与借据。
  move("inn");
  step(privateTurn("shen", "沈砚私下说明苦衷，出示钥匙与借据。", [
    {
      type: "add_knowledge",
      actor: "shen",
      statement: "我发现假银，怕牵连修桥，先把银子收存想自己补齐。",
    },
    { type: "show_item", item: "altar_key", fromOwnerKind: "actor", fromOwnerId: "shen" },
    { type: "show_item", item: "iou", fromOwnerKind: "actor", fromOwnerId: "shen" },
  ]));

  // 6. 码头：阿橹被争取后说出目击，出示祈福灯。
  move("dock");
  step(privateTurn("alu", "阿橹说出那夜撞见的事。", [
    {
      type: "add_knowledge",
      actor: "alu",
      statement: "那夜我去送祈福灯，撞见金家的人调换银锭，被威胁不许说。",
    },
    { type: "satisfy_attractor", attractor: "witness_alu" },
    { type: "show_item", item: "blessing_lantern", fromOwnerKind: "actor", fromOwnerId: "alu" },
  ]));

  // 7. 灯铺：小萤出示碎银与封条残片。
  move("lantern_shop");
  step(privateTurn("ying", "小萤交出捡到的碎片。", [
    {
      type: "add_knowledge",
      actor: "ying",
      statement: "这是我在灯台后捡到的，调换时落下的。",
    },
    { type: "show_item", item: "silver_fragment", fromOwnerKind: "actor", fromOwnerId: "ying" },
    { type: "show_item", item: "seal_fragment", fromOwnerKind: "actor", fromOwnerId: "ying" },
    { type: "satisfy_attractor", attractor: "evidence_fragment" },
  ]));

  // 8. 灯台：明婆婆点灯核对，验明假银成色。
  move("lantern_altar");
  step(privateTurn("ming", "明婆婆点灯核对，验明银两成色。", [
    {
      type: "add_knowledge",
      actor: "ming",
      statement: "心灯只记承诺、不验成色；金万贯承诺显示已履行，银两却不足色。",
    },
    { type: "set_fact", key: "silverAssayed", value: true },
    { type: "satisfy_attractor", attractor: "silver_assayed" },
  ]));

  // —— 阶段 3：灯台对质（council 全员）——
  move("council");

  // 9. 沈砚当众出示假银。
  step(privateTurn("shen", "沈砚当众出示镀银假银。", [
    { type: "show_item", item: "plated_silver", fromOwnerKind: "actor", fromOwnerId: "shen" },
  ]));

  // 10. 小萤出示封条残片佐证。
  step(privateTurn("ying", "小萤出示封条残片。", [
    { type: "show_item", item: "seal_fragment", fromOwnerKind: "actor", fromOwnerId: "ying" },
  ]));

  // 11. 金万贯出资承诺违约，对质成立。
  step(privateTurn("jin", "证据确凿，金万贯的出资承诺违约。", [
    {
      type: "transition_commitment",
      actor: "jin",
      commitment: "cm.event.demo.2.0",
      status: "broken",
    },
    { type: "satisfy_attractor", attractor: "confrontation" },
  ]));

  // 12. 结案。
  step(privateTurn("ming", "明婆婆宣布结案，真相大白。", [
    { type: "set_fact", key: "truthRevealed", value: true },
    { type: "satisfy_attractor", attractor: "case_resolved" },
  ]));

  return state;
}
