import { BaseProvider, ProviderError, assertOk, sseData } from "../base.js";
import type { CompleteRequest, Env } from "../types.js";

export interface AnthropicOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

export class AnthropicProvider extends BaseProvider {
  readonly id = "anthropic";
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly opts: AnthropicOptions) {
    super();
    this.model = opts.model ?? "claude-sonnet-5-5";
    this.baseUrl = (opts.baseUrl ?? "https://api.anthropic.com").replace(/\/$/, "");
    this.fetchFn = opts.fetch ?? fetch;
  }

  static fromEnv(env: Env): AnthropicProvider {
    const apiKey = env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new ProviderError("ANTHROPIC_API_KEY is not set");
    return new AnthropicProvider({
      apiKey,
      model: env.ANTHROPIC_MODEL,
      baseUrl: env.ANTHROPIC_BASE_URL,
    });
  }

  async *stream(req: CompleteRequest): AsyncGenerator<string> {
    const system = req.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const messages = req.messages.filter((m) => m.role !== "system");
    const res = await this.fetchFn(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      signal: req.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": this.opts.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: req.model ?? this.model,
        max_tokens: req.maxTokens ?? 4096,
        temperature: req.temperature,
        system: system || undefined,
        messages,
        stream: true,
      }),
    });
    await assertOk(res, "Anthropic");
    for await (const data of sseData(res)) {
      const evt = JSON.parse(data) as {
        type: string;
        delta?: { type?: string; text?: string };
        error?: { message?: string };
      };
      if (evt.type === "content_block_delta" && evt.delta?.type === "text_delta" && evt.delta.text) {
        yield evt.delta.text;
      } else if (evt.type === "error") {
        throw new ProviderError(`Anthropic stream error: ${evt.error?.message ?? "unknown"}`);
      }
    }
  }
}
