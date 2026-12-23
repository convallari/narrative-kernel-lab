import type { CallRecord, ModelCallOptions, ModelSettings } from "./types.ts";
import { bailian } from "./bailian.ts";

export async function chatCompletion(
  settings: ModelSettings,
  config: ModelCallOptions,
  messages: ReadonlyArray<{ role: string; content: string }>,
  signal: AbortSignal,
  jsonOutput = true,
): Promise<{ text: string; record: CallRecord }> {
  if (!settings.endpoint || !settings.model || !settings.apiKey) {
    throw new Error("请先在设置中填写模型地址、模型名称和 API Key");
  }
  const url = new URL(settings.endpoint);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search
  ) {
    throw new Error("模型地址必须是无凭证、无查询参数的 HTTP(S) URL");
  }
  const body = {
    model: settings.model,
    messages,
    temperature: config.temperature,
    max_tokens: config.maxOutputTokens,
    stream: config.stream === true,
    ...(settings.endpoint === bailian.endpoint && settings.model === bailian.model
      ? { enable_thinking: config.thinking === "enabled", ...(config.stream ? { stream_options: { include_usage: true } } : {}) }
      : {}),
    ...(jsonOutput ? { response_format: { type: "json_object" } } : {}),
    ...(config.thinking && url.hostname === "api.deepseek.com"
      ? { thinking: { type: config.thinking } }
      : {}),
  };
  const start = performance.now();
  const record: CallRecord = {
    request: { endpoint: settings.endpoint, ...body },
    durationMs: 0,
    inputTokens: null,
    outputTokens: null,
  };
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const raw = await response.text();
      throw new Error(`模型 HTTP ${response.status}: ${raw.slice(0, 1000)}`);
    }
    let text = "";
    let finishReason: string | undefined;
    let usage: { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined;
    if (config.stream) {
      if (!response.body) throw new Error("模型没有返回流式响应");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const consume = async (chunk: string) => {
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const value = line.trim();
          if (!value.startsWith("data:")) continue;
          const payload = value.slice(5).trim();
          if (payload === "[DONE]") continue;
          const item = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string }; finish_reason?: string }>;
            usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
          };
          const token = item.choices?.[0]?.delta?.content;
          if (typeof token === "string" && token) {
            text += token;
            await config.onToken?.(token);
          }
          finishReason = item.choices?.[0]?.finish_reason ?? finishReason;
          usage = item.usage ?? usage;
        }
      };
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        await consume(decoder.decode(part.value, { stream: true }));
      }
      await consume(decoder.decode());
    } else {
      const raw = await response.text();
      const result = JSON.parse(raw) as {
        choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
        usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
      };
      text = result.choices?.[0]?.message?.content ?? "";
      finishReason = result.choices?.[0]?.finish_reason;
      usage = result.usage;
    }
    record.inputTokens =
      typeof usage?.prompt_tokens === "number" ? usage.prompt_tokens : null;
    record.outputTokens =
      typeof usage?.completion_tokens === "number" ? usage.completion_tokens : null;
    if (finishReason === "length") {
      throw new Error("模型输出被截断；请提高输出 token 上限后重试");
    }
    if (typeof text !== "string" || !text.trim()) {
      throw new Error("模型未返回可用的 message.content");
    }
    record.response = text;
    record.durationMs = Math.round(performance.now() - start);
    return { text, record };
  } catch (e) {
    const message = String((e as Error).message).replaceAll(
      settings.apiKey,
      "[已隐藏]",
    );
    record.error = message;
    record.durationMs = Math.round(performance.now() - start);
    throw Object.assign(new Error(message), { record });
  }
}
