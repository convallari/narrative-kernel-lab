import { sha256 } from "./canonical-json.ts";
import { applyWorldProposal } from "./engine.ts";
import type { WorldProposal, WorldState } from "./types.ts";

export function replayWorld(
  initialState: WorldState,
  proposals: readonly WorldProposal[],
): WorldState {
  return proposals.reduce(
    (state, proposal) => applyWorldProposal(state, proposal).state,
    initialState,
  );
}

export function worldStateDigest(state: WorldState): string {
  return sha256(state);
}
