import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

export const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

export const dataRoot = path.resolve(
  process.env.NARRATIVE_LAB_DATA ?? path.join(projectRoot, "private/lab"),
);

export const id = (): string => randomUUID();

export function safeId(value: string): string {
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(value) || value === "." || value === "..") {
    throw new Error("无效的记录 ID");
  }
  return value;
}

const writes = new Map<string, Promise<void>>();

export async function atomicJson(file: string, value: unknown): Promise<void> {
  const content = JSON.stringify(value, null, 2);
  const previous = writes.get(file) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    await fs.writeFile(temp, content);
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.rename(temp, file);
        break;
      } catch (error: unknown) {
        const code = (error as { code?: string } | null)?.code ?? "";
        if (!["EPERM", "EACCES", "EBUSY"].includes(code) || attempt >= 8) {
          throw error;
        }
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(25 * 2 ** attempt, 400)),
        );
      }
    }
  });
  writes.set(file, current);
  try {
    await current;
  } finally {
    if (writes.get(file) === current) writes.delete(file);
  }
}

export async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await fs.readFile(file, "utf8")) as T;
}
