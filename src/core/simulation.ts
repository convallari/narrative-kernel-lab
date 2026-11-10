import { applyWorldProposal } from "./engine.ts";
import { projectActorContext } from "./projection.ts";
import type {
  ActorContext,
  ActorId,
  ApplyWorldProposalResult,
  WorldProposal,
  WorldState,
} from "./types.ts";

export interface ModelTurnRequest {
  readonly requestId: string;
  readonly actorId: ActorId;
  readonly playerInput: string;
  readonly context: ActorContext;
}

export interface ModelPort {
  propose(request: ModelTurnRequest): Promise<WorldProposal>;
}

export interface SimulateTurnOptions {
  readonly requestId: string;
  readonly actorId: ActorId;
  readonly playerInput: string;
}

export async function simulateWorldTurn(
  state: WorldState,
  model: ModelPort,
  options: SimulateTurnOptions,
): Promise<ApplyWorldProposalResult> {
  const context = projectActorContext(state, options.actorId);
  const proposal = await model.propose({ ...options, context });
  return applyWorldProposal(state, proposal);
}
