import { chatCompletion } from "../lab/gateway.ts";
import type { ModelSettings } from "../lab/types.ts";
import type {
  ActorId,
  ItemOwnerKind,
  JsonValue,
  WorldState,
} from "../core/types.ts";
import { buildIntentMessages } from "./intent-prompt.ts";
import { normalizeModelOutput } from "./intent-parse.ts";
import {
  aiNodeConfig,
  requireKernelNode,
  type KernelConfig,
} from "../core/kernel-config.ts";
import type {
  IntentDraft,
  IntentEffect,
  IntentKind,
} from "./intent.ts";

const KINDS: IntentKind[] = ["dialogue", "action"];
const KIND_SYNONYMS: Record<string, IntentKind> = {
  dialogue: "dialogue",
  dialog: "dialogue",
  speech: "dialogue",
  conversation: "dialogue",
  request: "dialogue",
  talk: "dialogue",
  action: "action",
  act: "action",
};
const TERMINAL_STATUSES = ["fulfilled", "released", "broken"];
const ITEM_OWNER_KINDS = ["player", "actor", "location"];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} 必须是非空字符串`);
  }
  return value;
}

function requireStringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${label} 必须是数组`);
  return value.map((item) => requireString(item, label));
}

function requireOwner(
  value: Record<string, unknown>,
  kindKey: string,
  idKey: string,
  label: string,
): { ownerKind: ItemOwnerKind; ownerId: string } {
  const ownerKind = requireString(value[kindKey], `${label}.${kindKey}`);
  if (!ITEM_OWNER_KINDS.includes(ownerKind)) {
    throw new Error(`${label}.${kindKey} 取值非法`);
  }
  return {
    ownerKind: ownerKind as ItemOwnerKind,
    ownerId: requireString(value[idKey], `${label}.${idKey}`),
  };
}

function validateEffect(value: unknown): IntentEffect {
  if (!isObject(value)) throw new Error("每个 effect 必须是对象");
  switch (value.type) {
    case "set_fact": {
      const key = requireString(value.key, "set_fact.key");
      if (!("value" in value)) throw new Error("set_fact 需要 value 字段");
      const effect: IntentEffect = {
        type: "set_fact",
        key,
        value: value.value as JsonValue,
      };
      if (value.audience !== undefined) {
        (effect as { audience?: ActorId[] }).audience =
          requireStringList(value.audience, "set_fact.audience") as ActorId[];
      }
      return effect;
    }
    case "add_knowledge":
      return {
        type: "add_knowledge",
        actor: requireString(value.actor, "add_knowledge.actor") as ActorId,
        statement: requireString(value.statement, "add_knowledge.statement"),
      };
    case "create_commitment":
      return {
        type: "create_commitment",
        issuer: requireString(value.issuer, "create_commitment.issuer") as ActorId,
        recipient: requireString(value.recipient, "create_commitment.recipient"),
        summary: requireString(value.summary, "create_commitment.summary"),
      };
    case "transition_commitment": {
      const status = requireString(
        value.status,
        "transition_commitment.status",
      );
      if (!TERMINAL_STATUSES.includes(status)) {
        throw new Error("transition_commitment.status 取值非法");
      }
      return {
        type: "transition_commitment",
        actor: requireString(value.actor, "transition_commitment.actor") as ActorId,
        commitment: requireString(value.commitment, "transition_commitment.commitment"),
        status: status as "fulfilled" | "released" | "broken",
      };
    }
    case "move_actor":
      return {
        type: "move_actor",
        actor: requireString(value.actor, "move_actor.actor") as ActorId,
        location: requireString(value.location, "move_actor.location"),
      };
    case "satisfy_attractor":
      return {
        type: "satisfy_attractor",
        attractor: requireString(value.attractor, "satisfy_attractor.attractor"),
      };
    case "create_item": {
      const owner = requireOwner(value, "ownerKind", "ownerId", "create_item");
      return {
        type: "create_item",
        item: requireString(value.item, "create_item.item"),
        itemType: requireString(value.itemType, "create_item.itemType"),
        name: requireString(value.name, "create_item.name"),
        ownerKind: owner.ownerKind,
        ownerId: owner.ownerId,
      };
    }
    case "transfer_item": {
      const from = requireOwner(value, "fromOwnerKind", "fromOwnerId", "transfer_item.from");
      const to = requireOwner(value, "toOwnerKind", "toOwnerId", "transfer_item.to");
      return {
        type: "transfer_item",
        item: requireString(value.item, "transfer_item.item"),
        fromOwnerKind: from.ownerKind,
        fromOwnerId: from.ownerId,
        toOwnerKind: to.ownerKind,
        toOwnerId: to.ownerId,
      };
    }
    case "show_item": {
      const from = requireOwner(value, "fromOwnerKind", "fromOwnerId", "show_item");
      return {
        type: "show_item",
        item: requireString(value.item, "show_item.item"),
        fromOwnerKind: from.ownerKind,
        fromOwnerId: from.ownerId,
      };
    }
    case "consume_item": {
      const from = requireOwner(value, "fromOwnerKind", "fromOwnerId", "consume_item");
      return {
        type: "consume_item",
        item: requireString(value.item, "consume_item.item"),
        fromOwnerKind: from.ownerKind,
        fromOwnerId: from.ownerId,
      };
    }
    case "update_goal": {
      const op = requireString(value.op, "update_goal.op");
      if (!["add", "achieve", "abandon"].includes(op)) {
        throw new Error("update_goal.op 取值非法");
      }
      const goalOp = op as "add" | "achieve" | "abandon";
      const text = goalOp === "add"
        ? requireString(value.text, "update_goal.text")
        : undefined;
      return {
        type: "update_goal",
        actor: requireString(value.actor, "update_goal.actor") as ActorId,
        op: goalOp,
        goalId: requireString(value.goalId, "update_goal.goalId"),
        text,
        reason: requireString(value.reason, "update_goal.reason"),
      };
    }
    case "set_motivation":
      return {
        type: "set_motivation",
        actor: requireString(value.actor, "set_motivation.actor") as ActorId,
        motivation: requireString(value.motivation, "set_motivation.motivation"),
        reason: requireString(value.reason, "set_motivation.reason"),
      };
    case "set_emotion":
      return {
        type: "set_emotion",
        actor: requireString(value.actor, "set_emotion.actor") as ActorId,
        emotion: requireString(value.emotion, "set_emotion.emotion"),
        reason: requireString(value.reason, "set_emotion.reason"),
      };
    case "update_attitude":
      return {
        type: "update_attitude",
        actor: requireString(value.actor, "update_attitude.actor") as ActorId,
        targetActor: requireString(value.targetActor, "update_attitude.targetActor") as ActorId,
        label: requireString(value.label, "update_attitude.label"),
        reason: requireString(value.reason, "update_attitude.reason"),
      };
    case "custom_state": {
      const op = requireString(value.op, "custom_state.op");
      if (!["set", "merge", "append", "remove"].includes(op)) {
        throw new Error("custom_state.op 取值非法");
      }
      const csOp = op as "set" | "merge" | "append" | "remove";
      const base = {
        type: "custom_state" as const,
        actor: requireString(value.actor, "custom_state.actor") as ActorId,
        domain: requireString(value.domain, "custom_state.domain"),
        key: requireString(value.key, "custom_state.key"),
        op: csOp,
        reason: requireString(value.reason, "custom_state.reason"),
      };
      // remove 不带 value 字段；其余 op 才附加。
      return csOp === "remove"
        ? base
        : { ...base, value: value.value as JsonValue };
    }
    default:
      throw new Error(`未知 effect 类型：${String(value.type)}`);
  }
}

