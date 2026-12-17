import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ProviderError } from "./base.js";
import { AnthropicProvider } from "./providers/anthropic.js";
import { CliProvider, commandExists } from "./providers/cli.js";
import { OpenAIProvider } from "./providers/openai.js";
import type { Env, LLMProvider, ProviderPlugin } from "./types.js";

const registry = new Map<string, ProviderPlugin>();

export function registerProvider(plugin: ProviderPlugin): void {
  registry.set(plugin.id, plugin);
}

registerProvider({
  id: "anthropic",
  create: (env) => AnthropicProvider.fromEnv(env),
  detect: (env) => !!env.ANTHROPIC_API_KEY,
});
registerProvider({
  id: "openai",
  create: (env) => OpenAIProvider.fromEnv(env),
  detect: (env) => !!env.OPENAI_API_KEY || !!env.OPENAI_BASE_URL,
});
// Last in detection order: API keys win, the CLI is the fallback when `claude` is installed.
registerProvider({
  id: "cli",
  create: (env) => CliProvider.fromEnv(env),
  detect: (env) => commandExists(env.LLM_CLI_COMMAND ?? "claude", env),
});

/** Imports a plugin module by package name or file path and registers it. */
export async function loadPlugin(specifier: string, cwd = process.cwd()): Promise<ProviderPlugin> {
  const isPath = /^\.{1,2}[\\/]/.test(specifier) || isAbsolute(specifier);
  const target = isPath ? pathToFileURL(resolve(cwd, specifier)).href : specifier;
  const mod = (await import(target)) as { default?: unknown; plugin?: unknown };
  const plugin = (mod.default ?? mod.plugin) as ProviderPlugin | undefined;
  if (!plugin || typeof plugin.id !== "string" || typeof plugin.create !== "function") {
    throw new ProviderError(`Plugin "${specifier}" must export { id, create(env) } as default or "plugin"`);
  }
  registerProvider(plugin);
  return plugin;
}

export interface CreateProviderOptions {
  /** Defaults to process.env. */
  env?: Env;
  cwd?: string;
}

/**
 * Resolution order:
 *  1. load plugins listed in LLM_PLUGINS
 *  2. LLM_PROVIDER picks a provider by id
 *  3. otherwise first provider whose `detect(env)` is true (plugins first, then anthropic, openai, cli)
 */
export async function createProvider(opts: CreateProviderOptions = {}): Promise<LLMProvider> {
  const env = opts.env ?? process.env;
  const specs = (env.LLM_PLUGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const loaded: ProviderPlugin[] = [];
  for (const spec of specs) loaded.push(await loadPlugin(spec, opts.cwd));

  const wanted = env.LLM_PROVIDER?.trim();
  if (wanted) {
    const plugin = registry.get(wanted);
    if (!plugin) {
      throw new ProviderError(`Unknown LLM_PROVIDER "${wanted}". Known: ${[...registry.keys()].join(", ")}`);
    }
    return plugin.create(env);
  }

  const candidates = [...loaded, ...registry.values()];
  const hit = candidates.find((p) => p.detect?.(env));
  if (hit) return hit.create(env);
  throw new ProviderError(
    "No LLM provider configured. Set ANTHROPIC_API_KEY or OPENAI_API_KEY in .env, " +
      "install the `claude` CLI (or set LLM_CLI_COMMAND), or load a plugin via LLM_PLUGINS.",
  );
}

/** Loads `.env` from `path` into process.env without overriding existing vars. Silent if missing. */
export function loadDotEnv(path = ".env"): void {
  try {
    process.loadEnvFile(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}
