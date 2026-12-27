/**
 * Bridges Mike to the official Codex and Claude Code CLIs. The CLIs own the
 * subscription OAuth session, so Mike never reads or stores their tokens.
 *
 * Model ids use `codex-subscription/<model>` and
 * `claude-subscription/<model>`. This adapter deliberately supports text
 * turns only. Mike's server-side tools and web-search controls require a
 * provider API adapter and are rejected instead of being silently lost.
 */
import { spawn, spawnSync } from "node:child_process";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CompleteProviderParams, StreamChatParams, StreamChatResult } from "./types";

const accessAsync = (file: string) => access(file);
const CLI_TIMEOUT_MS = 10 * 60 * 1000;

function cliEnvironment(provider: CliProvider): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  // T3 Code sets CODEX_HOME for its own isolated profile. Mike should use the
  // user's normal Codex subscription profile unless explicitly overridden.
  if (provider === "codex-subscription") {
    environment.CODEX_HOME = process.env.MIKE_CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
  }
  return environment;
}

export type CliProvider = "codex-subscription" | "claude-subscription";

export function isCliModel(model: string): boolean {
  return model.startsWith("codex-subscription/") || model.startsWith("claude-subscription/");
}

export function cliProviderForModel(model: string): CliProvider | undefined {
  if (model.startsWith("codex-subscription/")) return "codex-subscription";
  if (model.startsWith("claude-subscription/")) return "claude-subscription";
  return undefined;
}

export function cliModelName(model: string): string {
  return model.slice(model.indexOf("/") + 1) || "default";
}

export async function findCli(provider: CliProvider): Promise<string | null> {
  const candidates = provider === "codex-subscription"
    ? [process.env.MIKE_CODEX_BIN, "codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex"]
    : [process.env.MIKE_CLAUDE_BIN, "claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.includes("/")) {
      try { await accessAsync(candidate); return candidate; } catch { continue; }
    }
    const lookup = process.platform === "win32" ? "where" : "which";
    if (spawnSync(lookup, [candidate], { stdio: "ignore" }).status === 0) return candidate;
  }
  return null;
}

export async function subscriptionCliStatus(): Promise<Record<CliProvider, boolean>> {
  return {
    "codex-subscription": !!(await findCli("codex-subscription")),
    "claude-subscription": !!(await findCli("claude-subscription")),
  };
}

/** Start the vendor CLI's own OAuth flow. Tokens stay in the CLI keychain. */
export async function startSubscriptionCliLogin(provider: CliProvider): Promise<void> {
  const executable = await findCli(provider);
  if (!executable) throw new Error(`${provider === "codex-subscription" ? "Codex" : "Claude Code"} CLI is not installed.`);
  const args = provider === "codex-subscription" ? ["login"] : ["auth", "login", "--claudeai"];
  const child = spawn(executable, args, { detached: true, stdio: "ignore", env: cliEnvironment(provider) });
  child.unref();
}

function promptFor(params: StreamChatParams | CompleteProviderParams): string {
  if ("messages" in params) {
    const history = params.messages.map((message) => `${message.role.toUpperCase()}: ${message.content}`).join("\n\n");
    return [params.systemPrompt && `SYSTEM:\n${params.systemPrompt}`, history].filter(Boolean).join("\n\n");
  }
  return [params.systemPrompt && `SYSTEM:\n${params.systemPrompt}`, `USER:\n${params.user}`].filter(Boolean).join("\n\n");
}

function cliArgs(provider: CliProvider, model: string): string[] {
  const selectedModel = cliModelName(model);
  if (provider === "codex-subscription") {
    return ["exec", "--skip-git-repo-check", "--ephemeral", "--color", "never", ...(selectedModel !== "default" ? ["--model", selectedModel] : []), "-"];
  }
  return ["--print", "--output-format", "text", "--no-session-persistence", ...(selectedModel !== "default" ? ["--model", selectedModel] : [])];
}

export async function runCliPrompt(
  provider: CliProvider,
  model: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<string> {
  const executable = await findCli(provider);
  if (!executable) throw new Error(`${provider === "codex-subscription" ? "Codex" : "Claude Code"} CLI is not installed.`);
  return new Promise((resolve, reject) => {
    const child = spawn(executable, cliArgs(provider, model), { stdio: ["pipe", "pipe", "pipe"], env: cliEnvironment(provider) });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), CLI_TIMEOUT_MS);
    const abort = () => child.kill("SIGTERM");
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => { clearTimeout(timer); signal?.removeEventListener("abort", abort); reject(error); });
    child.on("close", (code, sig) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted || sig === "SIGTERM") return reject(new Error("CLI model request was cancelled."));
      if (code !== 0) return reject(new Error(stderr.trim() || `${provider} CLI exited with code ${code ?? "unknown"}.`));
      resolve(stdout.trim());
    });
    child.stdin.end(prompt);
  });
}

export async function completeWithCli(params: CompleteProviderParams): Promise<string> {
  const provider = cliProviderForModel(params.model);
  if (!provider) throw new Error(`Unsupported CLI model: ${params.model}`);
  return runCliPrompt(provider, params.model, promptFor(params), params.abortSignal);
}

export async function streamWithCli(params: StreamChatParams): Promise<StreamChatResult> {
  const provider = cliProviderForModel(params.model);
  if (!provider) throw new Error(`Unsupported CLI model: ${params.model}`);
  if (params.requireTools || params.providerWebSearch) {
    throw new Error("Subscription CLI models do not support Mike tools or provider web search yet.");
  }
  const text = await runCliPrompt(provider, params.model, promptFor(params), params.abortSignal);
  if (text) params.callbacks?.onContentDelta?.(text);
  return { fullText: text };
}
