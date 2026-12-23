import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { atomicJson, dataRoot, projectRoot, readJson, safeId } from "./store.ts";
import { bailian, loadBailianKey } from "./bailian.ts";
import type { ModelSettings } from "./types.ts";
import { createWorldState, syncScenesAfterActorMoves } from "../core/state.ts";
import { movePlayerToScene } from "../core/scene-transition.ts";
import { validateScenarioSpec, buildWorldFromSpec } from "../core/scenario-spec.ts";
import type { ScenarioSpec } from "../core/scenario-spec.ts";
import { defaultKernelConfig, validateConfig, contextConfig, validateKernelConfig } from "../core/kernel-config.ts";
import type { KernelConfig } from "../core/kernel-config.ts";
import {
  defaultMemorySlots,
  defaultStudioBlueprint,
  dramaticPipelineSteps,
  MECHANISM_REFERENCE,
  minimalPipelineSteps,
  reflectivePipelineSteps,
  trimCustomSlotWindows,
  validateCustomSlotEffects,
  validateStudioBlueprint,
  type StudioBlueprint,
} from "../core/modular-studio.ts";
import {
  defaultArchitectureBlueprint,
  factoryMemoryModules,
  resolveArchitectureEdges,
  validateArchitectureBlueprint,
  type ArchitectureBlueprint,
  type SavedArchitectureSnapshot,
} from "../core/self-hosted-arch.ts";
import {
  dryRunArchitecturePreview,
  executeOpenTurnDraft,
  runOpenArchitectureTurn,
  runParallelAbFork,
  runStandaloneWorldPulse,
  type OpenBeatTrace,
  type OpenNodeTrace,
  type OpenTurnDraft,
} from "../kernel/open-runner.ts";
import type { ExtraApply, ExtraValidate } from "../core/engine.ts";
import type { ActorState, PerceptionPolicy, WorldState } from "../core/types.ts";
import { floatingLanternSpec } from "../kernel/floating-lantern-spec.ts";
import { checkMemory, checkSamples, sampleWorld, scanDialogue } from "../kernel/memory-check.ts";
import { buildHearingDemo } from "../kernel/hearing-demo.ts";
import { matchesRehearsalBase, rehearse, rehearsalOptions } from "./rehearsal.ts";
import { makeProbe, testDesign, type Probe } from "../experiments/memory-design.ts";
import { options as regressionOptions, runChecks, saveCheck, regressionCase, regressionFocus } from "./regression.ts";
import { playKernelTurn } from "../kernel/play-turn.ts";
import { runGraphTurn, type GraphRunTrace } from "../kernel/graph-runner.ts";
import {
  assembleActorMemoryContext,
  buildBlueprintExecutionGates,
  inspectActorMemorySlots,
  inspectLiveTurnPacket,
  runModularTurn,
  type BlockTraceItem,
  type ModularBeatTrace,
} from "../kernel/modular-runner.ts";
import { runKernelTurn } from "../kernel/turn.ts";
import { parseIntentDraft } from "../kernel/intent-adapter.ts";
import { runRedTeam } from "../kernel/red-team.ts";
import { computeStateDiff, explainTurn, type AdjudicationCheck, type StateDiffEntry } from "../kernel/explain.ts";
import {
  builtinStagePrompts,
  inspectMemoryMechanism,
  type MemoryInspectionTarget,
} from "../kernel/intent-prompt.ts";
import { buildDemoWorld } from "../kernel/demo-world.ts";
import { runScriptedRejection } from "../kernel/scripted-turn.ts";
import { buildContrast, buildReplayReport } from "../kernel/contrast.ts";
import { buildCinema } from "../kernel/cinema.ts";
import {
  ExtensionRegistry,
  createExtensionModule,
  REFERENCE_SOURCE,
} from "../extensions/extension-store.ts";
import {
  createControlledEnvironment,
  runApplyExtensions,
  runProjectExtensions,
  runValidateExtensions,
} from "../extensions/run-extensions.ts";
import { ALL_EXTENSION_POINTS } from "../extensions/extension-points.ts";
import type { ExtensionModule, ExtensionPoint } from "../extensions/extension-points.ts";

export interface LastTurnSummary {
  readonly timestamp: string;
  readonly mode: "arch" | "modular" | "graph" | "single" | "simulate" | "scripted";
  readonly playerInput: string;
  readonly status: "accepted" | "rejected";
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly errorCode?: string | undefined;
  readonly message?: string | undefined;
  readonly checks: readonly AdjudicationCheck[];
  readonly diff: readonly StateDiffEntry[];
  readonly blockTrace?: readonly BlockTraceItem[] | undefined;
  readonly modularBeats?: readonly ModularBeatTrace[] | undefined;
  readonly openNodeTrace?: readonly OpenNodeTrace[] | undefined;
  readonly openBeats?: readonly OpenBeatTrace[] | undefined;
  readonly turns?: ReadonlyArray<{
    readonly status: "accepted" | "rejected";
    readonly revision: number;
    readonly proposal: unknown;
    readonly errorCode?: string | undefined;
    readonly message?: string | undefined;
  }> | undefined;
  readonly graphTrace?: GraphRunTrace | undefined;
}

async function body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buf.length;
    if (length > 4_000_000) throw new Error("请求超过 4 MB");
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}") as Record<string, unknown>;
}

function checkToken(candidate: string | null | undefined, session: string): boolean {
  if (typeof candidate !== "string" || candidate.length !== session.length) return false;
  return timingSafeEqual(Buffer.from(candidate), Buffer.from(session));
}

