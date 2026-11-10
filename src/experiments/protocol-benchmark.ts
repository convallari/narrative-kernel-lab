import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CommitmentMemoryError,
  applyCommitmentTransaction,
  createCommitmentMemoryState,
  type CommitmentMemoryState,
  type CommitmentTransaction,
} from "../memory/commitment-memory.ts";

export const GUARANTEE_NAMES = [
  "承诺跨无关事件保持可查询",
  "私有事件不会泄漏给局外角色",
  "终态承诺不能再次迁移",
  "过期写入会被拒绝",
  "重复事务不会产生重复效果",
  "批量写入失败时不会留下部分状态",
] as const;

export type GuaranteeName = (typeof GUARANTEE_NAMES)[number];

export interface VariantBenchmarkResult {
  readonly variant: string;
  readonly description: string;
  readonly guarantees: Readonly<Record<GuaranteeName, boolean>>;
  readonly passed: number;
  readonly total: number;
}

export interface ProtocolBenchmarkReport {
  readonly benchmark: "memory-protocol-structural-guarantees";
  readonly scope: string;
  readonly variants: readonly VariantBenchmarkResult[];
}

interface EventRecord {
  readonly eventId: string;
  readonly primaryActorId: string;
  readonly audienceIds: readonly string[];
  readonly summary: string;
}

interface LoopCommitment {
  readonly commitmentId: string;
  readonly issuerId: string;
  status: "active" | "fulfilled" | "broken";
}

function score(
  variant: string,
  description: string,
  guarantees: Readonly<Record<GuaranteeName, boolean>>,
): VariantBenchmarkResult {
  return {
    variant,
    description,
    guarantees,
    passed: Object.values(guarantees).filter(Boolean).length,
    total: GUARANTEE_NAMES.length,
  };
}

function evaluateGlobalTranscript(): VariantBenchmarkResult {
  const transcript: EventRecord[] = [];
  const promise: EventRecord = {
    eventId: "event.promise",
    primaryActorId: "liu-bei",
    audienceIds: ["player"],
    summary: "刘备承诺在天黑前安排护送",
  };
  transcript.push(promise);
  transcript.push(
    { eventId: "event.weather", primaryActorId: "environment", audienceIds: ["player"], summary: "开始下雨" },
    { eventId: "event.travel", primaryActorId: "player", audienceIds: ["liu-bei"], summary: "玩家前往驿站" },
  );
  const outsiderSeesPrivateEvent = transcript.some(
    (event) => event.eventId === promise.eventId,
  );

  return score("全局对话历史", "所有角色共享文本历史，没有结构化状态", {
    "承诺跨无关事件保持可查询": false,
    "私有事件不会泄漏给局外角色": !outsiderSeesPrivateEvent,
    "终态承诺不能再次迁移": false,
    "过期写入会被拒绝": false,
    "重复事务不会产生重复效果": false,
    "批量写入失败时不会留下部分状态": false,
  });
}

function evaluateActorEvents(): VariantBenchmarkResult {
  const visibleEvents = new Map<string, EventRecord[]>([
    ["liu-bei", []],
    ["xu-shu", []],
    ["player", []],
  ]);
  const promise: EventRecord = {
    eventId: "event.promise",
    primaryActorId: "liu-bei",
    audienceIds: ["player"],
    summary: "刘备承诺在天黑前安排护送",
  };
  for (const actorId of new Set([promise.primaryActorId, ...promise.audienceIds])) {
    visibleEvents.get(actorId)?.push(promise);
  }
  const outsiderSeesPrivateEvent = visibleEvents
    .get("xu-shu")
    ?.some((event) => event.eventId === promise.eventId) ?? false;

  return score("角色事件日志", "事件按观察者隔离，但没有持续性对象", {
    "承诺跨无关事件保持可查询": false,
    "私有事件不会泄漏给局外角色": !outsiderSeesPrivateEvent,
    "终态承诺不能再次迁移": false,
    "过期写入会被拒绝": false,
    "重复事务不会产生重复效果": false,
    "批量写入失败时不会留下部分状态": false,
  });
}

