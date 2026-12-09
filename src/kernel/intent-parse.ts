import type { ParseNodeConfig } from "../core/kernel-config.ts";

/** 剥离 Markdown 代码块围栏（```json ... ```）；无围栏时原样返回。 */
export function stripCodeFence(raw: string): string {
  const match = raw.match(/```[a-zA-Z0-9_-]*\s*([\s\S]*?)```/);
  return match ? match[1]! : raw;
}

/**
 * 从可能夹带解释文字的输出中提取第一个平衡 JSON 块（对象或数组）。
 * 扫描时考虑字符串与转义，避免被字符串内的括号干扰。
 */
export function extractJsonBlock(raw: string): string {
  const start = raw.search(/[{[]/);
  if (start === -1) return raw;
  const open = raw[start]!;
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === open) {
      depth++;
    } else if (ch === close) {
      depth--;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return raw.slice(start);
}

/** 宽松修复：去除对象/数组内的尾逗号。 */
export function repairJson(raw: string): string {
  return raw.replace(/,\s*([}\]])/g, "$1");
}

/** 按配置预处理原始输出文本（剥离代码块围栏、定位 JSON 块、修复尾逗号），供自定义 parse 扩展复用。 */
export function preprocessModelText(raw: string, cfg: ParseNodeConfig): string {
  let candidate = raw.trim();
  if (cfg.stripCodeFence) candidate = stripCodeFence(candidate).trim();
  candidate = extractJsonBlock(candidate);
  if (cfg.lenientRepair) candidate = repairJson(candidate);
  return candidate;
}

/**
 * 组合归一化：先直接解析，失败再按开关逐步恢复。
 * 正常 JSON 立即返回，零副作用；恢复路径按 fence/提取/修复顺序处理。
 */
export function normalizeModelOutput(
  raw: string,
  cfg: ParseNodeConfig,
): unknown {
  const text = raw.trim();
  try {
    return JSON.parse(text);
  } catch {
    let candidate = text;
    if (cfg.stripCodeFence) candidate = stripCodeFence(candidate).trim();
    candidate = extractJsonBlock(candidate);
    if (cfg.lenientRepair) candidate = repairJson(candidate);
    return JSON.parse(candidate);
  }
}
