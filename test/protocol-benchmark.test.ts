import assert from "node:assert/strict";
import test from "node:test";

import {
  GUARANTEE_NAMES,
  reportToMarkdown,
  runProtocolBenchmark,
} from "../src/experiments/protocol-benchmark.ts";

test("benchmark shows the guarantee contribution of each mechanism layer", () => {
  const report = runProtocolBenchmark();

  assert.deepEqual(
    report.variants.map((variant) => [variant.variant, variant.passed, variant.total]),
    [
      ["全局对话历史", 0, 6],
      ["角色事件日志", 1, 6],
      ["角色事件 + 类型化循环", 3, 6],
      ["完整事务协议", 6, 6],
    ],
  );
});

test("benchmark report contains every declared guarantee", () => {
  const report = runProtocolBenchmark();
  const markdown = reportToMarkdown(report);

  for (const guarantee of GUARANTEE_NAMES) {
    assert.match(markdown, new RegExp(guarantee));
  }
  assert.match(markdown, /不等同于证明剧情更好/);
});