export function parseIntentDraft(
  raw: string,
  allowedActorIds?: readonly ActorId[],
): IntentDraft {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("模型没有返回合法 JSON");
  }
  if (!isObject(parsed)) throw new Error("意图草案必须是 JSON 对象");

  const primaryActor = requireString(parsed.primaryActor, "primaryActor");
  if (
    allowedActorIds !== undefined &&
    !allowedActorIds.includes(primaryActor)
  ) {
    throw new Error("primaryActor 必须是当前场景在场角色");
  }
  const rawKind = requireString(parsed.kind, "kind");
  const kind = KIND_SYNONYMS[rawKind] ?? "dialogue";
  if (typeof parsed.isPublic !== "boolean") {
    throw new Error("isPublic 必须是布尔值");
  }
  if (!Array.isArray(parsed.effects)) throw new Error("effects 必须是数组");

  return {
    primaryActor: primaryActor as ActorId,
    kind,
    summary: requireString(parsed.summary, "summary"),
    isPublic: parsed.isPublic,
    audience: requireStringList(parsed.audience, "audience") as ActorId[],
    witnesses: requireStringList(parsed.witnesses, "witnesses") as ActorId[],
    effects: parsed.effects.map(validateEffect),
  };
}

export async function proposeIntent(
  settings: ModelSettings,
  state: WorldState,
  playerInput: string,
  config: KernelConfig,
  signal?: AbortSignal,
): Promise<IntentDraft> {
  const messages = buildIntentMessages(state, playerInput, config);
  const aiCfg = aiNodeConfig(config);
  const parseCfg = requireKernelNode(config, "parse").config;
  const allowed = state.activeScene?.presentActorIds ?? [];
  const abort = signal ?? AbortSignal.timeout(90000);

  // 最多 1 + maxRetries 次调用；解析失败时带错误反馈重试
  let lastError: Error | null = null;
  let lastText = "";
  for (let attempt = 0; attempt <= parseCfg.maxRetries; attempt++) {
    const { text } = await chatCompletion(
      settings,
      {
        temperature: aiCfg.temperature,
        maxOutputTokens: aiCfg.maxOutputTokens,
        thinking: aiCfg.thinking,
      },
      messages,
      abort,
      aiCfg.jsonOnly,
    );
    lastText = text;
    try {
      const parsed = normalizeModelOutput(text, parseCfg);
      return parseIntentDraft(JSON.stringify(parsed), allowed);
    } catch (error) {
      lastError = error as Error;
      if (attempt < parseCfg.maxRetries) {
        messages.push({
          role: "user",
          content: `上一次输出无法被解析为合法意图草案：${lastError.message}。请只输出一个合法 JSON 对象，不要解释、不要 Markdown 代码块。`,
        });
      }
    }
  }
  throw new Error(
    `${lastError?.message ?? "解析失败"}\n原始模型输出：${lastText.slice(0, 1500)}`,
  );
}