export async function createLabServer({ persistSession = false } = {}) {
  const settingsFile = path.join(dataRoot, "settings.json");
  const configFile = path.join(dataRoot, "kernel-config.json");
  const blueprintFile = path.join(dataRoot, "studio-blueprint.json");
  const archFile = path.join(dataRoot, "architecture-v2.json");
  const archSnapshotsFile = path.join(dataRoot, "architecture-snapshots.json");
  const extensionsFile = path.join(dataRoot, "extensions.json");
  const specsDir = path.join(dataRoot, "specs");
  const assetsDir = path.join(projectRoot, "apps/lab-web", "assets");

  const settings: ModelSettings = {
    endpoint: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat",
    apiKey: "",
  };
  try {
    const saved = await readJson<ModelSettings>(settingsFile);
    if (saved.endpoint) settings.endpoint = saved.endpoint;
    if (saved.model) settings.model = saved.model;
  } catch {
    /* first launch */
  }
  const bailianFile = path.join(dataRoot, "bailian-key.dpapi");
  let lockedBailian = true;
  try {
    settings.apiKey = await loadBailianKey(bailianFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") lockedBailian = false;
    else console.warn("无法读取本机百炼密钥，已停止模型调用。");
  }
  if (lockedBailian) Object.assign(settings, bailian);
  else settings.apiKey = process.env.NARRATIVE_MODEL_KEY ?? "";
  if (!lockedBailian && !settings.apiKey) {
    try {
      const source = await readJson<{ path: string }>(path.join(dataRoot, "provider-source.json"));
      const provider = await readJson<{ baseUrl: string; model: string; apiKey: string }>(source.path);
      const endpoint = provider.baseUrl.replace(/\/+$/, "") + "/chat/completions";
      if (endpoint === settings.endpoint && provider.model === settings.model && typeof provider.apiKey === "string") {
        settings.apiKey = provider.apiKey.trim();
      }
    } catch {
      /* leave key unset */
    }
  }

  let currentKernelConfig: KernelConfig = defaultKernelConfig();
  try {
    const savedCfg = await readJson<KernelConfig>(configFile);
    validateKernelConfig(savedCfg);
    currentKernelConfig = savedCfg;
  } catch {
    /* use default config */
  }

  let currentBlueprint: StudioBlueprint = defaultStudioBlueprint();
  try {
    const savedBp = await readJson<StudioBlueprint>(blueprintFile);
    validateStudioBlueprint(savedBp);
    currentBlueprint = savedBp;
  } catch {
    /* use default blueprint */
  }

  let currentArch: ArchitectureBlueprint = defaultArchitectureBlueprint("dramatic");
  try {
    const savedArch = await readJson<ArchitectureBlueprint>(archFile);
    validateArchitectureBlueprint(savedArch);
    const hasWorldStage = savedArch.pipelineNodes.some(
      (n) => n.role === "world_pulse" || n.role === "offscreen_agent" || n.role === "world_director",
    );
    if (!hasWorldStage && savedArch.id !== "arch-minimal") {
      // 平滑补齐世界编排三节点到旧版存档尾部，保留用户所有既有记忆模块与连线编辑
      const freshWorldNodes = defaultArchitectureBlueprint("dramatic").pipelineNodes.filter(
        (n) => n.role === "world_pulse" || n.role === "offscreen_agent" || n.role === "world_director",
      );
      const baseEdges = resolveArchitectureEdges(savedArch);
      const committer = savedArch.pipelineNodes.find((n) => n.role === "committer");
      const extraEdges = [];
      let prevId = committer?.id;
      for (const wn of freshWorldNodes) {
        if (prevId) extraEdges.push({ id: `e:${prevId}->${wn.id}`, from: prevId, to: wn.id });
        prevId = wn.id;
      }
      currentArch = {
        ...savedArch,
        pipelineNodes: [...savedArch.pipelineNodes, ...freshWorldNodes],
        edges: [...baseEdges, ...extraEdges],
      };
    } else {
      currentArch = savedArch;
    }
  } catch {
    /* use default self-hosted architecture */
  }

  let archSnapshots: SavedArchitectureSnapshot[] = [
    {
      snapshotId: "preset-minimal",
      label: "⚡ 极简直连（滑窗6条 · 1次AI）",
      savedAt: new Date().toISOString(),
      blueprint: defaultArchitectureBlueprint("minimal"),
    },
    {
      snapshotId: "preset-reflective",
      label: "🧠 深度反思（回合后自主复盘）",
      savedAt: new Date().toISOString(),
      blueprint: defaultArchitectureBlueprint("reflective"),
    },
  ];
  try {
    const savedSnaps = await readJson<SavedArchitectureSnapshot[]>(archSnapshotsFile);
    if (Array.isArray(savedSnaps) && savedSnaps.length > 0) {
      archSnapshots = savedSnaps;
    }
  } catch {
    /* keep default seed snapshots */
  }

  const extensionRegistry = new ExtensionRegistry();
  try {
    const savedExts = await readJson<ExtensionModule[]>(extensionsFile);
    if (Array.isArray(savedExts)) extensionRegistry.loadAll(savedExts);
  } catch {
    /* empty registry */
  }
  const persistExtensions = async () => {
    await atomicJson(extensionsFile, extensionRegistry.list());
  };

  const session = randomBytes(24).toString("hex");
  let hearingDemo: ReturnType<typeof buildHearingDemo> | undefined;
  let currentSpec: ScenarioSpec = floatingLanternSpec;
  let kernelState: WorldState = createWorldState(buildWorldFromSpec(currentSpec));
  let lastTurn: LastTurnSummary | null = null;

  // 修订快照表：支持任意修订 r0..rN 的历史对比与一键时光回退重测
  const snapshots = new Map<number, WorldState>();
  const resetSnapshots = (initialState: WorldState) => {
    snapshots.clear();
    snapshots.set(initialState.revision, initialState);
  };
  const recordState = (nextState: WorldState) => {
    kernelState = nextState;
    snapshots.set(nextState.revision, nextState);
  };
  resetSnapshots(kernelState);

  // Only interactive launchers opt in. Do not store model settings or request traces.
  const resumeFile = path.join(dataRoot, "session-v1.json");
  if (persistSession) try {
    const saved = await readJson<{ spec: ScenarioSpec; states: WorldState[] }>(resumeFile);
    validateScenarioSpec(saved.spec);
    if (!saved.states.length || saved.states.some(s => !Number.isInteger(s.revision) || !Array.isArray(s.eventLog))) {
      throw new Error("无效的对局快照");
    }
    currentSpec = saved.spec;
    snapshots.clear();
    saved.states.forEach(recordState);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let savedState = kernelState;

  // 跨页面实时同步 SSE 订阅池
  const sseClients = new Set<http.ServerResponse>();
  const broadcast = (type: string, extra: Record<string, unknown> = {}) => {
    if (persistSession && savedState !== kernelState) {
      savedState = kernelState;
      void atomicJson(resumeFile, { spec: currentSpec, states: [...snapshots.values()] })
        .catch(() => console.warn("本次进度未能保存，请检查本地存储空间。"));
    }
    const payload = JSON.stringify({
      type,
      revision: kernelState.revision,
      specId: currentSpec.id,
      specTitle: currentSpec.meta.title,
      configId: currentKernelConfig.id,
      hasKey: !!settings.apiKey,
      timestamp: new Date().toISOString(),
      ...extra,
    });
    for (const client of sseClients) {
      try {
        client.write(`event: sync\ndata: ${payload}\n\n`);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const extraValidate: ExtraValidate = (state, proposal) => {
    validateCustomSlotEffects(currentBlueprint.memorySlots, proposal, "actor_turn");
    const env = createControlledEnvironment(state.revision, state.revision + 1);
    runValidateExtensions(extensionRegistry.listActive("validate"), state, proposal, env);
  };

  const extraApply: ExtraApply = (state, proposal, baseApplied) => {
    const trimmed = {
      ...baseApplied,
      customState: trimCustomSlotWindows(currentBlueprint.memorySlots, baseApplied.customState),
    };
    const active = extensionRegistry.listActive("apply");
    if (active.length === 0) return trimmed;
    const env = createControlledEnvironment(state.revision, state.revision + 29);
    return runApplyExtensions(active, state, proposal, trimmed, env);
  };

  const applySpecWithReset = (spec: ScenarioSpec): void => {
    validateScenarioSpec(spec);
    currentSpec = spec;
    const fresh = createWorldState(buildWorldFromSpec(spec));
    kernelState = fresh;
    lastTurn = null;
    resetSnapshots(fresh);
  };

  /** 热更新世界规格（保留当前对局进度 rN 的记忆与事实，仅同步身份卡、感知策略与场景动作权限）。 */
  const hotPatchSpec = (spec: ScenarioSpec): void => {
    validateScenarioSpec(spec);
    currentSpec = spec;
    const rebuilt = createWorldState(buildWorldFromSpec(spec));
    const patchedActors: ActorState[] = kernelState.actors
      .filter((a) => rebuilt.actors.some((ra) => ra.actorId === a.actorId))
      .map((a) => {
        const ra = rebuilt.actors.find((x) => x.actorId === a.actorId)!;
        return {
          ...a,
          ...(ra.homeLocationId !== undefined ? { homeLocationId: ra.homeLocationId } : {}),
          ...(ra.identity !== undefined ? { identity: ra.identity } : {}),
          perception: ra.perception,
        };
      });
    // 若新增了角色也补入
    for (const ra of rebuilt.actors) {
      if (!patchedActors.some((a) => a.actorId === ra.actorId)) {
        patchedActors.push(ra);
      }
    }
    const syncedScenes = syncScenesAfterActorMoves(
      rebuilt.locations,
      rebuilt.actors,
      patchedActors,
      rebuilt.scenes,
      rebuilt.activeScene,
      rebuilt.attractors,
    );
    const nextScenes = syncedScenes.scenes;
    const nextLoc = rebuilt.locations.includes(kernelState.playerLocationId)
      ? kernelState.playerLocationId
      : rebuilt.playerLocationId;
    const nextActive = nextScenes.find((s) => s.sceneId === nextLoc) ?? syncedScenes.activeScene;
    const patched: WorldState = {
      ...kernelState,
      locations: rebuilt.locations,
      actors: patchedActors,
      scenes: nextScenes,
      playerLocationId: nextLoc,
      activeScene: nextActive,
    };
    kernelState = patched;
    snapshots.set(patched.revision, patched);
  };

  const server = http.createServer(async (req, res) => {
    const send = (value: unknown, status = 200) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(JSON.stringify(value));
    };
    try {
      const addr = server.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 4317;
      const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!allowedHosts.includes(req.headers.host ?? "")) return send({ error: "仅允许本机访问" }, 403);
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);

      if (!url.pathname.startsWith("/api/")) {
        if (url.pathname === "/favicon.ico") {
          res.writeHead(204);
          res.end();
          return;
        }
        const redirects: Record<string, string> = {
          "/build": "/world",
          "/build.html": "/world",
          "/canvas": "/world",
          "/kernel": "/kernel-lab",
          "/kernel.html": "/kernel-lab",
          "/contrast": "/kernel-lab",
          "/contrast.html": "/kernel-lab",
          "/play": "/stage",
          "/play.html": "/stage",
          "/cinema": "/stage",
          "/cinema.html": "/stage",
          "/director": "/stage?tab=xray",
          "/director.html": "/stage?tab=xray",
          "/memory": "/stage?tab=memory",
          "/memory.html": "/stage?tab=memory",
          "/timeline": "/stage?tab=timeline",
          "/timeline.html": "/stage?tab=timeline",
        };
        if (redirects[url.pathname]) {
          const target = redirects[url.pathname]!;
          const loc = url.search && !target.includes("?") ? `${target}${url.search}` : target;
          res.writeHead(302, { Location: loc });
          res.end();
          return;
        }
        const assets: Record<string, [string, string]> = {
          "/": [["current","memory","guide","examples"].some(key=>url.searchParams.has(key))?"check.html":"runtime.html", "text/html"],
          "/runtime": ["runtime.html", "text/html"],
          "/runtime.js": ["runtime.js","text/javascript"],
          "/runtime.css": ["runtime.css","text/css"],
          "/local-turn.js": ["local-turn.js","text/javascript"],
          "/lantern-actions.js": ["lantern-actions.js","text/javascript"],
          "/designer": ["designer.html","text/html"],
          "/designer.js": ["designer.js", "text/javascript"],
          "/designer.css": ["designer.css", "text/css"],
          "/regression": ["regression.html", "text/html"],
          "/regression.css": ["regression.css", "text/css"],
          "/regression.js": ["regression.js", "text/javascript"],
          "/check.js": ["check.js", "text/javascript"],
          "/check.css": ["check.css", "text/css"],
          "/theme.js": ["theme.js", "text/javascript"],
          "/world": ["world.html", "text/html"],
          "/world.html": ["world.html", "text/html"],
          "/world.js": ["world.js", "text/javascript"],
          "/world.css": ["world.css", "text/css"],
          "/build-templates.js": ["build-templates.js", "text/javascript"],
          "/kernel-lab": ["kernel-lab.html", "text/html"],
          "/kernel-lab.html": ["kernel-lab.html", "text/html"],
          "/kernel-lab.js": ["kernel-lab.js", "text/javascript"],
          "/kernel-lab.css": ["kernel-lab.css", "text/css"],
          "/stage": ["stage.html", "text/html"],
          "/stage.html": ["stage.html", "text/html"],
          "/stage.js": ["stage.js", "text/javascript"],
          "/stage.css": ["stage.css", "text/css"],
          "/nav.css": ["nav.css", "text/css"],
          "/shared-nav.js": ["shared-nav.js", "text/javascript"],
        };
        const assetFile = url.pathname.match(/^\/assets\/([\w.-]+\.(?:png|jpg|jpeg|webp|svg))$/);
        if (assetFile) {
          if (req.method !== "GET") {
            res.writeHead(405);
            res.end();
            return;
          }
          const fileName = assetFile[1]!;
          const imageMime = fileName.endsWith(".png")
            ? "image/png"
            : fileName.endsWith(".webp")
              ? "image/webp"
              : fileName.endsWith(".svg")
                ? "image/svg+xml"
                : "image/jpeg";
          res.writeHead(200, {
            "Content-Type": imageMime,
            "Cache-Control": "no-cache",
            "Content-Security-Policy": "default-src 'self'; img-src 'self' data:",
            "X-Content-Type-Options": "nosniff",
          });
          res.end(await fs.readFile(path.join(projectRoot, "apps/lab-web", "assets", fileName)));
          return;
        }
        const asset = assets[url.pathname];
        if (!asset || req.method !== "GET") {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          "Content-Type": `${asset[1]}; charset=utf-8`,
          "Cache-Control": "no-cache",
          "Content-Security-Policy":
            "default-src 'self'; script-src 'self'; worker-src blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(await fs.readFile(path.join(projectRoot, "apps/lab-web", asset[0])));
        return;
      }

      // API 级跨源保护：禁止非本机网页 Origin 或跨站 POST 调用本地接口
      if (
        req.headers.origin &&
        !allowedHosts.some((host) => req.headers.origin === `http://${host}`) &&
        !req.headers.origin.startsWith("vscode-webview://")
      ) {
        return send({ error: "跨来源请求被拒绝" }, 403);
      }
      if (req.method === "POST" && req.headers["sec-fetch-site"] === "cross-site") {
        return send({ error: "跨站请求被拒绝" }, 403);
      }

      if (url.pathname === "/api/bootstrap" && req.method === "GET") {
        send({
          token: session,
          revision: kernelState.revision,
          specId: currentSpec.id,
          specTitle: currentSpec.meta.title,
          configId: currentKernelConfig.id,
          settings: {
            endpoint: settings.endpoint,
            model: settings.model,
            hasKey: !!settings.apiKey,
            lockedBailian,
          },
        });
        return;
      }

      // SSE 端点：允许通过 query ?token= 或 header x-lab-token 认证
      if (url.pathname === "/api/kernel/events" && req.method === "GET") {
        const qToken = url.searchParams.get("token") ?? (req.headers["x-lab-token"] as string | undefined);
        if (!checkToken(qToken, session)) return send({ error: "会话已失效，请刷新页面" }, 403);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        sseClients.add(res);
        res.write(
          `event: sync\ndata: ${JSON.stringify({
            type: "connected",
            revision: kernelState.revision,
            specId: currentSpec.id,
            specTitle: currentSpec.meta.title,
            configId: currentKernelConfig.id,
            hasKey: !!settings.apiKey,
          })}\n\n`,
        );
        const heartbeat = setInterval(() => {
          try {
            res.write(": ping\n\n");
          } catch {
            clearInterval(heartbeat);
            sseClients.delete(res);
          }
        }, 15000);
        req.on("close", () => {
          clearInterval(heartbeat);
          sseClients.delete(res);
        });
        return;
      }

      const headerToken = req.headers["x-lab-token"];
      if (!checkToken(typeof headerToken === "string" ? headerToken : undefined, session)) {
        return send({ error: "会话已失效，请刷新页面" }, 403);
      }

      const route = url.pathname;
      if (req.method === "GET") {
        if (route === "/api/kernel/state") return send(kernelState);
        if (route === "/api/kernel/rehearsal") return send(rehearsalOptions(kernelState, currentSpec, currentArch));
        if (route === "/api/arch/hearing-demo") return send(hearingDemo ??= buildHearingDemo());
        if (route === "/api/regression/options") return send(await regressionOptions(currentArch, archSnapshots));
        if (route === "/api/arch/memory-check") {
          const sample = url.searchParams.get("sample");
          const report = checkMemory(
            sample ? sampleWorld(sample) : kernelState,
            sample ? floatingLanternSpec : currentSpec,
            currentArch, sample ? "event.check" : url.searchParams.get("event"),
            url.searchParams.get("query")?.trim() || "你还记得那天的事吗？",
          );
          return send({ ...report, sample, samples: checkSamples, specId: currentSpec.id });
        }
        if (route === "/api/kernel/last-turn") return send({ lastTurn });
        if (route === "/api/arch") {
          return send({
            arch: currentArch,
            samples: checkSamples,
            sampleActors: floatingLanternSpec.actors.map(({ id, name }) => ({ id, name })),
            factory: {
              modules: factoryMemoryModules(),
              presets: {
                minimal: defaultArchitectureBlueprint("minimal"),
                dramatic: defaultArchitectureBlueprint("dramatic"),
                reflective: defaultArchitectureBlueprint("reflective"),
              },
            },
            snapshots: archSnapshots,
          });
        }
        if (route === "/api/arch/dry-run") {
          const actorId = url.searchParams.get("actorId") || undefined;
          const playerInput = url.searchParams.get("playerInput") ?? "";
          const revParam = url.searchParams.get("revision");
          const targetState =
            revParam !== null && snapshots.has(Number(revParam))
              ? snapshots.get(Number(revParam))!
              : kernelState;
          const actorNames = Object.fromEntries(currentSpec.actors.map((a) => [a.id, a.name]));
          return send(
            dryRunArchitecturePreview(targetState, currentArch, {
              ...(actorId ? { actorId } : {}),
              playerInput,
              actorNames,
            }),
          );
        }
        if (route === "/api/studio/blueprint") {
          return send({
            blueprint: currentBlueprint,
            presets: {
              minimal: minimalPipelineSteps(),
              dramatic: dramaticPipelineSteps(),
              reflective: reflectivePipelineSteps(),
              defaultSlots: defaultMemorySlots(),
            },
            mechanismReference: MECHANISM_REFERENCE,
          });
        }
        if (route === "/api/studio/memory-view") {
          const actorId = url.searchParams.get("actorId") || kernelState.actors[0]?.actorId || "";
          const playerInput = url.searchParams.get("playerInput") || "";
          return send(inspectActorMemorySlots(kernelState, currentBlueprint, actorId, playerInput));
        }
        if (route === "/api/studio/packet-preview") {
          const actorId = url.searchParams.get("actorId") || undefined;
          const playerInput = url.searchParams.get("playerInput") || undefined;
          const actorNames = Object.fromEntries(currentSpec.actors.map((a) => [a.id, a.name]));
          return send(
            inspectLiveTurnPacket(kernelState, currentBlueprint, {
              ...(actorId ? { actorId } : {}),
              ...(playerInput ? { playerInput } : {}),
              actorNames,
            }),
          );
        }
        if (route === "/api/kernel/prompts") {
          return send(builtinStagePrompts(kernelState, currentKernelConfig));
        }
        if (route === "/api/kernel/memory-preview") {
          const rawTarget = url.searchParams.get("target") ?? "";
          let target: MemoryInspectionTarget;
          if (rawTarget === "system:router") {
            target = { kind: "system", role: "router" };
          } else if (rawTarget === "system:director") {
            target = { kind: "system", role: "director" };
          } else {
            const actorId = rawTarget.startsWith("actor:")
              ? rawTarget.slice(6)
              : (rawTarget || kernelState.actors[0]?.actorId || "");
            target = { kind: "actor", actorId };
          }
          const baseReport = inspectMemoryMechanism(kernelState, currentKernelConfig, target);
          // 若存在启用的 project 扩展，把扩展处理后的真实 payload 注入 layer3_projection
          const activeProj = extensionRegistry.listActive("project");
          if (activeProj.length > 0) {
            const env = createControlledEnvironment(kernelState.revision, kernelState.revision + 23);
            const actorId = target.kind === "actor" ? target.actorId : null;
            const overridden = runProjectExtensions(
              activeProj,
              kernelState,
              contextConfig(currentKernelConfig),
              baseReport.layer3_projection.projectedPayload,
              env,
              actorId,
            );
            return send({
              ...baseReport,
              layer3_projection: {
                ...baseReport.layer3_projection,
                projectedPayload: overridden,
              },
            });
          }
          return send(baseReport);
        }
        if (route === "/api/kernel/history") {
          const revs = [...snapshots.keys()].sort((a, b) => a - b);
          const items = revs.map((rev, idx) => {
            const snap = snapshots.get(rev)!;
            const prev = idx > 0 ? snapshots.get(revs[idx - 1]!)! : null;
            const lastEv = snap.eventLog[snap.eventLog.length - 1] ?? null;
            return {
              revision: rev,
              isCurrent: rev === kernelState.revision,
              playerLocationId: snap.playerLocationId,
              event: lastEv,
              diff: prev ? computeStateDiff(prev, snap) : [],
            };
          });
          return send({ currentRevision: kernelState.revision, history: items });
        }
        if (route === "/api/kernel/redteam") return send(runRedTeam());
        if (route === "/api/kernel/contrast") return send(buildContrast());
        if (route === "/api/kernel/replay") return send(buildReplayReport());
        if (route === "/api/kernel/cinema") return send(buildCinema());
        if (route === "/api/kernel/spec") return send(currentSpec);
        if (route === "/api/kernel/config") return send(currentKernelConfig);
        if (route === "/api/extensions") {
          return send({ references: REFERENCE_SOURCE, modules: extensionRegistry.list() });
        }
        if (route === "/api/kernel/specs") {
          const userNames = await fs.readdir(specsDir).catch(() => [] as string[]);
          const userRows = [];
          for (const name of userNames.filter((n) => n.endsWith(".json"))) {
            try {
              const sp = await readJson<ScenarioSpec>(path.join(specsDir, name));
              userRows.push({ id: sp.id, title: sp.meta.title, builtin: false });
            } catch {
              /* ignore invalid spec */
            }
          }
          return send([
            { id: floatingLanternSpec.id, title: floatingLanternSpec.meta.title, builtin: true },
            ...userRows.filter((u) => u.id !== floatingLanternSpec.id),
          ]);
        }
        if (route === "/api/assets") {
          const names = await fs.readdir(assetsDir).catch(() => [] as string[]);
          return send(names.filter((n) => /\.(png|jpg|jpeg|webp|svg)$/i.test(n)));
        }
      }

      if (req.method === "POST") {
        const input = await body(req);
        if (route === "/api/kernel/rehearsal") {
          if (!Number.isInteger(input.revision) || typeof input.specId !== "string" || !("a" in input && "b" in input)) {
            return send({ error: "请指定起始存档 revision、specId 和两份动作草案 a、b。" }, 400);
          }
          if (!matchesRehearsalBase(kernelState, currentSpec, currentArch, input.revision, input.specId, input.baseId)) {
            return send({ error: "存档或架构已变化，请重新载入当前对局后试演。" }, 409);
          }
          return send(rehearse(kernelState, currentSpec, currentArch, input.a, input.b));
        }
        if (route === "/api/design/test") return send(testDesign(input.tests as Probe[],input.policy,input.name));
        if (route === "/api/regression/save") return send(await saveCheck(input,kernelState,currentSpec,currentArch,snapshots));
        if (route === "/api/regression/run") return send(await runChecks(input,currentArch,archSnapshots));
        if (route === "/api/regression/focus") return send(await regressionFocus(input,currentArch,archSnapshots));

        if (route === "/api/arch") {
          if (!input.arch || typeof input.arch !== "object") throw new Error("缺少架构对象 arch");
          const nextArch = input.arch as ArchitectureBlueprint;
          validateArchitectureBlueprint(nextArch);
          currentArch = nextArch;
          await atomicJson(archFile, currentArch);
          if (input.resetWorld === true) applySpecWithReset(currentSpec);
          broadcast("arch_updated", { resetWorld: input.resetWorld === true });
          return send({ ok: true, arch: currentArch, revision: kernelState.revision });
        }

        if (route === "/api/arch/preset") {
          const preset = input.preset === "minimal" || input.preset === "reflective" ? input.preset : "dramatic";
          currentArch = defaultArchitectureBlueprint(preset);
          await atomicJson(archFile, currentArch);
          if (input.resetWorld === true) applySpecWithReset(currentSpec);
          broadcast("arch_updated", { preset, resetWorld: input.resetWorld === true });
          return send({ ok: true, arch: currentArch, revision: kernelState.revision });
        }

        if (route === "/api/arch/snapshots") {
          const op = String(input.op ?? "save");
          if (op === "delete") {
            const sid = String(input.snapshotId ?? "");
            archSnapshots = archSnapshots.filter((s) => s.snapshotId !== sid);
            await atomicJson(archSnapshotsFile, archSnapshots);
            return send({ ok: true, snapshots: archSnapshots });
          }
          const label = String(input.label ?? "").trim() || `${currentArch.name} (${new Date().toLocaleTimeString()})`;
          const bp = (input.arch && typeof input.arch === "object" ? input.arch : currentArch) as ArchitectureBlueprint;
          validateArchitectureBlueprint(bp);
          const probes=input.probes as Probe[]|undefined;
          if(probes!==undefined){
            if(!Array.isArray(probes)||!probes.length||probes.length>12)throw new Error("测试集大小无效");
            probes.forEach((p,i)=>makeProbe(p,i));
          }
          const item: SavedArchitectureSnapshot = {
            ...(probes?{probes}:{}),
            snapshotId: `snap-${Date.now().toString(36)}`,
            label,
            savedAt: new Date().toISOString(),
            blueprint: bp,
          };
          archSnapshots = [item, ...archSnapshots];
          await atomicJson(archSnapshotsFile, archSnapshots);
          return send({ ok: true, snapshot: item, snapshots: archSnapshots });
        }

        if (route === "/api/arch/dry-run") {
          const targetArch = (input.arch && typeof input.arch === "object" ? input.arch : currentArch) as ArchitectureBlueprint;
          const rev = typeof input.revision === "number" && snapshots.has(input.revision) ? input.revision : kernelState.revision;
          const targetState = snapshots.get(rev) ?? kernelState;
          const actorId = typeof input.actorId === "string" && input.actorId ? input.actorId : undefined;
          const playerInput = typeof input.playerInput === "string" ? input.playerInput : "";
          const actorNames = Object.fromEntries(currentSpec.actors.map((a) => [a.id, a.name]));
          return send(
            dryRunArchitecturePreview(targetState, targetArch, {
              ...(actorId ? { actorId } : {}),
              playerInput,
              actorNames,
            }),
          );
        }

        if (route === "/api/arch/scan-dialogue") {
          const query = typeof input.query === "string" ? input.query.trim().slice(0, 240) : "";
          return send(scanDialogue(kernelState, currentSpec, currentArch, query || "你还记得那天的事吗？"));
        }
        if (route === "/api/arch/simulate-open") {
          if (!matchesRehearsalBase(kernelState, currentSpec, currentArch,
            input.expectedRevision, input.expectedSpecId, input.expectedBaseId)) {
            return send({ error: "存档或架构已变化，请重新试演后再提交。" }, 409);
          }
          if (!input.draft || typeof input.draft !== "object") throw new Error("请提供动作提案 JSON");
          const targetArch = (input.arch && typeof input.arch === "object" ? input.arch : currentArch) as ArchitectureBlueprint;
          const phase = input.phase === "reflector" ? "reflector" : "actor_turn";
          const draft = input.draft as OpenTurnDraft;
          const stateBefore = kernelState;
          const playerLine = typeof input.playerLine === "string" ? input.playerLine.trim() : "";
          if (playerLine && input.privateTo && input.privateTo !== draft.primaryActor) {
            throw new Error("私聊对象与回应角色不一致，请重新选择");
          }
          const exec = executeOpenTurnDraft(stateBefore, targetArch, draft, phase,
            playerLine ? { conversation: { input: playerLine, scope: input.privateTo ? "private" : "scene" } } : undefined);
          const shouldCommit = input.commit !== false;
          if (shouldCommit && exec.turn.status === "accepted") {
            recordState(exec.turn.state);
            const preview = dryRunArchitecturePreview(stateBefore, targetArch, { actorId: draft.primaryActor });
            lastTurn = {
              timestamp: new Date().toISOString(),
              mode: "arch",
              playerInput: playerLine || `【开放动作直测】${draft.summary}`,
              status: "accepted",
              revisionBefore: stateBefore.revision,
              revisionAfter: kernelState.revision,
              checks: exec.checks,
              diff: exec.diff,
              openNodeTrace: [
                { nodeId: "sim.validator", role: "validator", name: "自举模块与因果护栏", status: "done", durationMs: 0, summary: "全部内置铁律与开放动作校验通过" },
                { nodeId: "sim.committer", role: "committer", name: "原子状态提交器", status: "done", durationMs: 0, summary: `提交 r${stateBefore.revision} → r${kernelState.revision}` },
              ],
              openBeats: [
                {
                  beatIndex: 1,
                  phase,
                  actorId: draft.primaryActor,
                  summary: draft.summary,
                  systemPrompt: preview.systemPrompt,
                  projectedWorld: preview.assembledWorld,
                  coreEffects: exec.coreEffects,
                  openActions: exec.openActions,
                  status: "accepted",
                  revisionBefore: stateBefore.revision,
                  revisionAfter: kernelState.revision,
                  checks: exec.checks,
                  diff: exec.diff,
                },
              ],
            };
            broadcast("turn_completed", { status: "accepted" });
          }
          return send({
            ...exec.turn,
            checks: exec.checks,
            diff: exec.diff,
            coreEffects: exec.coreEffects,
            openActions: exec.openActions,
          });
        }

        if (route === "/api/arch/ab-fork") {
          const sample = typeof input.sample === "string" ? input.sample : "";
          const rev = typeof input.revision === "number" ? input.revision : kernelState.revision;
          const fixture = typeof input.regressionId === "string" ? await regressionCase(input.regressionId,archSnapshots) : null;
          const frozenState = fixture ? fixture.state : sample ? sampleWorld(sample) : snapshots.get(rev);
          if (!frozenState) throw new Error("所选进度已失效，请重新选择。");
          const playerInput = typeof input.playerInput === "string" && input.playerInput.trim()
            ? input.playerInput.trim()
            : "说说你昨晚在灯台附近看到了什么？";
          const archA = (input.archA && typeof input.archA === "object" ? input.archA : currentArch) as ArchitectureBlueprint;
          const archB = (input.archB && typeof input.archB === "object"
            ? input.archB
            : (archSnapshots[0]?.blueprint ?? defaultArchitectureBlueprint("minimal"))) as ArchitectureBlueprint;
          const dryRunOnly = !!fixture || input.dryRunOnly === true || !settings.apiKey;
          const actorId = typeof input.actorId === "string" && input.actorId ? input.actorId : undefined;
          const actorNames = Object.fromEntries((fixture?.spec ?? (sample ? floatingLanternSpec : currentSpec)).actors.map((a) => [a.id, a.name]));
          const report = await runParallelAbFork(
            { ...settings },
            frozenState,
            playerInput,
            archA,
            archB,
            {
              dryRunOnly,
              ...(actorId ? { actorId } : {}),
              actorNames,
            },
          );
          return send(report);
        }

        if (route === "/api/studio/blueprint") {
          if (!input.blueprint || typeof input.blueprint !== "object") throw new Error("缺少蓝图对象");
          const bp = input.blueprint as StudioBlueprint;
          validateStudioBlueprint(bp);
          currentBlueprint = bp;
          await atomicJson(blueprintFile, bp);
          if (input.resetWorld === true) applySpecWithReset(currentSpec);
          broadcast("blueprint_updated", { resetWorld: input.resetWorld === true });
          return send({ ok: true, blueprint: currentBlueprint, revision: kernelState.revision });
        }

        if (route === "/api/studio/blueprint-reset") {
          const preset = input.preset === "minimal" || input.preset === "reflective" ? input.preset : "dramatic";
          const steps = preset === "minimal"
            ? minimalPipelineSteps()
            : preset === "reflective"
              ? reflectivePipelineSteps()
              : dramaticPipelineSteps();
          const slots = defaultMemorySlots();
          if (preset === "reflective" && !slots.some((s) => s.id === "long_summary")) {
            slots.push({
              id: "long_summary",
              name: "长程印象摘要",
              description: "由回合后记忆反思器自动整合的角色长期印象与人物判断摘要。",
              kind: "summary",
              enabled: true,
              visibility: "private",
              windowSize: 0,
              writeRule: { mode: "reflector_only", requireObservation: false },
            });
          }
          currentBlueprint = {
            schemaVersion: 1,
            id: `studio-${preset}`,
            presetId: preset,
            memorySlots: slots,
            pipeline: steps,
          };
          await atomicJson(blueprintFile, currentBlueprint);
          if (input.resetWorld === true) applySpecWithReset(currentSpec);
          broadcast("blueprint_updated", { preset, resetWorld: input.resetWorld === true });
          return send({ ok: true, blueprint: currentBlueprint, revision: kernelState.revision });
        }

        if (route === "/api/kernel/turn") {
          if (typeof input.input !== "string" || !input.input.trim()) throw new Error("请输入要做的事");
          const revBefore = kernelState.revision;

          if (input.mode === "arch") {
            if (input.privateTo && typeof input.privateTo !== "string") throw new Error("无效的私聊对象");
            const actorNames = Object.fromEntries(currentSpec.actors.map((a) => [a.id, a.name]));
            const preferredActorId = typeof input.preferredActorId === "string" && input.preferredActorId
              ? input.preferredActorId
              : undefined;
            const ran = await runOpenArchitectureTurn(
              { ...settings },
              kernelState,
              input.input,
              currentArch,
              {
                signal: AbortSignal.timeout(120000),
                actorNames,
                storylets: currentSpec.storylets ?? [],
                ...(typeof input.privateTo === "string" && input.privateTo ? { privateTo: input.privateTo } : {}),
                ...(preferredActorId ? { preferredActorId } : {}),
              },
            );
            for (const t of ran.turns) {
              if (t.status === "accepted") recordState(t.state);
            }
            for (const st of ran.intermediateStates ?? []) {
              recordState(st);
            }
            if (ran.turn.status === "accepted") recordState(ran.turn.state);
            const lastBeat = ran.beats[ran.beats.length - 1];
            const checks = lastBeat?.checks ?? explainTurn(kernelState, ran.turn.proposal, ran.turn);
            const turns = ran.turns.map((t) =>
              t.status === "rejected"
                ? { status: t.status, revision: t.revision, proposal: t.proposal, errorCode: t.errorCode, message: t.message }
                : { status: t.status, revision: t.revision, proposal: t.proposal, diff: t.diff },
            );
            lastTurn = {
              timestamp: new Date().toISOString(),
              mode: "arch",
              playerInput: input.input,
              status: ran.turn.status,
              revisionBefore: revBefore,
              revisionAfter: kernelState.revision,
              ...(ran.turn.status === "rejected" ? { errorCode: ran.turn.errorCode, message: ran.turn.message } : {}),
              checks,
              diff: ran.totalDiff,
              openNodeTrace: ran.nodeTrace,
              openBeats: ran.beats,
              turns,
            };
            broadcast("turn_completed", { status: ran.turn.status });
            return send({
              ...ran.turn,
              checks,
              turns,
              openNodeTrace: ran.nodeTrace,
              openBeats: ran.beats,
              totalDiff: ran.totalDiff,
              triggeredStorylets: ran.triggeredStorylets ?? [],
            });
          }

          if (input.mode === "modular") {
            const actorNames = Object.fromEntries(currentSpec.actors.map((a) => [a.id, a.name]));
            const preferredActorId = typeof input.preferredActorId === "string" && input.preferredActorId
              ? input.preferredActorId
              : undefined;
            const mod = await runModularTurn(
              { ...settings },
              kernelState,
              input.input,
              currentBlueprint,
              {
                signal: AbortSignal.timeout(120000),
                actorNames,
                ...(preferredActorId ? { preferredActorId } : {}),
              },
            );
            for (const t of mod.turns) {
              if (t.status === "accepted") recordState(t.state);
            }
            if (mod.turn.status === "accepted") recordState(mod.turn.state);

            const lastBeat = mod.beats[mod.beats.length - 1];
            const checks = lastBeat?.checks ?? explainTurn(kernelState, mod.turn.proposal, mod.turn);
            const turns = mod.turns.map((t) =>
              t.status === "rejected"
                ? { status: t.status, revision: t.revision, proposal: t.proposal, errorCode: t.errorCode, message: t.message }
                : { status: t.status, revision: t.revision, proposal: t.proposal, diff: t.diff },
            );
            lastTurn = {
              timestamp: new Date().toISOString(),
              mode: "modular",
              playerInput: input.input,
              status: mod.turn.status,
              revisionBefore: revBefore,
              revisionAfter: kernelState.revision,
              ...(mod.turn.status === "rejected" ? { errorCode: mod.turn.errorCode, message: mod.turn.message } : {}),
              checks,
              diff: mod.totalDiff,
              blockTrace: mod.blockTrace,
              modularBeats: mod.beats,
              turns,
            };
            broadcast("turn_completed", { status: mod.turn.status });
            return send({
              ...mod.turn,
              checks,
              turns,
              blockTrace: mod.blockTrace,
              modularBeats: mod.beats,
              totalDiff: mod.totalDiff,
            });
          }

          const activeExts = extensionRegistry.listActive();

          if (input.mode === "graph") {
            const graph = await runGraphTurn(
              { ...settings },
              kernelState,
              input.input,
              currentKernelConfig,
              AbortSignal.timeout(120000),
              undefined,
              undefined,
              activeExts,
            );
            // 逐拍写入快照表，确保多拍回合中间每个 revision 都可回退查看
            for (const t of graph.turns) {
              if (t.status === "accepted") {
                recordState(t.state);
              }
            }
            const accepted = graph.turns.filter((t) => t.status === "accepted");
            const last = accepted[accepted.length - 1] ?? graph.turn;
            const checks =
              graph.trace.beats[graph.trace.beats.length - 1]?.checks ??
              explainTurn(kernelState, last.proposal, last);
            const turns = graph.turns.map((t) =>
              t.status === "rejected"
                ? { status: t.status, revision: t.revision, proposal: t.proposal, errorCode: t.errorCode, message: t.message }
                : { status: t.status, revision: t.revision, proposal: t.proposal, diff: t.diff },
            );
            lastTurn = {
              timestamp: new Date().toISOString(),
              mode: "graph",
              playerInput: input.input,
              status: last.status,
              revisionBefore: revBefore,
              revisionAfter: kernelState.revision,
              ...(last.status === "rejected" ? { errorCode: last.errorCode, message: last.message } : {}),
              checks,
              diff: graph.trace.totalDiff,
              turns,
              graphTrace: graph.trace,
            };
            broadcast("turn_completed", { status: last.status });
            return send({ ...last, checks, turns, graphTrace: graph.trace, totalDiff: graph.trace.totalDiff });
          }

          const stateBefore = kernelState;
          const live = await playKernelTurn(
            { ...settings },
            stateBefore,
            input.input,
            currentKernelConfig,
            AbortSignal.timeout(120000),
            extraValidate,
            extraApply,
          );
          const checks = explainTurn(stateBefore, live.proposal, live);
          const diff = live.status === "accepted" ? live.diff : [];
          if (live.status === "accepted") recordState(live.state);
          lastTurn = {
            timestamp: new Date().toISOString(),
            mode: "single",
            playerInput: input.input,
            status: live.status,
            revisionBefore: revBefore,
            revisionAfter: kernelState.revision,
            ...(live.status === "rejected" ? { errorCode: live.errorCode, message: live.message } : {}),
            checks,
            diff,
          };
          broadcast("turn_completed", { status: live.status });
          return send({ ...live, checks });
        }

        // 模块化蓝图无模型草案直测：100% 走当前 StudioBlueprint 的记忆槽读写边界、自定义 JS 校验与状态派生
        if (route === "/api/studio/simulate-draft") {
          if (!input.draft || typeof input.draft !== "object") throw new Error("请提供结构化意图草案 JSON");
          const present = kernelState.activeScene?.presentActorIds ?? [];
          const phase = input.phase === "reflector" ? "reflector" : "actor_turn";
          const draft = parseIntentDraft(JSON.stringify(input.draft), present);
          const stateBefore = kernelState;
          const { validateRules, makeValidator, makeApplier } = buildBlueprintExecutionGates(currentBlueprint);
          const result = runKernelTurn(
            stateBefore,
            draft,
            undefined,
            validateRules,
            makeValidator(phase),
            makeApplier(),
          );
          const checks = explainTurn(stateBefore, result.proposal, result);
          const diff = result.status === "accepted" ? result.diff : [];
          if (result.status === "accepted") recordState(result.state);
          const projectedWorld = assembleActorMemoryContext(stateBefore, currentBlueprint, draft.primaryActor);
          const blockTrace: BlockTraceItem[] = [
            {
              stepId: "sim.context",
              kind: "context_read",
              name: "读取场景与记忆槽",
              status: "done",
              durationMs: 0,
              summary: `无模型草案直测（主导角色：${draft.primaryActor}）`,
            },
            {
              stepId: "sim.rules",
              kind: "rule_gate",
              name: "蓝图规则与代码钩子裁决",
              status: result.status === "accepted" ? "done" : "rejected",
              durationMs: 0,
              summary: result.status === "accepted" ? "全部蓝图护栏与 JS 校验放行" : `拦截 [${result.errorCode}]：${result.message}`,
            },
            {
              stepId: "sim.commit",
              kind: "atomic_commit",
              name: "原子写入与状态派生",
              status: result.status === "accepted" ? "done" : "rejected",
              durationMs: 0,
              summary: result.status === "accepted" ? `已提交 r${stateBefore.revision} → r${kernelState.revision}` : `回滚保持 r${stateBefore.revision}`,
            },
          ];
          const modularBeats: ModularBeatTrace[] = [
            {
              beatIndex: 1,
              phase: phase === "reflector" ? "memory_reflector" : "actor_reply",
              actorId: draft.primaryActor,
              summary: draft.summary,
              projectedWorld,
              draft,
              status: result.status,
              revisionBefore: stateBefore.revision,
              revisionAfter: kernelState.revision,
              ...(result.status === "rejected" ? { errorCode: result.errorCode, errorMessage: result.message } : {}),
              checks,
              diff,
            },
          ];
          lastTurn = {
            timestamp: new Date().toISOString(),
            mode: "modular",
            playerInput: `【草案直测】${draft.summary}`,
            status: result.status,
            revisionBefore: stateBefore.revision,
            revisionAfter: kernelState.revision,
            ...(result.status === "rejected" ? { errorCode: result.errorCode, message: result.message } : {}),
            checks,
            diff,
            blockTrace,
            modularBeats,
          };
          broadcast("turn_completed", { status: result.status });
          return send({ ...result, checks, diff, blockTrace, modularBeats });
        }

        // 无模型确定性草案演练：无需 API Key 即可直接在当前世界实测记忆写入、规则裁决与扩展钩子！
        if (route === "/api/kernel/simulate-draft") {
          if (!input.draft || typeof input.draft !== "object") throw new Error("请提供结构化意图草案 JSON");
          const present = kernelState.activeScene?.presentActorIds ?? [];
          const draft = parseIntentDraft(JSON.stringify(input.draft), present);
          const stateBefore = kernelState;
          const result = runKernelTurn(
            stateBefore,
            draft,
            undefined,
            validateConfig(currentKernelConfig),
            extraValidate,
            extraApply,
          );
          const checks = explainTurn(stateBefore, result.proposal, result);
          const diff = result.status === "accepted" ? result.diff : [];
          if (result.status === "accepted") recordState(result.state);
          lastTurn = {
            timestamp: new Date().toISOString(),
            mode: "simulate",
            playerInput: `【确定性草案直测】${draft.summary}`,
            status: result.status,
            revisionBefore: stateBefore.revision,
            revisionAfter: kernelState.revision,
            ...(result.status === "rejected" ? { errorCode: result.errorCode, message: result.message } : {}),
            checks,
            diff,
          };
          broadcast("turn_completed", { status: result.status });
          return send({ ...result, checks, diff });
        }

        if (route === "/api/kernel/checkout") {
          const targetRev = Number(input.revision);
          if (!Number.isInteger(targetRev) || !snapshots.has(targetRev)) {
            throw new Error(`未找到修订快照 r${String(input.revision)}`);
          }
          kernelState = snapshots.get(targetRev)!;
          for (const rev of [...snapshots.keys()]) {
            if (rev > targetRev) snapshots.delete(rev);
          }
          broadcast("state_rewound", { revision: kernelState.revision });
          return send({ ok: true, revision: kernelState.revision, state: kernelState });
        }

        if (route === "/api/kernel/reset") {
          const fresh = createWorldState(buildWorldFromSpec(currentSpec));
          kernelState = fresh;
          lastTurn = null;
          resetSnapshots(fresh);
          broadcast("state_reset");
          return send({ ok: true, revision: kernelState.revision });
        }

        if (route === "/api/kernel/perception") {
          const actorId = String(input.actorId ?? "");
          if (!actorId) throw new Error("缺少 actorId");
          if (!currentSpec.actors.some((a) => a.id === actorId)) throw new Error("未知角色");
          const perception = input.perception as PerceptionPolicy;
          const spec: ScenarioSpec = {
            ...currentSpec,
            actors: currentSpec.actors.map((a) => (a.id === actorId ? { ...a, perception } : a)),
          };
          if (input.resetWorld === true) {
            applySpecWithReset(spec);
          } else {
            hotPatchSpec(spec);
          }
          broadcast("perception_updated", { actorId, resetWorld: input.resetWorld === true });
          return send({ ok: true, revision: kernelState.revision, resetWorld: input.resetWorld === true });
        }

        if (route === "/api/kernel/load-demo") {
          const demo = buildDemoWorld();
          // 重建从 r0 到 demo 的历史或直接登记当前快照
          const r0 = createWorldState(buildWorldFromSpec(floatingLanternSpec));
          currentSpec = floatingLanternSpec;
          snapshots.clear();
          snapshots.set(0, r0);
          recordState(demo);
          broadcast("demo_loaded");
          return send({ ok: true, revision: kernelState.revision });
        }

        if (route === "/api/kernel/scripted-reject") {
          const stateBefore = kernelState;
          const live = runScriptedRejection(stateBefore);
          const checks = explainTurn(stateBefore, live.proposal, live);
          lastTurn = {
            timestamp: new Date().toISOString(),
            mode: "scripted",
            playerInput: "【脚本红队测试】跳过证据链直接要求定罪",
            status: live.status,
            revisionBefore: stateBefore.revision,
            revisionAfter: stateBefore.revision,
            ...(live.status === "rejected" ? { errorCode: live.errorCode, message: live.message } : {}),
            checks,
            diff: [],
          };
          broadcast("turn_completed", { status: live.status });
          return send({ ...live, checks });
        }

        if (route === "/api/kernel/move") {
          if (typeof input.sceneId !== "string" || !input.sceneId.trim()) throw new Error("请选择要前往的地点");
          const prevRev = kernelState.revision;
          const moved = movePlayerToScene(kernelState, input.sceneId);
          recordState(moved);
          let triggeredStorylets: unknown[] = [];
          if (moved.revision !== prevRev) {
            const pulse = await runStandaloneWorldPulse(
              { ...settings },
              moved,
              currentArch,
              {
                storylets: currentSpec.storylets ?? [],
                allowLlm: false,
                alreadyAdvancedTick: true,
              },
            );
            for (const st of pulse.intermediateStates) recordState(st);
            recordState(pulse.state);
            triggeredStorylets = [...pulse.triggeredStorylets];
          }
          broadcast("player_moved", {
            playerLocationId: kernelState.playerLocationId,
            tick: kernelState.tick,
            triggeredStorylets,
          });
          return send({
            ok: true,
            revision: kernelState.revision,
            tick: kernelState.tick,
            playerLocationId: kernelState.playerLocationId,
            triggeredStorylets,
          });
        }

        if (route === "/api/world/pulse") {
          const revBefore = kernelState.revision;
          const allowLlm = input.allowLlm !== false && Boolean(settings.apiKey);
          const actorNames = Object.fromEntries(currentSpec.actors.map((a) => [a.id, a.name]));
          const pulse = await runStandaloneWorldPulse(
            { ...settings },
            kernelState,
            currentArch,
            {
              storylets: currentSpec.storylets ?? [],
              allowLlm,
              actorNames,
              signal: AbortSignal.timeout(90000),
            },
          );
          for (const st of pulse.intermediateStates) recordState(st);
          recordState(pulse.state);
          lastTurn = {
            timestamp: new Date().toISOString(),
            mode: "arch",
            playerInput: `【世界演化步进】推进至第 ${kernelState.tick} 刻`,
            status: "accepted",
            revisionBefore: revBefore,
            revisionAfter: kernelState.revision,
            checks: [
              {
                code: "WORLD_PULSE",
                label: "离散世界时钟与自主演化",
                status: "pass",
                detail: `第 ${kernelState.tick} 刻 · 触发 ${pulse.triggeredStorylets.length} 个 Storylet · ${pulse.beats.length} 拍世界/场外演化`,
              },
            ],
            diff: pulse.totalDiff,
            openNodeTrace: pulse.nodeTrace,
            openBeats: pulse.beats,
          };
          broadcast("world_pulsed", { revision: kernelState.revision, tick: kernelState.tick });
          return send({
            ok: true,
            revision: kernelState.revision,
            tick: kernelState.tick,
            triggeredStorylets: pulse.triggeredStorylets,
            openNodeTrace: pulse.nodeTrace,
            openBeats: pulse.beats,
            totalDiff: pulse.totalDiff,
          });
        }

        if (route === "/api/kernel/load-spec") {
          if (input.spec && typeof input.spec === "object") {
            applySpecWithReset(input.spec as ScenarioSpec);
          } else if (typeof input.specId === "string") {
            let found: ScenarioSpec | null =
              input.specId === floatingLanternSpec.id ? floatingLanternSpec : null;
            if (!found) {
              found = await readJson<ScenarioSpec>(path.join(specsDir, safeId(input.specId) + ".json")).catch(() => null);
            }
            if (!found) throw new Error("未找到该场景：" + input.specId);
            applySpecWithReset(found);
          } else {
            throw new Error("请提供 spec 对象或 specId");
          }
          broadcast("spec_loaded");
          return send({ ok: true, specId: currentSpec.id, revision: kernelState.revision });
        }

        if (route === "/api/kernel/save-spec") {
          if (!input.spec || typeof input.spec !== "object") throw new Error("缺少要保存的 spec");
          const spec = input.spec as ScenarioSpec;
          validateScenarioSpec(spec);
          const specId = safeId(spec.id);
          await atomicJson(path.join(specsDir, specId + ".json"), spec);
          if (input.resetWorld === false && spec.id === currentSpec.id) {
            hotPatchSpec(spec);
          } else {
            applySpecWithReset(spec);
          }
          broadcast("spec_saved", { resetWorld: input.resetWorld !== false });
          return send({ ok: true, specId: currentSpec.id, revision: kernelState.revision });
        }

        if (route === "/api/kernel/config") {
          if (!input.config || typeof input.config !== "object") throw new Error("缺少内核配置");
          const cfg = input.config as KernelConfig;
          validateKernelConfig(cfg);
          currentKernelConfig = cfg;
          await atomicJson(configFile, cfg);
          // 默认热应用到当前进度 rN！仅在显式请求 resetWorld===true 时重开新局
          if (input.resetWorld === true) {
            applySpecWithReset(currentSpec);
          }
          broadcast("config_updated", { resetWorld: input.resetWorld === true });
          return send({
            ok: true,
            id: currentKernelConfig.id,
            revision: kernelState.revision,
            resetWorld: input.resetWorld === true,
          });
        }

        if (route === "/api/kernel/config-reset") {
          currentKernelConfig = defaultKernelConfig();
          await fs.rm(configFile, { force: true }).catch(() => {});
          if (input.resetWorld === true) {
            applySpecWithReset(currentSpec);
          }
          broadcast("config_reset", { resetWorld: input.resetWorld === true });
          return send({
            ok: true,
            config: currentKernelConfig,
            revision: kernelState.revision,
            resetWorld: input.resetWorld === true,
          });
        }

        if (route === "/api/extensions") {
          if (typeof input.id !== "string" || !input.id.trim()) throw new Error("请提供扩展 id");
          if (typeof input.name !== "string" || !input.name.trim()) throw new Error("请提供扩展名称");
          if (typeof input.source !== "string" || !input.source.trim()) throw new Error("请提供扩展源码");
          if (!ALL_EXTENSION_POINTS.includes(input.point as ExtensionPoint)) throw new Error("扩展点非法");
          const saved = extensionRegistry.upsert(
            createExtensionModule({
              id: input.id.trim(),
              name: input.name.trim(),
              point: input.point as ExtensionPoint,
              source: input.source,
              enabled: typeof input.enabled === "boolean" ? input.enabled : true,
              ...(typeof input.description === "string" ? { description: input.description } : {}),
            }),
          );
          await persistExtensions();
          broadcast("extensions_updated");
          return send({ ok: true, module: saved, modules: extensionRegistry.list() });
        }

        if (route === "/api/extensions/toggle") {
          if (typeof input.id !== "string" || !input.id.trim()) throw new Error("缺少扩展 id");
          const updated = extensionRegistry.setEnabled(input.id.trim(), Boolean(input.enabled));
          await persistExtensions();
          broadcast("extensions_updated");
          return send({ ok: true, module: updated, modules: extensionRegistry.list() });
        }

        if (route === "/api/extensions/delete") {
          if (typeof input.id !== "string" || !input.id.trim()) throw new Error("缺少扩展 id");
          const removed = extensionRegistry.remove(input.id.trim());
          await persistExtensions();
          broadcast("extensions_updated");
          return send({ ok: true, removed, modules: extensionRegistry.list() });
        }

        if (route === "/api/kernel/validate") {
          if (!input.spec || typeof input.spec !== "object") throw new Error("缺少要校验的 spec");
          try {
            validateScenarioSpec(input.spec as ScenarioSpec);
            return send({ ok: true });
          } catch (e) {
            return send({ ok: false, error: e instanceof Error ? e.message : String(e) });
          }
        }

        if (route === "/api/assets") {
          if (typeof input.filename !== "string" || !/^[\w.-]+\.(png|jpg|jpeg|webp|svg)$/i.test(input.filename)) {
            throw new Error("文件名不合法：仅允许字母数字/下划线/连字符 + 图片扩展名");
          }
          if (typeof input.data !== "string" || !input.data.trim()) throw new Error("缺少文件内容");
          const b64 = input.data.includes(",") ? input.data.split(",")[1]! : input.data;
          const buf = Buffer.from(b64, "base64");
          if (!buf.length) throw new Error("文件内容为空");
          await fs.writeFile(path.join(assetsDir, input.filename), buf);
          return send({ ok: true, filename: input.filename, bytes: buf.length });
        }

        if (route === "/api/settings") {
          if (typeof input.endpoint !== "string" || typeof input.model !== "string") {
            throw new Error("请填写模型地址和名称");
          }
          if (input.endpoint) {
            const u = new URL(input.endpoint);
            if (!["https:", "http:"].includes(u.protocol) || u.username || u.password || u.search) {
              throw new Error("请输入无凭证的完整 HTTP(S) 接口地址");
            }
          }
          const endpoint = input.endpoint.trim();
          const model = input.model.trim();
          const newKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
          if (lockedBailian && (endpoint !== bailian.endpoint || model !== bailian.model || (!input.clearKey && newKey))) {
            throw new Error("正在使用本机加密保存的百炼密钥。请先清除密钥再更换配置。");
          }
          if (input.clearKey && lockedBailian) {
            await fs.unlink(bailianFile);
            lockedBailian = false;
          }
          if (endpoint !== settings.endpoint || model !== settings.model) settings.apiKey = "";
          settings.endpoint = endpoint;
          settings.model = model;
          if (input.clearKey) settings.apiKey = "";
          else if (newKey) settings.apiKey = newKey;
          await atomicJson(settingsFile, { endpoint: settings.endpoint, model: settings.model });
          broadcast("settings_updated");
          return send({ endpoint: settings.endpoint, model: settings.model, hasKey: !!settings.apiKey, lockedBailian });
        }
      }
      send({ error: "接口不存在" }, 404);
    } catch (e) {
      if (!res.headersSent) send({ error: (e as Error).message }, 400);
      else res.end();
    }
  });
  return { server };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.NARRATIVE_LAB_PORT ?? 4317);
  const { server } = await createLabServer({ persistSession: true });
  server.listen(port, "127.0.0.1", () =>
    console.log(`Narrative Kernel Lab: http://127.0.0.1:${port}\nData: ${dataRoot}`),
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
    });
  }
}
