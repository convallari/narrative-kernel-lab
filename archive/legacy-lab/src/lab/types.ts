import type { WorldState, WorldProposal } from '../core/types.ts';
import type { CreateWorldStateOptions } from '../core/state.ts';

export const stages = ['observe', 'retrieve', 'director', 'context', 'generate', 'proposal', 'validate', 'commit', 'maintain', 'evaluate'] as const;
export type Stage = typeof stages[number];
export interface LabConfig {
  memory: 'window' | 'typed'; director: 'off' | 'graph'; mode: 'offline' | 'live';
  windowSize: number; contextChars: number; provenance: boolean; evidence: boolean;
  repairAttempts: number; maxCalls: number; maxTurns: number; timeoutMs: number;
  temperature: number; maxOutputTokens: number;
}
export interface Scenario {
  name: string; description: string; actorId: string; commitmentId: string;
  item: string; recipient: string; targetFact: string;
  initial: CreateWorldStateOptions; turns: string[];
}
export interface Draft { name: string; scenario: Scenario; config: LabConfig; files: Record<string, string> }
export interface ModelSettings { endpoint: string; model: string; apiKey?: string }
export interface Metrics {
  turns: number; accepted: number; rejected: number; completedGoals: number; totalGoals: number;
  delivered: boolean; fulfilled: number; invalidFulfillment: number;
  recallHits: number; recallProbes: number; memoryBytes: number;
}
export interface Trace {
  id: number; turn: number; stage: Stage; attempt: number; time: string; durationMs: number;
  input: any; output: any; error?: string;
}
export interface CallRecord {
  request: any; response?: string; error?: string; durationMs: number;
  inputTokens: number | null; outputTokens: number | null;
}
export interface Checkpoint {
  turn: number; state: WorldState; memory: any; metrics: Metrics;
  accepted: WorldProposal[]; traceCount: number;
}
export interface LabRun {
  id: string; name: string; createdAt: string; updatedAt: string; hash: string; evaluatorHash: string;
  draft: Draft; model: Omit<ModelSettings, 'apiKey'>;
  status: 'ready' | 'running' | 'paused' | 'completed' | 'stopped' | 'failed' | 'interrupted';
  turn: number; stage: number; attempt: number; state: WorldState; memory: any;
  outputs: Record<string, any>; trace: Trace[]; calls: CallRecord[]; checkpoints: Checkpoint[];
  accepted: WorldProposal[]; metrics: Metrics; error: string | null;
  parent: { id: string; turn: number } | null; batchId: string | null;
  executionMs: number; startedAt: number | null;
}
export function emptyMetrics(): Metrics {
  return { turns: 0, accepted: 0, rejected: 0, completedGoals: 0, totalGoals: 0,
    delivered: false, fulfilled: 0, invalidFulfillment: 0, recallHits: 0, recallProbes: 0, memoryBytes: 0 };
}
