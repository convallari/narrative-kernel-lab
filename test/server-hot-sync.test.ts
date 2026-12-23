import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "nkl-hot-sync-"));
process.env.NARRATIVE_LAB_DATA = tempDir;

const { createLabServer } = await import("../src/lab/server.ts");
const { defaultKernelConfig } = await import("../src/core/kernel-config.ts");

/** 内存级 HTTP 请求派发（无需绑定宿主 TCP 端口，在受限无网沙盒中同样毫秒级运行）。 */
async function dispatch(
  server: http.Server,
  route: string,
  opts: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
): Promise<{ status: number; headers: Record<string, unknown>; text: string; json: <T>() => T }> {
  const payload = opts.body !== undefined ? JSON.stringify(opts.body) : "";
  const reqStream = Readable.from(payload ? [Buffer.from(payload)] : []);
  const lowerHeaders: Record<string, string> = { host: "127.0.0.1:4317" };
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    lowerHeaders[k.toLowerCase()] = v;
  }
  const req = Object.assign(reqStream, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    url: route,
    headers: lowerHeaders,
  }) as unknown as http.IncomingMessage;

  return new Promise((resolve) => {
    let status = 200;
    let headersSent = false;
    let respHeaders: Record<string, unknown> = {};
    const chunks: Buffer[] = [];
    const res = {
      get headersSent() {
        return headersSent;
      },
      writeHead(s: number, h?: Record<string, unknown>) {
        status = s;
        respHeaders = h ?? {};
        headersSent = true;
        return res;
      },
      write(chunk: string | Buffer) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        return true;
      },
      end(chunk?: string | Buffer) {
        if (chunk !== undefined) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({
          status,
          headers: respHeaders,
          text,
          json: <T>() => JSON.parse(text) as T,
        });
      },
    } as unknown as http.ServerResponse;

    server.emit("request", req, res);
  });
}

