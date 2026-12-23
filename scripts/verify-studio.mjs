// Reproduce the evidence in slides 6 and 7 without a model, server or player save.
import assert from "node:assert/strict";
import { builtinCases } from "../src/experiments/dialogue-suite.ts";
import { evaluateCase, preset, strategies } from "../src/experiments/dialogue-regression.ts";
import { testDesign } from "../src/experiments/memory-design.ts";

const cases = builtinCases().filter(c => c.spec.id === "floating-lantern");
assert.equal(cases.length, 12);
const expected = { shared: [6, 6, 0], named: [5, 0, 7], scoped: [12, 0, 0] };
const results = strategies.map(({ id, label }) => {
  const arch = preset(id);
  const runs = cases.map(c => evaluateCase(c, arch, true));
  assert.ok(runs.every(r => r.status !== "review"), label);
  const countCases = issue => runs.filter(r => r.rows.some(row => row.issues.includes(issue))).length;
  const counts = [runs.filter(r => r.status === "pass").length, countCases("误收"), countCases("漏发")];
  assert.deepEqual(counts, expected[id], label);
  return { 读取规则: label, 通过: counts[0], 误收: counts[1], 漏发: counts[2] };
});
assert.equal(results.length, 3);
console.table(results);

const conversation = {
  title: "暗号私聊", names: ["沈砚", "明婆婆"], present: [true, true],
  expected: ["required", "forbidden"], scope: "private", gap: 4,
  line: "暗号是灯下赊茶，月底收账。",
};
const followUps = [
  ["灯下赊茶，下一句是什么？", [], true],
  ["那后半句怎么说？", [], false],
  ["那后半句怎么说？", ["暗号"], true],
];
console.table(followUps.map(([query, pins, hit]) => {
  const rule = { audience: "scoped", window: 2, limit: 3, recall: true, pins };
  const { rows } = testDesign([{ ...conversation, query }], rule, "暗号测试").cases[0].result;
  assert.deepEqual(rows.map(row => row.included), [hit, false], query);
  return { 追问: query, 常驻词: pins[0] ?? "无", 沈砚: rows[0].reason, 明婆婆: rows[1].reason };
}));