function evaluateTypedLoops(): VariantBenchmarkResult {
  const eventsByActor = new Map<string, EventRecord[]>([
    ["liu-bei", []],
    ["xu-shu", []],
    ["player", []],
  ]);
  const commitments: LoopCommitment[] = [];

  function record(event: EventRecord): void {
    for (const actorId of new Set([event.primaryActorId, ...event.audienceIds])) {
      eventsByActor.get(actorId)?.push(event);
    }
  }

  function createCommitment(commitment: LoopCommitment): void {
    commitments.push({ ...commitment });
  }

  function transition(commitmentId: string, status: "fulfilled" | "broken"): void {
    const commitment = commitments.find((item) => item.commitmentId === commitmentId);
    if (commitment === undefined || commitment.status !== "active") {
      throw new Error("illegal commitment transition");
    }
    commitment.status = status;
  }

  const promiseEvent: EventRecord = {
    eventId: "event.promise",
    primaryActorId: "liu-bei",
    audienceIds: ["player"],
    summary: "刘备承诺在天黑前安排护送",
  };
  record(promiseEvent);
  createCommitment({
    commitmentId: "commitment.escort",
    issuerId: "liu-bei",
    status: "active",
  });
  record({ eventId: "event.weather", primaryActorId: "environment", audienceIds: ["player"], summary: "开始下雨" });
  record({ eventId: "event.travel", primaryActorId: "player", audienceIds: ["liu-bei"], summary: "玩家前往驿站" });

  const retained = commitments.some(
    (commitment) => commitment.commitmentId === "commitment.escort" && commitment.status === "active",
  );
  const outsiderSeesPrivateEvent = eventsByActor
    .get("xu-shu")
    ?.some((event) => event.eventId === promiseEvent.eventId) ?? false;

  transition("commitment.escort", "fulfilled");
  let terminalTransitionRejected = false;
  try {
    transition("commitment.escort", "broken");
  } catch {
    terminalTransitionRejected = true;
  }

  // 没有事务标识，重放创建操作会产生重复对象。
  createCommitment({
    commitmentId: "commitment.replay",
    issuerId: "liu-bei",
    status: "active",
  });
  createCommitment({
    commitmentId: "commitment.replay",
    issuerId: "liu-bei",
    status: "active",
  });
  const replayIsIdempotent = commitments.filter(
    (commitment) => commitment.commitmentId === "commitment.replay",
  ).length === 1;

  // 顺序应用的批量操作在第二项失败前已经留下第一项。
  const beforeBatch = commitments.length;
  try {
    createCommitment({ commitmentId: "commitment.partial", issuerId: "liu-bei", status: "active" });
    transition("commitment.missing", "fulfilled");
  } catch {
    // 观察失败后的状态，不回滚。
  }
  const batchIsAtomic = commitments.length === beforeBatch;

  return score("角色事件 + 类型化循环", "具备持续性对象和基本迁移规则，没有事务层", {
    "承诺跨无关事件保持可查询": retained,
    "私有事件不会泄漏给局外角色": !outsiderSeesPrivateEvent,
    "终态承诺不能再次迁移": terminalTransitionRejected,
    "过期写入会被拒绝": false,
    "重复事务不会产生重复效果": replayIsIdempotent,
    "批量写入失败时不会留下部分状态": batchIsAtomic,
  });
}

function createPromiseTransaction(): CommitmentTransaction {
  return {
    transactionId: "tx.promise",
    basedOnRevision: 0,
    event: {
      eventId: "event.promise",
      revision: 1,
      primaryActorId: "liu-bei",
      effectActorIds: ["liu-bei"],
      audienceIds: ["player"],
      summary: "刘备承诺在天黑前安排护送",
    },
    effects: [
      {
        kind: "create_commitment",
        actorId: "liu-bei",
        commitmentId: "commitment.escort",
        madeToActorId: "player",
        summary: "在天黑前安排护送",
      },
    ],
  };
}

