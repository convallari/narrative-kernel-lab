import assert from "node:assert/strict";
import test from "node:test";

import { WorldEngineError } from "../src/core/errors.ts";
import type { WorldProposal, WorldState } from "../src/core/types.ts";
import {
  createControlledEnvironment,
  runValidateExtensions,
} from "../src/extensions/run-extensions.ts";
import { createExtensionModule } from "../src/extensions/extension-store.ts";

const state = {} as WorldState;
const proposal = {} as WorldProposal;

function expectCode(fn: () => unknown, code: WorldEngineError["code"]): void {
  try {
    fn();
    throw new Error("expected WorldEngineError");
  } catch (error) {
    assert.ok(error instanceof WorldEngineError);
    assert.equal(error.code, code);
  }
}

test("受控环境确定性：同种子 rng 序列一致", () => {
  const a = createControlledEnvironment(5, 123);
  const b = createControlledEnvironment(5, 123);
  const seqA = [a.rng.next(), a.rng.next(), a.rng.next()];
  const seqB = [b.rng.next(), b.rng.next(), b.rng.next()];
  assert.deepEqual(seqA, seqB);
  assert.equal(a.clock.now, 5);
});

test("空扩展列表不拦截", () => {
  const env = createControlledEnvironment(0, 1);
  runValidateExtensions([], state, proposal, env);
});

test("返回空违规的扩展放行", () => {
  const env = createControlledEnvironment(0, 1);
  const pass = createExtensionModule({
    id: "custom.pass", name: "pass", point: "validate", source: "(i) => []",
  });
  runValidateExtensions([pass], state, proposal, env);
});

test("返回违规的扩展抛 EXTENSION_VIOLATION", () => {
  const env = createControlledEnvironment(0, 1);
  const guard = createExtensionModule({
    id: "custom.guard",
    name: "guard",
    point: "validate",
    source: '(i) => [{ code: "guard.bad", message: "不允许" }]',
  });
  expectCode(
    () => runValidateExtensions([guard], state, proposal, env),
    "EXTENSION_VIOLATION",
  );
});

test("钩子内部抛错转为 EXTENSION_FAILED", () => {
  const env = createControlledEnvironment(0, 1);
  const broken = createExtensionModule({
    id: "custom.broken",
    name: "broken",
    point: "validate",
    source: '(i) => { throw new Error("boom"); }',
  });
  expectCode(
    () => runValidateExtensions([broken], state, proposal, env),
    "EXTENSION_FAILED",
  );
});

test("返回非数组转为 EXTENSION_FAILED", () => {
  const env = createControlledEnvironment(0, 1);
  const bad = createExtensionModule({
    id: "custom.bad", name: "bad", point: "validate", source: "(i) => 42",
  });
  expectCode(
    () => runValidateExtensions([bad], state, proposal, env),
    "EXTENSION_FAILED",
  );
});
