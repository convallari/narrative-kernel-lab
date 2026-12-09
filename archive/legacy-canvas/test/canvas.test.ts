import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
test('canvas: edges, AI stepping, NPC isolation, forgetting, snapshots and conflict protection', async () => {
    process.env.NARRATIVE_LAB_DATA = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-test-'));
    const { defaultGraph, npcNodes, orderGraph, saveGraph, listGraphs, createCanvasRun, advanceCanvas, getCanvasRun, listCanvasRuns } = await import('../src/lab/canvas.ts');
    // Removing an intermediate module or the last module must not prevent saving a draft.
    const draft = defaultGraph();
    const removed = draft.nodes.find(n=>n.type==='ai')!.id;
    draft.nodes = draft.nodes.filter(n=>n.id!==removed);
    draft.edges = draft.edges.filter(e=>e.from!==removed && e.to!==removed);
    await saveGraph(draft);
    assert.equal((await listGraphs()).find(g=>g.id===draft.id)!.nodes.length, 5);
    await assert.rejects(createCanvasRun(draft), /尚未连接输入/);
    draft.nodes=[]; draft.edges=[];
    await saveGraph(draft);
    assert.equal((await listGraphs()).find(g=>g.id===draft.id)!.nodes.length, 0);
    await assert.rejects(createCanvasRun(draft), /运行需要/);
    const graph = defaultGraph(), second = npcNodes('NPC 2', 50, 800);
    const [i, s, m, r, a, o] = graph.nodes;
    const [i2, s2, m2, r2, a2, o2] = second;
    i!.config.text = '叫我海燕';
    i2!.config.text = '';
    m!.config.memories = [{ id: 'secret', content: 'NPC 1 私有秘密' }];
    graph.nodes.push(...second);
    for (const [from, to] of [[i2, r2], [s2, r2], [m2, r2], [r2, a2], [s2, a2], [a2, o2], [o, i2]])
        graph.edges.push({ id: crypto.randomUUID(), from: from!.id, to: to!.id });
    assert.equal(orderGraph(graph).length, 12);
    assert.throws(() => orderGraph({ ...graph, edges: [...graph.edges, { id: 'cycle', from: o2!.id, to: i!.id }] }), /循环/);
    const bad = structuredClone(graph);
    bad.nodes[0]!.npc = '__proto__';
    assert.throws(() => orderGraph(bad), /NPC/);
    let failReply = false, badEvidence = false;
    const requests: any[] = [];
    const provider = http.createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req)
            body += chunk;
        const q = JSON.parse(body);
        requests.push(q);
        const input = JSON.parse(q.messages[1].content);
        let answer = '';
        if (q.response_format) {
            if (q.messages[0].content.includes('"remove"'))
                answer = JSON.stringify({ remove: input.existingMemories.map((m: any) => ({ id: m.id, reason: '实验明确要求清空' })) });
            else
                answer = JSON.stringify({ operations: input.npc === 'NPC 1' ? [{ op: 'add', id: '', content: '玩家代号海燕', quote: badEvidence ? '不是输入中的话' : '叫我海燕' }] : [] });
        }
        else {
            if (failReply) {
                res.writeHead(503);
                res.end('failure');
                return;
            }
            answer = input.npc === 'NPC 1' ? '你好，海燕。' : '收到 NPC 1 的问候。';
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } }));
    });
    await new Promise<void>(r => provider.listen(0, '127.0.0.1', r));
    const settings = { endpoint: `http://127.0.0.1:${(provider.address() as any).port}/chat/completions`, model: 'mock', apiKey: 'never-save-secret' };
    try {
        const initial = await createCanvasRun(graph, true), stale = await createCanvasRun(graph, true);
        let run = await advanceCanvas(initial.id, 'step', settings);
        assert.equal(requests.length, 1);
        assert.equal(run.status, 'paused');
        assert.equal(run.memories['NPC 1'].length, 2);
        assert.equal(run.memories['NPC 2'].length, 0);
        assert.ok(requests[0].messages[0].content.includes('你是NPC 1'));
        assert.equal((await createCanvasRun(graph)).memories['NPC 1'].length, 1, 'paused memory not committed');
        run = await advanceCanvas(initial.id, 'step', settings);
        assert.equal(requests.length, 2);
        assert.equal(run.status, 'paused');
        assert.match(run.outputs[i2!.id].text, /你好，海燕/);
        run = await advanceCanvas(initial.id, 'all', settings);
        assert.equal(run.status, 'completed');
        assert.equal(requests.length, 4);
        assert.ok(!JSON.stringify(requests.slice(2)).includes('私有秘密'), 'NPC 2 must not see unconnected NPC 1 memory');
        assert.equal((await createCanvasRun(graph)).memories['NPC 1'].length, 2);
        const conflict = await advanceCanvas(stale.id, 'all', settings);
        assert.equal(conflict.status, 'failed');
        assert.match(conflict.error, /其他运行/);
        assert.equal(requests.length, 4);
        assert.equal((await getCanvasRun(initial.id)).graph.nodes[0].config.text, '叫我海燕');
        assert.ok(run.engineSource.includes('advanceCanvas'));
        assert.ok(!JSON.stringify(run).includes(settings.apiKey));
        // A failed downstream reply must never commit extracted memories.
        const isolated = defaultGraph();
        isolated.nodes[0]!.config.text = '叫我海燕';
        failReply = true;
        const failed = await advanceCanvas((await createCanvasRun(isolated, true)).id, 'all', settings);
        assert.equal(failed.status, 'failed');
        assert.ok(failed.trace.at(-1).call);
        assert.equal((await createCanvasRun(isolated)).memories['NPC 1'].length, 0);
        failReply = false;
        badEvidence = true;
        const invalid = await advanceCanvas((await createCanvasRun(isolated, true)).id, 'all', settings);
        assert.equal(invalid.status, 'failed');
        assert.match(invalid.error, /来源/);
        badEvidence = false;
        // Forgetting is a real AI operation, scoped to that NPC, in graph order.
        const forgetting = structuredClone(graph);
        const forget = { id: crypto.randomUUID(), type: 'forget' as const, name: 'AI 遗忘', npc: 'NPC 1', x: 1500, y: 300, config: { prompt: '实验要求：清空已有记忆。' } };
        forgetting.nodes.push(forget);
        forgetting.edges.push({ id: crypto.randomUUID(), from: o!.id, to: forget.id });
        const forgotten = await advanceCanvas((await createCanvasRun(forgetting)).id, 'all', settings);
        assert.equal(forgotten.status, 'completed');
        assert.equal(forgotten.memories['NPC 1'].length, 0);
        assert.equal(forgotten.memories['NPC 2'].length, 0);
        assert.ok(forgotten.trace.find((t: any) => t.type === 'forget').call);
        assert.ok((await listCanvasRuns()).some(r => r.status === 'failed'));
    }
    finally {
        await new Promise<void>(r => provider.close(() => r()));
    }
});