function errorCode(operation: () => unknown): CommitmentMemoryError["code"] | null {
  try {
    operation();
    return null;
  } catch (error) {
    if (error instanceof CommitmentMemoryError) return error.code;
    throw error;
  }
}

function applyEmptyEvent(
  state: CommitmentMemoryState,
  eventId: string,
  summary: string,
): CommitmentMemoryState {
  return applyCommitmentTransaction(state, {
    transactionId: `tx.${eventId}`,
    basedOnRevision: state.revision,
    event: {
      eventId,
      revision: state.revision + 1,
      primaryActorId: "environment",
      effectActorIds: [],
      audienceIds: ["player"],
      summary,
    },
    effects: [],
  }).state;
}

function evaluateFullProtocol(): VariantBenchmarkResult {
  const promiseTransaction = createPromiseTransaction();
  const initial = createCommitmentMemoryState(["liu-bei", "xu-shu"]);
  const created = applyCommitmentTransaction(initial, promiseTransaction).state;
  const afterWeather = applyEmptyEvent(created, "event.weather", "开始下雨");
  const afterTravel = applyEmptyEvent(afterWeather, "event.travel", "玩家前往驿站");
  const retained = afterTravel.actors
    .find((actor) => actor.actorId === "liu-bei")
    ?.commitments.some(
      (commitment) => commitment.commitmentId === "commitment.escort" && commitment.status === "active",
    ) ?? false;
  const outsiderSeesPrivateEvent = afterTravel.eventLog
    .filter((event) => event.primaryActorId === "xu-shu" || event.audienceIds.includes("xu-shu"))
    .some((event) => event.eventId === "event.promise");

  const fulfilled = applyCommitmentTransaction(created, {
    transactionId: "tx.fulfill",
    basedOnRevision: 1,
    event: {
      eventId: "event.fulfill",
      revision: 2,
      primaryActorId: "liu-bei",
      effectActorIds: ["liu-bei"],
      audienceIds: ["player"],
      summary: "护送已经安排完成",
    },
    effects: [
      {
        kind: "transition_commitment",
        actorId: "liu-bei",
        targetCommitmentId: "commitment.escort",
        status: "fulfilled",
      },
    ],
  }).state;
  const terminalTransitionRejected = errorCode(() =>
    applyCommitmentTransaction(fulfilled, {
      transactionId: "tx.break-after-fulfilled",
      basedOnRevision: 2,
      event: {
        eventId: "event.break-after-fulfilled",
        revision: 3,
        primaryActorId: "liu-bei",
        effectActorIds: ["liu-bei"],
        audienceIds: ["player"],
        summary: "试图再次改变已完成承诺",
      },
      effects: [
        {
          kind: "transition_commitment",
          actorId: "liu-bei",
          targetCommitmentId: "commitment.escort",
          status: "broken",
        },
      ],
    }),
  ) === "ILLEGAL_COMMITMENT_TRANSITION";

  const staleWriteRejected = errorCode(() =>
    applyCommitmentTransaction(created, {
      ...promiseTransaction,
      transactionId: "tx.stale",
      event: { ...promiseTransaction.event, eventId: "event.stale", revision: 2 },
    }),
  ) === "STALE_REVISION";

  const replay = applyCommitmentTransaction(created, promiseTransaction);
  const replayIsIdempotent =
    replay.committed === false &&
    replay.state === created &&
    created.actors[0]?.commitments.length === 1;

  const atomicStart = createCommitmentMemoryState(["liu-bei", "xu-shu"]);
  const atomicRejected = errorCode(() =>
    applyCommitmentTransaction(atomicStart, {
      transactionId: "tx.atomic",
      basedOnRevision: 0,
      event: {
        eventId: "event.atomic",
        revision: 1,
        primaryActorId: "liu-bei",
        effectActorIds: ["liu-bei"],
        audienceIds: ["player"],
        summary: "同时包含合法与越权效果的批次",
      },
      effects: [
        {
          kind: "create_commitment",
          actorId: "liu-bei",
          commitmentId: "commitment.valid",
          madeToActorId: "player",
          summary: "合法承诺",
        },
        {
          kind: "create_commitment",
          actorId: "xu-shu",
          commitmentId: "commitment.invalid",
          madeToActorId: "player",
          summary: "未获事件授权的承诺",
        },
      ],
    }),
  ) === "UNAUTHORIZED_ACTOR_EFFECT";
  const batchIsAtomic =
    atomicRejected &&
    atomicStart.revision === 0 &&
    atomicStart.actors.every((actor) => actor.commitments.length === 0);

  return score("完整事务协议", "角色观察、类型化循环、来源、版本、幂等与原子提交", {
    "承诺跨无关事件保持可查询": retained,
    "私有事件不会泄漏给局外角色": !outsiderSeesPrivateEvent,
    "终态承诺不能再次迁移": terminalTransitionRejected,
    "过期写入会被拒绝": staleWriteRejected,
    "重复事务不会产生重复效果": replayIsIdempotent,
    "批量写入失败时不会留下部分状态": batchIsAtomic,
  });
}