test("本地服务：热更新配置与感知不丢进度、无模型草案直测、时光回退、独立示例与工作区路由", async () => {
  const { server } = await createLabServer();

  try {
    // 1. Bootstrap & 安全头校验
    const bootRes = await dispatch(server, "/api/bootstrap");
    assert.equal(bootRes.status, 200);
    const boot = bootRes.json<{ token: string; revision: number }>();
    assert.equal(boot.revision, 0);

    // 未带 token 被 403 拦截
    assert.equal((await dispatch(server, "/api/kernel/state")).status, 403);
    // 跨源请求被 403 拦截
    assert.equal(
      (await dispatch(server, "/api/bootstrap", { headers: { Origin: "https://evil.example" } })).status,
      403,
    );

    const headers = { "X-Lab-Token": boot.token };

    // 独立示例和方案对比共用同一份临时场景，不能替换当前进度。
    const inspect = async (query: string) => {
      const response = await dispatch(server, "/api/arch/memory-check?sample=later&query=" + encodeURIComponent(query), { headers });
      assert.equal(response.status, 200);
      return response.json<{ event: { eventId: string }; rows: { included: boolean }[] }>();
    };
    const ordinary = await inspect("你还记得吗？");
    assert.equal(ordinary.event.eventId, "event.check");
    assert.equal(ordinary.rows.filter(r => r.included).length, 0);
    assert.equal((await inspect("昨夜三更发生了什么")).rows.filter(r => r.included).length, 2);
    const fork = await dispatch(server, "/api/arch/ab-fork", {
      headers, body: { sample: "later", actorId: "ying", playerInput: "昨夜三更", dryRunOnly: true },
    });
    assert.equal(fork.json<{ baseRevision: number }>().baseRevision, 7);
    assert.equal((await dispatch(server, "/api/kernel/state", { headers })).json<{ revision: number }>().revision, 0);

    // 2. 四个工作区与共享模块返回 200，旧单功能切页全部平滑 302 重定向至对应页签
    for (const page of [
      "/",
      "/world",
      "/designer",
      "/runtime.js",
      "/runtime.css",
      "/local-turn.js",
      "/kernel-lab",
      "/stage",
      "/check.js",
      "/check.css",
      "/theme.js",
      "/shared-nav.js",
      "/build-templates.js",
    ]) {
      const r = await dispatch(server, page);
      assert.equal(r.status, 200, `主工作区路由 ${page} 应返回 200`);
    }
    const redirectExpectations: ReadonlyArray<[string, string]> = [
      ["/build", "/world"],
      ["/cinema", "/stage"],
      ["/director", "/stage?tab=xray"],
      ["/memory", "/stage?tab=memory"],
      ["/timeline", "/stage?tab=timeline"],
      ["/contrast", "/kernel-lab"],
    ];
    for (const [oldRoute, expectedTarget] of redirectExpectations) {
      const r = await dispatch(server, oldRoute);
      assert.equal(r.status, 302, `旧路由 ${oldRoute} 应返回 302`);
      assert.equal(r.headers.Location, expectedTarget);
    }

    // 3. 无模型确定性草案直测推进到 r1
    const simRes = await dispatch(server, "/api/kernel/simulate-draft", {
      headers,
      body: {
        draft: {
          primaryActor: "ming",
          kind: "dialogue",
          summary: "明婆婆提醒众人先查银匣封条。",
          isPublic: false,
          audience: ["player"],
          witnesses: [],
          effects: [
            { type: "add_knowledge", actor: "ming", statement: "已提醒公断人查封条" },
          ],
        },
      },
    });
    assert.equal(simRes.status, 200);
    const simData = simRes.json<{ status: string; revision: number; diff: unknown[] }>();
    assert.equal(simData.status, "accepted");
    assert.equal(simData.revision, 1);
    assert.equal(simData.diff.length, 1);

    // 4. 热更新 KernelConfig（resetWorld: false）保留进度 r1！
    const cfg = defaultKernelConfig();
    const nextCfg = {
      ...cfg,
      nodes: cfg.nodes.map((n) =>
        n.type === "context" ? { ...n, config: { ...n.config, visibleEventsWindow: 5 } } : n,
      ),
    };
    const cfgRes = await dispatch(server, "/api/kernel/config", {
      headers,
      body: { config: nextCfg, resetWorld: false },
    });
    const cfgOut = cfgRes.json<{ ok: boolean; revision: number }>();
    assert.equal(cfgOut.ok, true);
    assert.equal(cfgOut.revision, 1, "热应用配置不应将进度重置回 r0");

    // 5. 热更新角色感知策略（resetWorld: false）保留进度 r1 并立即反映在 memory-preview
    const percRes = await dispatch(server, "/api/kernel/perception", {
      headers,
      body: {
        actorId: "alu",
        perception: { extraFactKeys: [], observableActorIds: ["ming"], customStateDomains: [] },
        resetWorld: false,
      },
    });
    const percOut = percRes.json<{ ok: boolean; revision: number }>();
    assert.equal(percOut.ok, true);
    assert.equal(percOut.revision, 1);

    const previewRes = await dispatch(server, "/api/kernel/memory-preview?target=actor:alu", { headers });
    const preview = previewRes.json<{
      revision: number;
      layer3_projection: { visibleEventsWindow: number };
      layer1_perception: { policy: { observableActorIds: string[] } };
    }>();
    assert.equal(preview.revision, 1);
    assert.equal(preview.layer3_projection.visibleEventsWindow, 5);
    assert.deepEqual(preview.layer1_perception.policy.observableActorIds, ["ming"]);

    // 6. 扩展启停与持久化验证
    const extSave = await dispatch(server, "/api/extensions", {
      headers,
      body: {
        id: "custom.project.demo",
        name: "测试投影钩子",
        point: "project",
        source: "(input) => ({ ...(input.baseProjected ?? {}), injectedByHook: true })",
      },
    });
    assert.equal(extSave.status, 200);
    const previewWithHook = (
      await dispatch(server, "/api/kernel/memory-preview?target=actor:alu", { headers })
    ).json<{ layer3_projection: { projectedPayload: Record<string, unknown> } }>();
    assert.equal(previewWithHook.layer3_projection.projectedPayload.injectedByHook, true);

    await dispatch(server, "/api/extensions/toggle", {
      headers,
      body: { id: "custom.project.demo", enabled: false },
    });
    const previewHookOff = (
      await dispatch(server, "/api/kernel/memory-preview?target=actor:alu", { headers })
    ).json<{ layer3_projection: { projectedPayload: Record<string, unknown> } }>();
    assert.equal("injectedByHook" in previewHookOff.layer3_projection.projectedPayload, false);

    // 7. 时光回退 checkout 回到 r0
    const checkoutRes = await dispatch(server, "/api/kernel/checkout", {
      headers,
      body: { revision: 0 },
    });
    const checkoutOut = checkoutRes.json<{ ok: boolean; revision: number }>();
    assert.equal(checkoutOut.ok, true);
    assert.equal(checkoutOut.revision, 0);

    // Interactive restarts must not consume the save or lose the rewind history.
    const openSession = async () => {
      const { server: app } = await createLabServer({ persistSession: true });
      const { token } = (await dispatch(app, "/api/bootstrap")).json<{ token: string }>();
      return (route: string, body?: unknown) => dispatch(app, route, { headers: { "X-Lab-Token": token }, body });
    };
    const first = await openSession();
    assert.equal((await first("/api/kernel/move", { sceneId: "bridge" })).status, 200);
    const expected = (await first("/api/kernel/state")).json<{ revision: number }>();
    assert.ok(expected.revision > 0);
    const file = path.join(tempDir, "session-v1.json");
    for (let i = 0; i < 80 && !(await fs.stat(file).catch(() => null)); i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    for (let i = 0; i < 2; i++) {
      const restarted = await openSession();
      assert.deepEqual((await restarted("/api/kernel/state")).json(), expected);
      const timeline = (await restarted("/api/kernel/history")).json<{ history: { revision: number }[] }>();
      assert.equal(timeline.history.some(s => s.revision === 0), true);
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
});
