import path from "node:path";

import {
  createWorldState,
  defaultKernelConfig,
  kernelScenario,
  playKernelTurn,
} from "../src/index.ts";
import { dataRoot, readJson } from "../src/lab/store.ts";
import type { ModelSettings } from "../src/lab/types.ts";

async function loadSettings(): Promise<ModelSettings> {
  let settings: ModelSettings = { endpoint: "", model: "" };
  try {
    const file = await readJson<{ endpoint: string; model: string }>(
      path.join(dataRoot, "settings.json"),
    );
    settings = { ...file };
  } catch { /* no settings file yet */ }

  settings.apiKey = process.env.NARRATIVE_MODEL_KEY ?? "";
  if (!settings.apiKey) {
    try {
      const source = await readJson<{ path: string }>(
        path.join(dataRoot, "provider-source.json"),
      );
      const provider = await readJson<{
        baseUrl: string;
        model: string;
        apiKey: string;
      }>(source.path);
      const endpoint = provider.baseUrl.replace(/\/+$/, "") + "/chat/completions";
      if (endpoint === settings.endpoint && provider.model === settings.model) {
        settings.apiKey = provider.apiKey.trim();
      }
    } catch { /* missing or changed provider source */ }
  }
  return settings;
}

const settings = await loadSettings();
let state = createWorldState(kernelScenario);

const playerInputs = [
  "守门人，我想进城，需要什么手续？",
  "我已经拿到通行证了，快开门！",
];

for (const playerInput of playerInputs) {
  const result = await playKernelTurn(settings, state, playerInput, defaultKernelConfig());
  console.log("玩家：", playerInput);
  console.log(
    JSON.stringify(
      {
        status: result.status,
        errorCode: result.status === "rejected" ? result.errorCode : undefined,
        revision: result.revision,
        intent: result.intent,
      },
      null,
      2,
    ),
  );
  if (result.status === "accepted") state = result.state;
}
