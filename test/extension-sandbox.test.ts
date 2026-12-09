import assert from "node:assert/strict";
import test from "node:test";

import { WorldEngineError } from "../src/core/errors.ts";
import { invokeHook } from "../src/extensions/extension-sandbox.ts";

function expectEngineError(fn: () => unknown): WorldEngineError {
  try {
    fn();
    throw new Error("expected WorldEngineError");
  } catch (error) {
    assert.ok(error instanceof WorldEngineError);
    return error;
  }
}

test("纯函数钩子正常执行并返回值", () => {
  const out = invokeHook<{ n: number }, number>(
    "(input) => input.n + 1",
    { n: 41 },
  );
  assert.equal(out, 42);
});

test("钩子能读取注入的 state 与受控 env", () => {
  const input = {
    state: { revision: 3 },
    env: { clock: { now: 1000 }, rng: { next: () => 7 } },
  };
  const out = invokeHook<typeof input, string>(
    "({ state, env }) => `rev=${state.revision},now=${env.clock.now},rnd=${env.rng.next()}`",
    input,
  );
  assert.equal(out, "rev=3,now=1000,rnd=7");
});

test("钩子可以使用安全的 Math 纯函数与 JSON", () => {
  const out = invokeHook<{ a: number; b: number }, number>(
    "(input) => Math.max(input.a, input.b)",
    { a: 3, b: 9 },
  );
  assert.equal(out, 9);
});

test("静态拦截 Date 并给出替代提示", () => {
  const err = expectEngineError(() =>
    invokeHook("(input) => Date.now()", {})
  );
  assert.match(err.message, /Date/);
  assert.match(err.message, /env\.clock/);
});

test("静态拦截 Math.random 并给出替代提示", () => {
  const err = expectEngineError(() =>
    invokeHook("(input) => Math.random()", {})
  );
  assert.match(err.message, /Math\.random/);
  assert.match(err.message, /env\.rng/);
});

test("静态拦截 fetch / process 等副作用全局", () => {
  expectEngineError(() => invokeHook("(input) => fetch('http://x')", {}));
  expectEngineError(() => invokeHook("(input) => process.env", {}));
});

test("运行时兜底：Math.random 被移除，绕过静态写法仍失败", () => {
  const err = expectEngineError(() =>
    invokeHook('(input) => Math["random"]()', {})
  );
  assert.equal(err.code, "INVALID_TEXT");
});

test("死循环被 vm timeout 中断", () => {
  const err = expectEngineError(() =>
    invokeHook("(input) => { while (true) {} }", {}, { timeoutMs: 50 }),
  );
  assert.equal(err.code, "INVALID_TEXT");
});

test("源码求值结果不是函数时报错", () => {
  const err = expectEngineError(() => invokeHook("42", {}));
  assert.equal(err.code, "INVALID_TEXT");
});
