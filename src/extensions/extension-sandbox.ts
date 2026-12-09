import { runInNewContext } from "node:vm";
import { WorldEngineError } from "../core/errors.ts";
import {
  FORBIDDEN_GLOBAL_NAMES,
  FORBIDDEN_MEMBER_CALLS,
  FORBIDDEN_REPLACEMENT,
} from "./extension-points.ts";

/**
 * 确定性扩展沙盒
 *
 * 把创作者的钩子源码放在隔离的 V8 context 中执行：
 * - 静态扫描先拦截禁用标识符，并给出可操作的替代提示；
 * - 运行时 context 移除/覆盖非确定性与副作用全局（Date、Math.random、process、fetch 等），
 *   即使静态检查漏网，运行时也无法调用；
 * - 编译与调用在同一脚本内完成，借助 vm timeout 中断死循环；
 * - 输入对象（含内核受控注入的 env）以引用传入，钩子的返回值直接回传。
 */

/** 静态检查：源码引用禁用全局或成员调用时，抛出带替代方案的错误。 */
export function assertSourceAllowed(source: string): void {
  for (const name of FORBIDDEN_GLOBAL_NAMES) {
    const pattern = new RegExp(`(^|[^\\w$.])${name}\\b`);
    if (pattern.test(source)) {
      const hint = FORBIDDEN_REPLACEMENT[name] ?? "该能力在确定性沙盒中不可用";
      throw new WorldEngineError(
        "INVALID_TEXT",
        `不允许使用 ${name}：${hint}`,
      );
    }
  }
  for (const call of FORBIDDEN_MEMBER_CALLS) {
    const escaped = call.replace(".", "\\.");
    const pattern = new RegExp(`${escaped}\\s*\\(`);
    if (pattern.test(source) || source.includes(call)) {
      const hint = FORBIDDEN_REPLACEMENT[call] ?? "该调用在确定性沙盒中不可用";
      throw new WorldEngineError(
        "INVALID_TEXT",
        `不允许调用 ${call}：${hint}`,
      );
    }
  }
}

/** 构造隔离 context 的全局：安全化 Math，并显式屏蔽危险名字。 */
function buildSandboxIntrinsics(): Record<string, unknown> {
  const sandbox: Record<string, unknown> = {};

  // Math 白名单复制：去掉 random，其余常量/纯函数保留
  const safeMath: Record<string, unknown> = {};
  for (const key of Object.getOwnPropertyNames(Math)) {
    if (key === "random") continue;
    safeMath[key] = (Math as unknown as Record<string, unknown>)[key];
  }
  sandbox.Math = safeMath;

  // 显式覆盖为 undefined：屏蔽 Date 及所有副作用/非确定性全局
  for (const name of FORBIDDEN_GLOBAL_NAMES) sandbox[name] = undefined;
  return sandbox;
}

/** 钩子调用结果缓存（按源码 hash 由上层负责，这里保持无状态）。 */
export interface SandboxOptions {
  /** 同步执行超时（毫秒），用于中断死循环；默认 100ms。 */
  readonly timeoutMs?: number;
}

/**
 * 在确定性沙盒中执行钩子：先静态检查，再隔离编译并以 input 调用。
 * input 通常为各点的 HookInput（含受控 env）；返回钩子的输出。
 */
export function invokeHook<Input, Output>(
  source: string,
  input: Input,
  options: SandboxOptions = {},
): Output {
  assertSourceAllowed(source);
  const sandbox = buildSandboxIntrinsics();
  sandbox.__input = input;
  try {
    const rawResult = runInNewContext(
      `(${source})(__input)`,
      sandbox,
      { timeout: options.timeoutMs ?? 100 },
    );
    if (rawResult !== null && typeof rawResult === "object") {
      return JSON.parse(JSON.stringify(rawResult)) as Output;
    }
    return rawResult as Output;
  } catch (error) {
    if (error instanceof WorldEngineError) throw error;
    // 注意：vm 跨 realm 抛出的错误，主上下文的 instanceof Error 可能为 false，
    // 因此只按结构读取 message，对所有非内核异常统一包装。
    const message =
      error !== null && typeof error === "object" && "message" in error
        ? String((error as { message: unknown }).message)
        : String(error);
    throw new WorldEngineError("INVALID_TEXT", `扩展执行失败：${message}`);
  }
}
