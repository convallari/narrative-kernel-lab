import { sha256 } from "../core/canonical-json.ts";
import type {
  ExtensionModule,
  ExtensionPoint,
} from "./extension-points.ts";

/**
 * 扩展存储与内置参考实现
 *
 * 每个扩展点提供一份无破坏性（默认透传基础行为）且带实用注释示例的参考实现源码，
 * 供创作者在前端点击「下钻到代码」时直接阅读、修改并热生效。
 */

export const REFERENCE_SOURCE: Readonly<Record<ExtensionPoint, string>> = {
  project: `(input) => {
  // input.baseProjected 是内核按四层记忆规则生成的默认投影视图；
  // input.actorId 为当前视角角色（系统节点时为 null）。
  const base = input.baseProjected ? { ...input.baseProjected } : {
    revision: input.state.revision,
    facts: input.state.facts,
  };
  // 示例：向模型追加自定义派生记忆摘要
  // base.eventTotal = input.state.eventLog.length;
  return base;
}`,

  prompt: `(input) => {
  // input.nodeType 为 "router" | "director" | "ai"；input.basePrompt 为默认组装好的系统提示词
  const base = input.basePrompt ?? \`在场角色：\${input.presentActors.join(", ") || "无"}\`;
  if (input.nodeType && input.nodeType !== "ai") return base;
  // 示例：为角色演绎追加全局台词风格约束
  // return base + "\\n补充要求：每句台词控制在 60 字以内，保持悬疑张力。";
  return base;
}`,

  parse: `(input) => {
  // input.raw 为模型原始输出，input.normalizedRaw 为剥离代码块/修复尾逗号后的文本
  const text = input.normalizedRaw ?? input.raw;
  return JSON.parse(text);
}`,

  validate: `(input) => {
  const violations = [];
  // 示例：追加自定义世界法则（命中任意一条即整笔原子回滚）
  // if (input.proposal.event.summary.includes("定罪") && !input.state.facts.silver_tested) {
  //   violations.push({ code: "rule.need_assay", message: "未完成验银前不得公开定罪" });
  // }
  return violations;
}`,

  apply: `(input) => {
  // 在每个合法 effect 应用时触发，可返回 { facts?, customState?, actors? } 等派生状态补丁
  // 示例：每当有角色出示物品，自动在 customState.audit 记录次数
  // if (input.effect.kind === "show_item") { ... }
  return {};
}`,
};

export interface NewExtensionInput {
  id: string;
  name: string;
  point: ExtensionPoint;
  source: string;
  enabled?: boolean | undefined;
  description?: string | undefined;
}

export function createExtensionModule(
  input: NewExtensionInput,
): ExtensionModule {
  const base: ExtensionModule = {
    id: input.id,
    name: input.name,
    point: input.point,
    version: 1,
    source: input.source,
    contentHash: sha256(input.source),
    enabled: input.enabled ?? true,
  };
  if (input.description !== undefined) {
    return { ...base, description: input.description };
  }
  return base;
}

export class ExtensionRegistry {
  private readonly modules = new Map<string, ExtensionModule>();

  upsert(module: ExtensionModule): ExtensionModule {
    const existing = this.modules.get(module.id);
    if (existing !== undefined) {
      const enabled = module.enabled ?? existing.enabled ?? true;
      if (existing.contentHash === module.contentHash) {
        const updated: ExtensionModule = {
          ...existing,
          name: module.name,
          enabled,
          ...(module.description !== undefined ? { description: module.description } : {}),
        };
        this.modules.set(module.id, updated);
        return updated;
      }
      const next: ExtensionModule = {
        ...module,
        enabled,
        version: existing.version + 1,
      };
      this.modules.set(module.id, next);
      return next;
    }
    const fresh: ExtensionModule = { ...module, enabled: module.enabled ?? true };
    this.modules.set(module.id, fresh);
    return fresh;
  }

  setEnabled(id: string, enabled: boolean): ExtensionModule {
    const existing = this.modules.get(id);
    if (!existing) throw new Error(`未找到扩展模块：${id}`);
    const updated: ExtensionModule = { ...existing, enabled };
    this.modules.set(id, updated);
    return updated;
  }

  remove(id: string): boolean {
    return this.modules.delete(id);
  }

  clear(): void {
    this.modules.clear();
  }

  loadAll(items: readonly ExtensionModule[]): void {
    this.modules.clear();
    for (const item of items) {
      if (item && typeof item.id === "string") {
        this.modules.set(item.id, { ...item, enabled: item.enabled ?? true });
      }
    }
  }

  list(point?: ExtensionPoint): ExtensionModule[] {
    const all = [...this.modules.values()];
    return point !== undefined ? all.filter((m) => m.point === point) : all;
  }

  listActive(point?: ExtensionPoint): ExtensionModule[] {
    return this.list(point).filter((m) => m.enabled !== false);
  }

  get(id: string): ExtensionModule | undefined {
    return this.modules.get(id);
  }
}
