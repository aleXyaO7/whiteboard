export type Role = "system" | "user" | "assistant";

export interface Message {
  role: Role;
  content: string;
}

export interface CompleteRequest {
  messages: Message[];
  /** Overrides the provider's default model. Ignored by providers with no model choice (cli). */
  model?: string;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

/**
 * The one contract every LLM backend implements.
 * `stream` is the primitive; `complete` is derived from it.
 */
export interface LLMProvider {
  readonly id: string;
  stream(req: CompleteRequest): AsyncIterable<string>;
  complete(req: CompleteRequest): Promise<string>;
}

/** Environment map handed to plugins and factories. */
export type Env = Record<string, string | undefined>;

/** Shape an external plugin module must default-export (or export as `plugin`). */
export interface ProviderPlugin {
  /** Value users put in LLM_PROVIDER to select this plugin. */
  id: string;
  create(env: Env): LLMProvider | Promise<LLMProvider>;
  /** Optional: lets auto-detection pick this plugin when no LLM_PROVIDER is set. */
  detect?(env: Env): boolean;
}
