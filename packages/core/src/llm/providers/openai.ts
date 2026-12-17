import { BaseProvider, ProviderError, assertOk, sseData } from "../base.js";
import type { CompleteRequest, Env } from "../types.js";

export interface OpenAIOptions {
  /** Optional: local servers (Ollama, LM Studio) often need no key. */
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

export class OpenAIProvider extends BaseProvider {
  readonly id = "openai";
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly opts: OpenAIOptions = {}) {
    super();
    this.model = opts.model ?? "gpt-4o";
    this.baseUrl = (opts.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
    this.fetchFn = opts.fetch ?? fetch;
  }

  static fromEnv(env: Env): OpenAIProvider {
    if (!env.OPENAI_API_KEY && !env.OPENAI_BASE_URL) {
      throw new ProviderError("Set OPENAI_API_KEY, or OPENAI_BASE_URL for a local server");
    }
    return new OpenAIProvider({
      apiKey: env.OPENAI_API_KEY,
      model: env.OPENAI_MODEL,
      baseUrl: env.OPENAI_BASE_URL,
    });
  }

  async *stream(req: CompleteRequest): AsyncGenerator<string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;
    const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      signal: req.signal,
      headers,
      body: JSON.stringify({
        model: req.model ?? this.model,
        messages: req.messages,
        max_tokens: req.maxTokens,
        temperature: req.temperature,
        stream: true,
      }),
    });
    await assertOk(res, "OpenAI-compatible");
    for await (const data of sseData(res)) {
      if (data === "[DONE]") return;
      const evt = JSON.parse(data) as { choices?: { delta?: { content?: string | null } }[] };
      const text = evt.choices?.[0]?.delta?.content;
      if (text) yield text;
    }
  }
}
