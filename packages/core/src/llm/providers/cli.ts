import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { BaseProvider, ProviderError } from "../base.js";
import type { CompleteRequest, Env } from "../types.js";

/**
 * True when `command` resolves to a file on PATH (or is an existing absolute path).
 * Only looks, never runs it, so it cannot tell whether the CLI is logged in.
 */
export function commandExists(command: string, env: Env = process.env): boolean {
  // A copied env keeps its original key case ("Path" on Windows), so match case-insensitively.
  const get = (name: string) => env[Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase()) ?? ""];
  const exts = process.platform === "win32" ? ["", ...(get("PATHEXT") ?? ".COM;.EXE;.BAT;.CMD").split(";")] : [""];
  const dirs = isAbsolute(command) ? [""] : (get("PATH") ?? "").split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const file = dir ? join(dir, command + ext) : command + ext;
      try {
        if (!statSync(file).isFile()) continue;
        if (process.platform !== "win32") accessSync(file, constants.X_OK);
        return true;
      } catch {
        /* not here, keep looking */
      }
    }
  }
  return false;
}

export interface CliOptions {
  command: string;
  args: string[];
}

/**
 * Drives a locally installed, already logged-in CLI (default: `claude -p`).
 * No API key handled here: the CLI owns authentication, so subscription
 * accounts work. The prompt goes over stdin, never argv, so prompt text
 * cannot be interpreted by a shell.
 */
export class CliProvider extends BaseProvider {
  readonly id = "cli";

  constructor(private readonly opts: CliOptions) {
    super();
  }

  static fromEnv(env: Env): CliProvider {
    return new CliProvider({
      command: env.LLM_CLI_COMMAND ?? "claude",
      args: (env.LLM_CLI_ARGS ?? "-p --output-format text").split(/\s+/).filter(Boolean),
    });
  }

  static formatPrompt(req: CompleteRequest): string {
    const system = req.messages.filter((m) => m.role === "system").map((m) => m.content);
    const rest = req.messages.filter((m) => m.role !== "system");
    const parts: string[] = [];
    if (system.length) parts.push(system.join("\n\n"));
    if (rest.length === 1 && rest[0]!.role === "user") {
      parts.push(rest[0]!.content);
    } else {
      for (const m of rest) parts.push(`${m.role === "user" ? "User" : "Assistant"}: ${m.content}`);
    }
    return parts.join("\n\n");
  }

  /**
   * Windows resolves bare names like `claude` (a .cmd shim) only through a shell.
   * Node warns (DEP0190) when args are passed alongside shell:true, so on that
   * path we build one command line ourselves and allow only plain tokens.
   * Real .exe paths spawn directly with an args array.
   */
  private spawnChild(signal?: AbortSignal) {
    const { command, args } = this.opts;
    const useShell = process.platform === "win32" && !/\.exe$/i.test(command);
    const stdio: ["pipe", "pipe", "pipe"] = ["pipe", "pipe", "pipe"];
    if (!useShell) return spawn(command, args, { stdio, signal });
    const plain = /^[\w@+=:,./\\-]+$/;
    for (const tok of [command, ...args]) {
      if (!plain.test(tok)) throw new ProviderError(`Unsafe token in CLI command config: ${JSON.stringify(tok)}`);
    }
    return spawn([command, ...args].join(" "), { stdio, signal, shell: true });
  }

  async *stream(req: CompleteRequest): AsyncGenerator<string> {
    const child = this.spawnChild(req.signal);
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    const exit = new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    exit.catch(() => {});
    child.stdin.on("error", () => {});
    child.stdin.end(CliProvider.formatPrompt(req));

    child.stdout.setEncoding("utf8");
    try {
      for await (const chunk of child.stdout) yield chunk as string;
    } finally {
      if (child.exitCode === null) child.kill();
    }
    let code: number | null;
    try {
      code = await exit;
    } catch (e) {
      throw new ProviderError(`Cannot run "${this.opts.command}": ${(e as Error).message}`);
    }
    if (code !== 0) throw new ProviderError(`"${this.opts.command}" exited ${code}: ${stderr.trim().slice(0, 500)}`);
  }
}
