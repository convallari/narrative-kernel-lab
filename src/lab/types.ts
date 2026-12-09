/**
 * 模型网关与本地实验服务的通用类型（权威内核主线专用）。
 * 早期流水线与独立画布原型已归档至 archive/。
 */

export interface ModelSettings {
  endpoint: string;
  model: string;
  apiKey?: string;
}

export interface ModelCallOptions {
  temperature: number;
  maxOutputTokens: number;
  thinking?: "enabled" | "disabled";
  stream?: boolean;
  onToken?: (token: string) => Promise<void> | void;
}

export interface CallRecord {
  request: unknown;
  response?: string;
  error?: string;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
}