export function runProtocolBenchmark(): ProtocolBenchmarkReport {
  return {
    benchmark: "memory-protocol-structural-guarantees",
    scope: "确定性结构安全性微基准；不衡量 LLM 生成质量、玩家体验或长期剧情质量",
    variants: [
      evaluateGlobalTranscript(),
      evaluateActorEvents(),
      evaluateTypedLoops(),
      evaluateFullProtocol(),
    ],
  };
}

export function reportToMarkdown(report: ProtocolBenchmarkReport): string {
  const header = `| 机制变体 | ${GUARANTEE_NAMES.join(" | ")} | 得分 |`;
  const divider = `| ${["---", ...GUARANTEE_NAMES.map(() => ":---:"), ":---:"].join(" | ")} |`;
  const rows = report.variants.map((variant) =>
    `| ${variant.variant} | ${GUARANTEE_NAMES.map((name) => variant.guarantees[name] ? "✓" : "—").join(" | ")} | ${variant.passed}/${variant.total} |`,
  );
  return [
    "# 记忆协议结构安全性微基准",
    "",
    `> 范围：${report.scope}`,
    "",
    header,
    divider,
    ...rows,
    "",
    "## 初步观察",
    "",
    "- 角色事件隔离单独解决了私有信息泄漏问题。",
    "- 类型化开放循环使承诺在无关事件后仍可查询，并阻止终态再次迁移。",
    "- 版本、幂等和原子提交三项保证只在事务协议层出现。",
    "- 这组结果证明的是协议能力覆盖，不等同于证明剧情更好；后续仍需固定剧情轨迹、LLM 消融和用户研究。",
    "",
  ].join("\n");
}

function main(): void {
  const report = runProtocolBenchmark();
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const outputDir = path.resolve(currentDir, "../../results/protocol-benchmark");
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(
    path.join(outputDir, "latest.json"),
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(outputDir, "latest.md"),
    reportToMarkdown(report),
    "utf8",
  );

  console.log("Memory protocol structural benchmark");
  for (const variant of report.variants) {
    console.log(`${variant.variant.padEnd(22)} ${variant.passed}/${variant.total}`);
  }
  console.log(`\nScope: ${report.scope}`);
  console.log(`Reports: ${outputDir}`);
}

const executedPath = process.argv[1] === undefined ? "" : path.resolve(process.argv[1]);
if (executedPath === fileURLToPath(import.meta.url)) main();
