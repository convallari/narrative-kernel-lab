export interface ScenarioPackage {
  version: 1;
  id: string;
  name: string;
  world: Record<string, unknown>;
  actors: Array<{ actorId: string; name: string; role?: string }>;
  rules: Record<string, unknown>;
}

export interface TurnCommand {
  runId: string;
  text: string;
  actorId?: string;
}

export type NarrativeEventKind = 'turn.started' | 'reasoning.updated' | 'speech.created' | 'state.committed' | 'turn.failed';

export interface RuntimeNarrativeEvent {
  id: string;
  kind: NarrativeEventKind;
  runId: string;
  sequence: number;
  actorId?: string;
  text?: string;
  payload?: Record<string, unknown>;
  createdAt: string;
}

export interface RenderState {
  sceneId: string;
  location?: string;
  actors: Array<{ actorId: string; name: string; x?: number; y?: number; speaking?: boolean }>;
  bubbles: Array<{ actorId: string; text: string }>;
  world: Record<string, unknown>;
}
