/* build-templates.js 的类型声明（浏览器端为纯 .js，此处供 tsc 推断）。 */

export type EffectKindRow = readonly [string, string];

export interface BehaviorTemplate {
  readonly id: string;
  readonly cn: string;
  readonly effects: readonly string[] | null;
  readonly note: string;
}

export interface ActionAuth {
  readonly actionId: string;
  readonly actorId: string;
  readonly allowedEffectKinds: string[];
  readonly allowedTargetActorIds: string[];
  readonly allowedAttractorIds: string[];
}

export declare const EFFECT_KINDS: readonly EffectKindRow[];
export declare const ALL_KIND_IDS: readonly string[];
export declare const MIND_EFFECTS: readonly EffectKindRow[];
export declare const BEHAVIOR_TEMPLATES: readonly BehaviorTemplate[];

export declare function activeTemplateId(allowedEffectKinds: readonly string[]): string;
export declare function applyTemplateEffects(
  currentKinds: readonly string[],
  templateEffects: readonly string[],
): string[];
export declare function withMindEffects(
  currentKinds: readonly string[],
  mindPicked: readonly string[],
): string[];
export declare function defaultActionFor(
  actorId: string,
  actors: ReadonlyArray<{ id: string }>,
  attractors: ReadonlyArray<{ id: string }>,
): ActionAuth;
