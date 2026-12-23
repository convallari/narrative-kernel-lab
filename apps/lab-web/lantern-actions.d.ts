import type { ScenarioSpec } from "../../src/core/scenario-spec.ts";
import type { WorldState } from "../../src/core/types.ts";
import type { OpenTurnDraft } from "../../src/kernel/open-runner.ts";

export type LanternChoice = {label:string} & ({draft:OpenTurnDraft} | {sceneId:string} | {pulse:true});
export declare function sceneActions(spec:ScenarioSpec,state:WorldState): LanternChoice[];
