import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// The free-tier cutoff is specific to one model and region in the Bailian console.
export const bailian = {
  endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
  model: "deepseek-v4.1-flash-1214",
} as const;

// Never put the secret in a command line, environment variable or diagnostic.
function dpapi(input: string, encrypt: boolean) {
  if (process.platform !== "win32") throw new Error("此密钥仅限原 Windows 用户在本机使用");
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Security",
    "$data = [Convert]::FromBase64String([Console]::In.ReadToEnd())",
    "$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser",
    "$context = [Text.Encoding]::UTF8.GetBytes('Kernel Lab|" + bailian.endpoint + "|" + bailian.model + "')",
    "$out = [Security.Cryptography.ProtectedData]::" + (encrypt ? "Protect" : "Unprotect") + "($data, $context, $scope)",
    "[Console]::Out.Write([Convert]::ToBase64String($out))",
  ].join("; ");
  const shell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
  const result = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-Command", command], {
    input, encoding: "utf8", windowsHide: true, timeout: 15000,
  });
  if (result.status !== 0 || !result.stdout.trim()) throw new Error("Windows 密钥保护操作失败");
  return result.stdout.trim();
}

export async function saveBailianKey(file: string, key: string) {
  if (!/^sk-ws-[\w.-]+$/.test(key)) throw new Error("请使用百炼常规业务空间密钥");
  const encrypted = dpapi(Buffer.from(key).toString("base64"), true);
  await writeFile(file, encrypted, { flag: "wx", mode: 0o600 });
}

export async function loadBailianKey(file: string) {
  const encrypted = await readFile(file, "utf8");
  return Buffer.from(dpapi(encrypted, false), "base64").toString("utf8");
}
